/**
 * Utilidades puras para detectar posibles duplicados de negocios o direcciones
 * por cercanía geográfica, teléfono o coincidencia de nombre.
 */

const EARTH_RADIUS_METERS = 6371000;

/**
 * Calcula la distancia Haversine en metros entre dos coordenadas.
 * Devuelve Infinity si alguna coordenada no es numérica finita.
 */
export function calculateDistanceMeters(lat1, lng1, lat2, lng2) {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lng1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lng2)
  ) {
    return Infinity;
  }

  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Normaliza un texto a minúsculas sin tildes ni puntuación para comparar nombres.
 */
export function normalizePlaceText(str = '') {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Normaliza teléfonos argentinos quitando prefijos internacionales (+54 / 549) y 0 inicial.
 */
export function normalizePhoneDigits(raw = '') {
  let digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';

  if (digits.length > 10 && digits.startsWith('549')) {
    digits = digits.slice(3);
  } else if (digits.length > 10 && digits.startsWith('54')) {
    digits = digits.slice(2).replace(/^9/, '');
  }

  if (digits.length > 10 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  return digits;
}

function hasPhoneMatch(queryPhone, itemPhone) {
  if (queryPhone.length < 7 || itemPhone.length < 7) return false;
  if (queryPhone === itemPhone) return true;
  if (queryPhone.length >= 8 && itemPhone.length >= 8) {
    return queryPhone.slice(-8) === itemPhone.slice(-8);
  }
  return false;
}

function hasNameMatch(cleanQuery, cleanTitle, distanceMeters) {
  if (cleanQuery.length < 4 || cleanTitle.length < 4) return false;
  if (cleanTitle.includes(cleanQuery) || cleanQuery.includes(cleanTitle)) return true;

  const queryWords = cleanQuery.split(' ').filter((w) => w.length >= 3);
  const titleWords = new Set(cleanTitle.split(' ').filter((w) => w.length >= 3));
  const sharedWords = queryWords.filter((w) => titleWords.has(w));

  if (sharedWords.length >= 2) return true;
  if (
    distanceMeters !== null &&
    distanceMeters <= 400 &&
    sharedWords.some((w) => w.length >= 5)
  ) {
    return true;
  }

  return false;
}

/**
 * Busca registros existentes parecidos por cercanía, teléfono o nombre (máximo 3).
 */
export function findPotentialDuplicates(
  items = [],
  { lat, lng, title = '', phone = '', radiusMeters = 75 } = {}
) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const cleanQuery = normalizePlaceText(title);
  const cleanQueryPhone = normalizePhoneDigits(phone);
  const hasQueryCoords = Number.isFinite(lat) && Number.isFinite(lng);

  const matches = [];

  for (const item of items) {
    if (!item || item.deleted) continue;

    const rawDist = hasQueryCoords ? calculateDistanceMeters(lat, lng, item.lat, item.lng) : Infinity;
    const distanceMeters = Number.isFinite(rawDist) ? Math.round(rawDist) : null;

    const isNearby = distanceMeters !== null && distanceMeters <= radiusMeters;
    const isPhoneMatch = hasPhoneMatch(cleanQueryPhone, normalizePhoneDigits(item.phone));
    const isNameMatch = hasNameMatch(cleanQuery, normalizePlaceText(item.title), distanceMeters);

    if (!isNearby && !isPhoneMatch && !isNameMatch) continue;

    const matchedBy = [];
    if (isNearby) matchedBy.push('cerca');
    if (isPhoneMatch) matchedBy.push('telefono');
    if (isNameMatch) matchedBy.push('nombre');

    matches.push({
      item,
      distanceMeters,
      matchedBy,
      isPhoneMatch,
      isNameMatch,
    });
  }

  matches.sort((a, b) => {
    if (a.isPhoneMatch !== b.isPhoneMatch) return a.isPhoneMatch ? -1 : 1;
    if (a.isNameMatch !== b.isNameMatch) return a.isNameMatch ? -1 : 1;
    const distA = a.distanceMeters ?? Infinity;
    const distB = b.distanceMeters ?? Infinity;
    return distA - distB;
  });

  return matches.slice(0, 3);
}

/**
 * Detecta errores de tabla inexistente o cache de esquema aún sin migrar en Supabase.
 */
export function isMissingRelationError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  return (
    msg.includes('map_places') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

export const PLACE_EDIT_WINDOW_MS = 15 * 60 * 1000;

/**
 * Minutos restantes dentro de la ventana de edición/borrado para el autor de un negocio.
 */
export function getPlaceEditRemainingMinutes(
  item,
  nowMs = Date.now(),
  windowMs = PLACE_EDIT_WINDOW_MS
) {
  if (!item || !Number.isFinite(item.createdAtMs)) return 0;
  const remainingMs = item.createdAtMs + windowMs - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / 60000);
}

/**
 * Un admin siempre puede editar; el autor puede editar su negocio solo durante 15 minutos.
 */
export function canUserEditPlace(
  item,
  { userId, isAdmin, nowMs = Date.now(), windowMs = PLACE_EDIT_WINDOW_MS } = {}
) {
  if (isAdmin) return Boolean(item);
  if (!item || !userId) return false;
  return (
    item.layer === 'negocios' &&
    item.user_id === userId &&
    getPlaceEditRemainingMinutes(item, nowMs, windowMs) > 0
  );
}

/**
 * Regla de borrado para lugares permanentes: misma ventana de 15 minutos en negocios o Admin.
 */
export function canUserDeletePlace(item, opts) {
  return canUserEditPlace(item, opts);
}
