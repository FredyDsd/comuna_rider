import { calculateDistanceMeters, normalizePlaceText } from './placeMatchUtils.js';

export const JUJUY_BOUNDS = {
  minLat: -24.6,
  maxLat: -23.8,
  minLng: -65.7,
  maxLng: -64.8,
};

export const MACRO_ZONES = ['Centro y Barrios', 'Alto Comedero', 'Palpalá'];

export const CONTROL_TTL_MS = 2.5 * 60 * 60 * 1000; // 2h 30m (9.000.000 ms)
export const LLUVIA_TTL_MS = 5 * 60 * 60 * 1000; // 5 horas
export const OBRA_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días
export const SOS_TTL_MS = 90 * 60 * 1000; // 90 minutos
export const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

export const DUPLICATE_RADIUS_METERS = 120;
export const CLEAR_RADIUS_METERS = 150;

const CLEAR_PHRASE_PATTERNS = [
  /\bse fue\b/,
  /\bse fueron\b/,
  /\bya se fue\b/,
  /\bya se fueron\b/,
  /\bse levanto\b/,
  /\bse levantaron\b/,
  /\bya se levanto\b/,
  /\bya no esta\b/,
  /\bya no estan\b/,
  /\bno hay nadie\b/,
  /\bno hay mas\b/,
  /\bdespejado\b/,
  /\bdespejada\b/,
  /\blimpio\b/,
  /\blimpia\b/,
  /\blevantado\b/,
  /\blevantaron\b/,
  /\bse retiro\b/,
  /\bse retiraron\b/,
];

export function isValidJujuyCoords(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= JUJUY_BOUNDS.minLat &&
    lat <= JUJUY_BOUNDS.maxLat &&
    lng >= JUJUY_BOUNDS.minLng &&
    lng <= JUJUY_BOUNDS.maxLng
  );
}

export function normalizeMacroZone(zone = '') {
  const clean = normalizePlaceText(zone);
  if (!clean) return 'Centro y Barrios';
  if (clean.includes('palpala') || clean.includes('martijena') || clean.includes('rio blanco')) {
    return 'Palpalá';
  }
  if (
    clean.includes('alto comedero') ||
    clean.includes('comedero') ||
    clean.includes('nueva terminal') ||
    clean.includes('forestal') ||
    clean.includes('sargento cabral')
  ) {
    return 'Alto Comedero';
  }
  return 'Centro y Barrios';
}

