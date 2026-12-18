export const ALL_AUTHENTICATED_ROLES = [
  'ciudadano',
  'cadete_verificado',
  'cadete_emprendedor',
  'admin',
];

export const CADETE_ROLES = [
  'cadete_verificado',
  'cadete_emprendedor',
  'admin',
];

export const CUSTOM_SOUNDS_MIN_VERSION_CODE = 2;

const EVENT_TOGGLE_FIELD = {
  sos: 'sos_enabled',
  control: 'controles_enabled',
  admin_announcement: 'announcements_enabled',
  shift: 'shifts_enabled',
  feria: 'feria_enabled',
};

function clipText(value, maxLen = 110) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function getArgentinaHour(date = new Date()) {
  const utcHour = date.getUTCHours();
  return (utcHour - 3 + 24) % 24;
}

export function isWithinActiveWindow(hour, fromHour = 8, toHour = 1) {
  const h = Number(hour);
  const from = Number(fromHour);
  const to = Number(toHour);
  if (!Number.isFinite(h) || !Number.isFinite(from) || !Number.isFinite(to)) {
    return true;
  }
  if (from === to) return true;
  if (from < to) {
    return h >= from && h < to;
  }
  return h >= from || h < to;
}

export function shouldReceivePushNow(eventType, prefs, currentHourAR) {
  const toggleField = EVENT_TOGGLE_FIELD[eventType];
  if (!toggleField) return false;

  const normalized = prefs && typeof prefs === 'object' ? prefs : {};
  if (normalized[toggleField] === false) {
    return false;
  }

  const quietHoursEnabled = normalized.quiet_hours_enabled !== false;
  if (!quietHoursEnabled) {
    return true;
  }

  if (eventType === 'sos' && normalized.sos_ignore_quiet_hours === true) {
    return true;
  }

  const fromHour = Number.isInteger(normalized.active_from_hour)
    ? normalized.active_from_hour
    : 8;
  const toHour = Number.isInteger(normalized.active_to_hour)
    ? normalized.active_to_hour
    : 1;

  return isWithinActiveWindow(currentHourAR, fromHour, toHour);
}

