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
 * No clasifica errores de RLS o constraints que mencionen "map_places" como tabla faltante.
 */
export function isMissingRelationError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  return (
    (msg.includes('does not exist') && msg.includes('relation')) ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

export const PLACE_EDIT_WINDOW_MS = 15 * 60 * 1000;
export const PERMANENT_PLACE_LAYERS = ['gomerias', 'negocios', 'clientes'];
export const PLACE_NOTE_MAX_LENGTH = 400;

export const BUSINESS_TAGS = [
  'Rotisería',
  'Pizzería',
  'Hamburguesería',
  'Farmacia',
  'Kiosco / Bebidas',
  'Café / Heladería',
  'Otro rubro',
];

export const PLACE_REPORT_REASONS = [
  { id: 'cerrado', label: 'Ya cerró / No existe más' },
  { id: 'ubicacion_erronea', label: 'Ubicación o dirección incorrecta' },
  { id: 'datos_personales', label: 'Datos personales / Teléfono privado' },
  { id: 'duplicado', label: 'Punto duplicado en el mapa' },
  { id: 'contenido_indebido', label: 'Contenido ofensivo o falso' },
  { id: 'otro', label: 'Otro motivo' },
];

/**
 * Indica si un lugar ya recibió notas de terceros (otros cadetes o cuentas distintas al autor).
 */
export function hasThirdPartyNotes(item) {
  if (!item || !Array.isArray(item.comments) || item.comments.length === 0) return false;
  return item.comments.some((note) => {
    if (!note) return false;
    if (item.user_id == null) return true;
    return note.user_id == null || note.user_id !== item.user_id;
  });
}

/**
 * Minutos restantes dentro de la ventana de edición/borrado para el autor de un lugar permanente.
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
 * Un admin siempre puede editar; el autor puede editar su gomería, negocio o cliente
 * dentro de los primeros 15 minutos siempre que no existan notas de terceros.
 */
export function canUserEditPlace(
  item,
  { userId, isAdmin, nowMs = Date.now(), windowMs = PLACE_EDIT_WINDOW_MS } = {}
) {
  if (isAdmin) return Boolean(item);
  if (!item || !userId) return false;
  return (
    PERMANENT_PLACE_LAYERS.includes(item.layer) &&
    item.user_id === userId &&
    !hasThirdPartyNotes(item) &&
    getPlaceEditRemainingMinutes(item, nowMs, windowMs) > 0
  );
}

/**
 * Regla de borrado para lugares permanentes: misma ventana de 15 minutos sin notas ajenas, o Admin.
 */
export function canUserDeletePlace(item, opts) {
  return canUserEditPlace(item, opts);
}