export function parseExtraJsonSafe(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return {};
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Elimina metadatos de WhatsApp (fechas, remitentes) y redacta teléfonos, emails y DNIs
 * antes de enviar cualquier texto a Gemini o calcular el hash de duplicado.
 */
export function redactWhatsAppPii(rawText = '') {
  let text = String(rawText || '');
  if (!text) return '';

  // 1. Quitar encabezados estándar de mensajes reenviados/copiados de WhatsApp
  text = text.replace(
    /^\s*\[\d{1,2}:\d{2}(?:\s?[ap]\.?\s?m\.?)?,\s*\d{1,2}\/\d{1,2}\/\d{2,4}\]\s*[^:\n]{1,80}:\s*/gim,
    ''
  );
  text = text.replace(
    /^\s*\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}(?:\s?[ap]\.?\s?m\.?)?\s*-\s*[^:\n]{1,80}:\s*/gim,
    ''
  );

  // 2. Redactar correos electrónicos
  text = text.replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[oculto]');

  // 3. Redactar DNIs explícitos o con puntos (ej. 35.123.456 / DNI 35123456)
  text = text.replace(/\b(?:dni|doc|cuil|cuit)\s*:?\s*[\d.\-]{7,13}\b/gi, '[oculto]');
  text = text.replace(/\b\d{2}\.\d{3}\.\d{3}\b/g, '[oculto]');

  // 4. Redactar teléfonos o secuencias numéricas de 7+ dígitos (+54 9 388..., 3884123456, etc.)
  text = text.replace(/\+?\d[\d\s().-]{5,}\d/g, (match) => {
    const digitCount = match.replace(/\D/g, '').length;
    return digitCount >= 7 ? '[oculto]' : match;
  });

  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeControlTextForHash(rawText = '') {
  const sanitized = redactWhatsAppPii(rawText);
  return sanitized
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function computeTextHashHex(rawText = '') {
  const normalized = normalizeControlTextForHash(rawText);
  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Sanitiza un término ingresado por el usuario antes de armar filtros `.or(...ilike...)`
 * en PostgREST para evitar errores 400 Bad Request (por ejemplo con "(388) 412-3456, *").
 */
export function sanitizePostgrestSearchTerm(raw = '') {
  return String(raw || '')
    .replace(/[,()*%_\\"'`{}[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

export function buildUserSearchOrFilter(rawQuery = '') {
  const q = sanitizePostgrestSearchTerm(rawQuery);
  if (!q) return '';
  return `full_name.ilike.%${q}%,email.ilike.%${q}%,whatsapp.ilike.%${q}%,zone.ilike.%${q}%`;
}

export function normalizeNominatimQuery(address = '') {
  const clean = String(address || '')
    .replace(/\besq\.?(?=\s|$)/gi, 'y')
    .replace(/\besquina\b/gi, 'y')
    .replace(/\bav\.?(?=\s|$)/gi, 'Avenida')
    .replace(/\bgral\.?(?=\s|$)/gi, 'General')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower.includes('jujuy')) return clean;
  if (lower.includes('palpala') || lower.includes('palpalá')) {
    return `${clean}, Jujuy, Argentina`;
  }
  return `${clean}, San Salvador de Jujuy, Jujuy, Argentina`;
}

/**
 * Evalúa si una fila de `alerts` corresponde a un Control Policial actualmente visible y activo
 * (100% alineado con MapaPage.jsx y regla 2.2 del Design Doc).
 */
export function isControlAlertActive(row, nowMs = Date.now()) {
  if (!row || row.category !== 'gruas') return false;
  if (row.badge === '🚩 Reporte Feria' || row.badge === '📢 Aviso Admin') return false;

  const extra = parseExtraJsonSafe(row.extra);
  const subType = extra.subType || 'control';
  if (subType !== 'control') return false;

  const dismissVotes = Number(extra.dismissVotes ?? 0);
  if (Number.isFinite(dismissVotes) && dismissVotes >= 2) return false;

  const createdMs = row.created_at ? new Date(row.created_at).getTime() : nowMs;
  if (Number.isFinite(createdMs) && createdMs <= nowMs - TWELVE_HOURS_MS) return false;

  const expiresAt =
    typeof extra.expiresAt === 'number' && Number.isFinite(extra.expiresAt)
      ? extra.expiresAt
      : createdMs + CONTROL_TTL_MS;

  return expiresAt > nowMs;
}

/**
 * Clasifica y valida vigencia de alertas activas del mapa (`SOS`, `Controles`, `Calles`)
 * respetando la vigencia real por tipo (incluyendo Obras vigentes hasta 30 días).
 */
export function classifyActiveMapAlert(row, nowMs = Date.now()) {
  if (!row) return null;
  if (row.badge === '🚩 Reporte Feria' || row.badge === '📢 Aviso Admin') return null;

  const extra = parseExtraJsonSafe(row.extra);
  if (extra.subType === 'feria_report' || extra.subType === 'admin_announcement') return null;

  const createdMs = row.created_at ? new Date(row.created_at).getTime() : nowMs;
  const dismissVotes = Number(extra.dismissVotes ?? 0);

  if (row.category === 'sos' || row.type === 'sos' || extra.subType === 'sos') {
    const expiresAt =
      typeof extra.expiresAt === 'number' && Number.isFinite(extra.expiresAt)
        ? extra.expiresAt
        : createdMs + SOS_TTL_MS;
    if (expiresAt <= nowMs) return null;
    return {
      kind: 'sos',
      focusLayer: 'sos',
      subType: 'sos',
      expiresAt,
      dismissVotes,
    };
  }

  if (row.category === 'gruas') {
    if (!isControlAlertActive(row, nowMs)) return null;
    const expiresAt =
      typeof extra.expiresAt === 'number' && Number.isFinite(extra.expiresAt)
        ? extra.expiresAt
        : createdMs + CONTROL_TTL_MS;
    return {
      kind: 'controles',
      focusLayer: 'controles',
      subType: 'control',
      expiresAt,
      dismissVotes,
    };
  }

  if (row.category === 'lluvia') {
    const isObra = extra.subType === 'obra';
    const maxDismiss = isObra ? 3 : 2;
    if (Number.isFinite(dismissVotes) && dismissVotes >= maxDismiss) return null;
    const defaultTtl = isObra ? OBRA_TTL_MS : LLUVIA_TTL_MS;
    const expiresAt =
      typeof extra.expiresAt === 'number' && Number.isFinite(extra.expiresAt)
        ? extra.expiresAt
        : createdMs + defaultTtl;
    if (expiresAt <= nowMs) return null;
    return {
      kind: 'calles',
      focusLayer: 'calles',
      subType: isObra ? 'obra' : 'lluvia',
      expiresAt,
      dismissVotes,
    };
  }

  return null;
}

function hasClearKeyword(normalizedClause) {
  return CLEAR_PHRASE_PATTERNS.some((re) => re.test(normalizedClause));
}

/**
 * Matcher determinista local (sin IA) sobre Puntos Frecuentes (`control_presets`)
 * y controles actualmente activos (para detectar frases de levantamiento).
 */
export function matchControlsDeterministic(sanitizedText = '', presets = [], activeControls = []) {
  const cleanText = String(sanitizedText || '').trim();
  if (!cleanText) return [];

  const clauses = cleanText
    .split(/[\n\r.;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3);

  const candidates = [];
  const seenKeys = new Set();

  const normalizedPresets = (Array.isArray(presets) ? presets : [])
    .filter((p) => p && p.is_active !== false && isValidJujuyCoords(p.lat, p.lng))
    .map((p) => {
      const terms = [p.name, ...(Array.isArray(p.aliases) ? p.aliases : [])]
        .map((t) => normalizePlaceText(t))
        .filter((t) => t.length >= 4);
      return { preset: p, terms: [...new Set(terms)] };
    });

  for (const clause of clauses) {
    const normClause = normalizePlaceText(clause);
    if (!normClause) continue;
    const isClear = hasClearKeyword(normClause);

    let matchedInClause = false;
    for (const { preset, terms } of normalizedPresets) {
      const matchedTerm = terms.find((term) => normClause.includes(term));
      if (!matchedTerm) continue;

      matchedInClause = true;
      const key = `${isClear ? 'clear' : 'create'}:preset:${preset.id}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      candidates.push({
        intent: isClear ? 'clear' : 'create',
        title: preset.name,
        note: isClear ? '' : clause.slice(0, 200),
        zone: normalizeMacroZone(preset.zone),
        lat: preset.lat,
        lng: preset.lng,
        presetId: preset.id,
        matchedAlertId: null,
        evidenceSnippet: clause.slice(0, 120),
        confidence: 'high',
      });
    }

    if (!matchedInClause && isClear && Array.isArray(activeControls)) {
      for (const alert of activeControls) {
        const normTitle = normalizePlaceText(alert?.title || '');
        if (normTitle.length < 4) continue;
        const significantWords = normTitle.split(' ').filter((w) => w.length >= 4);
        const matchesAlert =
          normClause.includes(normTitle) ||
          (significantWords.length >= 2 &&
            significantWords.filter((w) => normClause.includes(w)).length >= 2);
        if (!matchesAlert) continue;

        const key = `clear:alert:${alert.id}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        candidates.push({
          intent: 'clear',
          title: alert.title,
          note: '',
          zone: normalizeMacroZone(alert.zone),
          lat: alert.lat,
          lng: alert.lng,
          presetId: null,
          matchedAlertId: alert.id,
          evidenceSnippet: clause.slice(0, 120),
          confidence: 'medium',
        });
      }
    }
  }

  return candidates.slice(0, 15);
}

/**
 * Valida y sanitiza la salida JSON de Gemini mediante whitelist estricta de IDs
 * y límites de Jujuy para bloquear prompt-injection o alucinaciones.
 */
export function sanitizeAiControlItems(rawItems, { presets = [], activeControls = [] } = {}) {
  if (!Array.isArray(rawItems)) return [];

  const presetById = new Map(
    (Array.isArray(presets) ? presets : []).filter((p) => p?.id).map((p) => [String(p.id), p])
  );
  const alertById = new Map(
    (Array.isArray(activeControls) ? activeControls : [])
      .filter((a) => a?.id)
      .map((a) => [String(a.id), a])
  );

  const sanitized = [];
  for (const raw of rawItems.slice(0, 15)) {
    if (!raw || typeof raw !== 'object') continue;

    const intent = raw.intent === 'clear' ? 'clear' : 'create';
    const rawPresetId = raw.presetId ? String(raw.presetId).trim() : '';
    const validPreset = rawPresetId && presetById.has(rawPresetId) ? presetById.get(rawPresetId) : null;

    const rawAlertId = raw.matchedAlertId ? String(raw.matchedAlertId).trim() : '';
    const validAlert = rawAlertId && alertById.has(rawAlertId) ? alertById.get(rawAlertId) : null;

    let lat = typeof raw.lat === 'number' && Number.isFinite(raw.lat) ? raw.lat : null;
    let lng = typeof raw.lng === 'number' && Number.isFinite(raw.lng) ? raw.lng : null;

    if (validPreset) {
      lat = validPreset.lat;
      lng = validPreset.lng;
    } else if (!isValidJujuyCoords(lat, lng)) {
      lat = null;
      lng = null;
    }

    const rawTitle = String(raw.title || validPreset?.name || validAlert?.title || '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 90);

    if (rawTitle.length < 3 && !validAlert) continue;

    const rawAddress = String(raw.addressQuery || raw.address || rawTitle)
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 140);

    const confidence = ['high', 'medium', 'low'].includes(raw.confidence)
      ? raw.confidence
      : validPreset
        ? 'high'
        : 'medium';

    sanitized.push({
      intent,
      title: rawTitle || validAlert?.title || 'Control policial',
      note: String(raw.note || '')
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 240),
      zone: normalizeMacroZone(validPreset?.zone || raw.zone || validAlert?.zone),
      addressQuery: rawAddress,
      lat,
      lng,
      presetId: validPreset ? validPreset.id : null,
      matchedAlertId: validAlert ? validAlert.id : null,
      evidenceSnippet: String(raw.evidenceSnippet || '')
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 140),
      confidence,
    });
  }

  return sanitized;
}

/**
 * Cruza candidatos interpretados contra controles activos del mapa (<= 120m o mismo preset,
 * y <= 150m para levantamientos) devolviendo el contrato exacto de `/api/interpretar-controles`.
 */
export function resolveInterpretedControlItems(
  candidates = [],
  { activeControls = [], presets = [], nowMs = Date.now() } = {}
) {
  const visibleActive = (Array.isArray(activeControls) ? activeControls : []).filter((a) =>
    isControlAlertActive(a, nowMs)
  );
  const presetById = new Map(
    (Array.isArray(presets) ? presets : []).filter((p) => p?.id).map((p) => [String(p.id), p])
  );

  const items = [];
  let idx = 1;

  for (const cand of candidates) {
    if (!cand) continue;
    const preset = cand.presetId ? presetById.get(String(cand.presetId)) : null;

    let lat = typeof cand.lat === 'number' && Number.isFinite(cand.lat) ? cand.lat : null;
    let lng = typeof cand.lng === 'number' && Number.isFinite(cand.lng) ? cand.lng : null;

    if (preset && isValidJujuyCoords(preset.lat, preset.lng)) {
      lat = preset.lat;
      lng = preset.lng;
    } else if (!isValidJujuyCoords(lat, lng)) {
      lat = null;
      lng = null;
    }

    const title = String(cand.title || preset?.name || 'Control policial').trim().slice(0, 90);
    const zone = normalizeMacroZone(preset?.zone || cand.zone);

    if (cand.intent === 'clear') {
      let targetAlert = cand.matchedAlertId
        ? visibleActive.find((a) => String(a.id) === String(cand.matchedAlertId))
        : null;

      if (!targetAlert && preset) {
        targetAlert = visibleActive.find((a) => {
          const extra = parseExtraJsonSafe(a.extra);
          if (extra.presetId && String(extra.presetId) === String(preset.id)) return true;
          const dist = calculateDistanceMeters(preset.lat, preset.lng, a.lat, a.lng);
          return dist <= CLEAR_RADIUS_METERS;
        });
      }

      if (!targetAlert && isValidJujuyCoords(lat, lng)) {
        let bestDist = Infinity;
        for (const alert of visibleActive) {
          const dist = calculateDistanceMeters(lat, lng, alert.lat, alert.lng);
          if (dist <= CLEAR_RADIUS_METERS && dist < bestDist) {
            bestDist = dist;
            targetAlert = alert;
          }
        }
      }

      if (!targetAlert) {
        const normTitle = normalizePlaceText(title);
        if (normTitle.length >= 4) {
          targetAlert = visibleActive.find((a) => {
            const normAlert = normalizePlaceText(a.title || '');
            return normAlert && (normAlert.includes(normTitle) || normTitle.includes(normAlert));
          });
        }
      }

      if (!targetAlert) {
        continue;
      }

      const createdMs = targetAlert.created_at ? new Date(targetAlert.created_at).getTime() : nowMs;
      const minutesAgo = Math.max(0, Math.round((nowMs - createdMs) / 60000));

      items.push({
        tempId: `item-${idx++}`,
        status: 'ready_clear',
        defaultSelected: true,
        title: targetAlert.title || title,
        note: cand.note || '',
        zone: normalizeMacroZone(targetAlert.zone || zone),
        lat: typeof targetAlert.lat === 'number' ? targetAlert.lat : lat,
        lng: typeof targetAlert.lng === 'number' ? targetAlert.lng : lng,
        presetId: preset?.id || parseExtraJsonSafe(targetAlert.extra).presetId || null,
        matchedAlertId: targetAlert.id,
        matchedMinutesAgo: minutesAgo,
        evidenceSnippet: cand.evidenceSnippet || '',
        confidence: cand.confidence || 'medium',
      });
      continue;
    }

    if (!isValidJujuyCoords(lat, lng)) {
      items.push({
        tempId: `item-${idx++}`,
        status: 'needs_pin',
        defaultSelected: false,
        title,
        note: cand.note || '',
        zone,
        lat: null,
        lng: null,
        presetId: preset?.id || null,
        matchedAlertId: null,
        matchedMinutesAgo: null,
        evidenceSnippet: cand.evidenceSnippet || '',
        confidence: 'low',
      });
      continue;
    }

    let duplicateAlert = null;
    let bestDist = Infinity;
    for (const alert of visibleActive) {
      const extra = parseExtraJsonSafe(alert.extra);
      const samePreset = Boolean(preset?.id && extra.presetId && String(extra.presetId) === String(preset.id));
      const dist = calculateDistanceMeters(lat, lng, alert.lat, alert.lng);
      if (samePreset || dist <= DUPLICATE_RADIUS_METERS) {
        if (dist < bestDist || samePreset) {
          bestDist = dist;
          duplicateAlert = alert;
        }
      }
    }

    if (duplicateAlert) {
      const createdMs = duplicateAlert.created_at ? new Date(duplicateAlert.created_at).getTime() : nowMs;
      const minutesAgo = Math.max(0, Math.round((nowMs - createdMs) / 60000));
      items.push({
        tempId: `item-${idx++}`,
        status: 'duplicate_active',
        defaultSelected: false,
        title: duplicateAlert.title || title,
        note: cand.note || '',
        zone: normalizeMacroZone(duplicateAlert.zone || zone),
        lat,
        lng,
        presetId: preset?.id || null,
        matchedAlertId: duplicateAlert.id,
        matchedMinutesAgo: minutesAgo,
        evidenceSnippet: cand.evidenceSnippet || '',
        confidence: cand.confidence || 'high',
      });
    } else {
      items.push({
        tempId: `item-${idx++}`,
        status: 'ready_create',
        defaultSelected: true,
        title,
        note: cand.note || '',
        zone,
        lat,
        lng,
        presetId: preset?.id || null,
        matchedAlertId: null,
        matchedMinutesAgo: null,
        evidenceSnippet: cand.evidenceSnippet || '',
        confidence: cand.confidence || 'high',
      });
    }
  }

  return items;
}