export function parseAlertExtraSafe(rawExtra) {
  if (!rawExtra) return {};
  if (typeof rawExtra === 'object' && !Array.isArray(rawExtra)) return rawExtra;
  if (typeof rawExtra === 'string') {
    const trimmed = rawExtra.trim();
    if (!trimmed.startsWith('{')) return {};
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function classifyPushWebhookPayload(payload) {
  if (!payload || payload.type !== 'INSERT') return null;

  const table = String(payload.table || '')
    .replace(/^public\./i, '')
    .trim()
    .toLowerCase();
  const record = payload.record;
  if (!record || typeof record !== 'object' || !record.id) return null;

  const eventId = String(record.id);
  const authorUserId = record.user_id ? String(record.user_id) : null;

  if (table === 'alerts') {
    const parsedExtra = parseAlertExtraSafe(record.extra);
    const badge = String(record.badge || '');

    if (badge === '🚩 Reporte Feria' || parsedExtra.subType === 'feria_report') {
      return null;
    }

    const latNum = Number(record.lat);
    const lngNum = Number(record.lng);
    const coordsQuery =
      Number.isFinite(latNum) && Number.isFinite(lngNum)
        ? `&lat=${latNum}&lng=${lngNum}`
        : '';
    const zone = clipText(record.zone || 'Jujuy', 40) || 'Jujuy';

    if (record.category === 'sos' || record.type === 'sos') {
      const motivo = clipText(record.title || record.description || 'Emergencia de compañero', 70);
      return {
        eventType: 'sos',
        eventId,
        authorUserId,
        channelId: 'comuna_sos_v2',
        legacyChannelId: 'comuna_sos_v1',
        priority: 'HIGH',
        ttl: '1800s',
        sound: 'soscomuna',
        legacySound: 'sos_alert',
        tag: null,
        allowedRoles: CADETE_ROLES,
        title: `🚨 SOS en ${zone}`,
        body: `${motivo || 'Emergencia activa'} — Tocá para ver en el mapa`,
        url: `/?layer=sos${coordsQuery}`,
      };
    }

    if (badge === '📢 Aviso Admin' || parsedExtra.subType === 'admin_announcement') {
      const body = clipText(record.title || record.description || 'Nuevo comunicado oficial.', 110);
      return {
        eventType: 'admin_announcement',
        eventId,
        authorUserId,
        channelId: 'comuna_info_v1',
        priority: 'HIGH',
        ttl: '3600s',
        sound: null,
        tag: null,
        allowedRoles: CADETE_ROLES,
        title: '📢 Aviso oficial',
        body: body || 'Nuevo comunicado de Administración.',
        url: '/novedades',
      };
    }

    if (
      record.category === 'gruas' &&
      (parsedExtra.subType == null || parsedExtra.subType === 'control')
    ) {
      const titleText = clipText(record.title || 'Nuevo operativo vial reportado', 95);
      return {
        eventType: 'control',
        eventId,
        authorUserId,
        channelId: 'comuna_control_v2',
        legacyChannelId: 'comuna_info_v1',
        priority: 'HIGH',
        ttl: '3600s',
        sound: 'notificationpolice',
        legacySound: null,
        tag: null,
        allowedRoles: ALL_AUTHENTICATED_ROLES,
        title: `🚔 Control en ${zone}`,
        body: titleText || 'Nuevo control reportado en el mapa.',
        url: `/?layer=controles${coordsQuery}`,
      };
    }

    return null;
  }

  if (table === 'announcements') {
    const body = clipText(record.title || record.body || 'Nuevo comunicado oficial.', 110);
    return {
      eventType: 'admin_announcement',
      eventId,
      authorUserId,
      channelId: 'comuna_info_v1',
      priority: 'HIGH',
      ttl: '3600s',
      sound: null,
      tag: null,
      allowedRoles: CADETE_ROLES,
      title: '📢 Aviso oficial',
      body: body || 'Nuevo comunicado de Administración.',
      url: '/novedades',
    };
  }

  if (table === 'shifts') {
    const timeRange = clipText(record.time_range || 'Turno disponible', 40);
    const zone = clipText(record.zone || 'Jujuy', 40);
    const typeLabel =
      record.type === 'urgente'
        ? 'Urgente'
        : record.type === 'permuto'
        ? 'Permuta'
        : 'Turno libre';
    return {
      eventType: 'shift',
      eventId,
      authorUserId,
      channelId: 'comuna_silent_v1',
      priority: 'NORMAL',
      ttl: '7200s',
      sound: null,
      tag: 'comuna_shifts',
      allowedRoles: CADETE_ROLES,
      title: '📅 Turnos publicados',
      body: `${typeLabel}: ${timeRange}${zone ? ` • ${zone}` : ''}`,
      url: '/turnos',
    };
  }

  if (table === 'directory_items' && record.section === 'feria') {
    const itemTitle = clipText(record.title || 'Nueva publicación en la feria', 85);
    const price = clipText(record.price || '', 24);
    return {
      eventType: 'feria',
      eventId,
      authorUserId,
      channelId: 'comuna_silent_v1',
      priority: 'NORMAL',
      ttl: '7200s',
      sound: null,
      tag: 'comuna_feria',
      allowedRoles: CADETE_ROLES,
      title: '🛍️ Feria «Mulitas emprendedoras»',
      body: price ? `${itemTitle} • ${price}` : itemTitle,
      url: '/directorio',
    };
  }

  return null;
}

export function buildFcmMessage(
  token,
  classified,
  appVersionCode = CUSTOM_SOUNDS_MIN_VERSION_CODE
) {
  const parsedVer = Number(appVersionCode);
  const useLegacy =
    Number.isFinite(parsedVer) &&
    parsedVer > 0 &&
    parsedVer < CUSTOM_SOUNDS_MIN_VERSION_CODE;

  const channelId =
    useLegacy && classified.legacyChannelId
      ? classified.legacyChannelId
      : classified.channelId;
  const sound =
    useLegacy && Object.prototype.hasOwnProperty.call(classified, 'legacySound')
      ? classified.legacySound
      : classified.sound;

  const androidNotification = {
    channel_id: channelId,
    icon: 'ic_stat_comuna',
    color: '#EA0029',
  };
  if (sound) {
    androidNotification.sound = sound;
  }
  if (classified.tag) {
    androidNotification.tag = classified.tag;
  }

  return {
    message: {
      token,
      notification: {
        title: classified.title,
        body: classified.body,
      },
      data: {
        category: String(classified.eventType),
        url: String(classified.url || '/'),
        eventId: String(classified.eventId),
      },
      android: {
        priority: classified.priority,
        ttl: classified.ttl,
        notification: androidNotification,
      },
    },
  };
}

export function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!a || !b) return false;
  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const byteA = i < bufA.length ? bufA[i] : 0;
    const byteB = i < bufB.length ? bufB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

export function isDeadFcmTokenError(statusCode, responseBody) {
  if (Number(statusCode) === 404) return true;

  let parsed = responseBody;
  if (typeof responseBody === 'string') {
    try {
      parsed = JSON.parse(responseBody);
    } catch {
      parsed = null;
    }
  }

  const errObj = parsed?.error || parsed || {};
  const details = Array.isArray(errObj.details) ? errObj.details : [];
  for (const detail of details) {
    if (detail?.errorCode === 'UNREGISTERED') {
      return true;
    }
  }

  const statusText = String(errObj.status || '').toUpperCase();
  const messageText = String(errObj.message || '').toLowerCase();
  if (statusText === 'NOT_FOUND') return true;
  if (
    statusText === 'INVALID_ARGUMENT' &&
    (messageText.includes('registration token') || messageText.includes('not a valid fcm'))
  ) {
    return true;
  }

  return false;
}
