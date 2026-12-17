import { isNativeAndroid } from './nativePlatform.js';

export const NOTIF_PREFS_STORAGE_KEY = 'comuna_rider_browser_notif_prefs_v1';
export const NOTIFIED_IDS_STORAGE_KEY = 'comuna_rider_notified_alert_ids_v1';

const DEFAULT_PREFS = {
  enabled: false,
  controles: true,
  sos: true,
};

const memoryNotifiedIds = new Set();

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export function getNotificationPrefs() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS };
    const raw = localStorage.getItem(NOTIF_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed?.enabled),
      controles: parsed?.controles !== false,
      sos: parsed?.sos !== false,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveNotificationPrefs(patch = {}) {
  const current = getNotificationPrefs();
  const next = {
    ...current,
    ...patch,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    controles: patch.controles !== undefined ? Boolean(patch.controles) : current.controles,
    sos: patch.sos !== undefined ? Boolean(patch.sos) : current.sos,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(NOTIF_PREFS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignora errores de storage
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('comuna-notif-prefs-changed', { detail: next }));
  }
  return next;
}

export function hasAlertBeenNotified(alertId) {
  if (!alertId) return false;
  if (memoryNotifiedIds.has(alertId)) return true;
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(NOTIFIED_IDS_STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) && arr.includes(alertId);
  } catch {
    return false;
  }
}

export function markAlertAsNotified(alertId) {
  if (!alertId) return;
  memoryNotifiedIds.add(alertId);
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(NOTIFIED_IDS_STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    const current = Array.isArray(arr) ? arr : [];
    if (!current.includes(alertId)) {
      const updated = [alertId, ...current].slice(0, 80);
      localStorage.setItem(NOTIFIED_IDS_STORAGE_KEY, JSON.stringify(updated));
    }
  } catch {
    // Ignora errores de storage
  }
}

function parseAlertExtra(rawExtra) {
  if (!rawExtra) return {};
  if (typeof rawExtra === 'object') return rawExtra;
  if (typeof rawExtra === 'string' && rawExtra.trim().startsWith('{')) {
    try {
      return JSON.parse(rawExtra);
    } catch {
      return {};
    }
  }
  return {};
}

export function classifyNotifiableAlert(
  row,
  { canUseCadeteTools = false, currentUserId = null } = {}
) {
  if (!row || !row.id) return null;
  if (currentUserId && row.user_id && row.user_id === currentUserId) return null;

  const extraStr = typeof row.extra === 'string' ? row.extra : JSON.stringify(row.extra || '');
  if (
    row.badge === '🚩 Reporte Feria' ||
    row.badge === '📢 Aviso Admin' ||
    extraStr.includes('"feria_report"') ||
    extraStr.includes('"admin_announcement"')
  ) {
    return null;
  }

  const coordsQuery =
    typeof row.lat === 'number' && typeof row.lng === 'number'
      ? `&lat=${row.lat}&lng=${row.lng}`
      : '';

  if (row.category === 'sos' || row.type === 'sos') {
    if (!canUseCadeteTools) return null;
    return {
      id: row.id,
      kind: 'sos',
      title: '🚨 ALERTA SOS EN JUJUY',
      body: `${row.title || 'Emergencia SOS'}${row.zone ? ` • ${row.zone}` : ''}`,
      tag: `sos-${row.id}`,
      url: `/?layer=sos${coordsQuery}`,
      requireInteraction: true,
      vibrate: [250, 120, 250, 120, 250],
    };
  }

  const parsedExtra = parseAlertExtra(row.extra);
  if (row.category === 'gruas' || parsedExtra.subType === 'control') {
    return {
      id: row.id,
      kind: 'controles',
      title: '🚓 Nuevo Control en Jujuy',
      body: `${row.title || 'Operativo vial'}${row.zone ? ` • ${row.zone}` : ''}`,
      tag: `control-${row.id}`,
      url: `/?layer=controles${coordsQuery}`,
      requireInteraction: false,
      vibrate: [180, 90, 180],
    };
  }

  return null;
}

export async function requestBrowserNotificationPermission() {
  if (!isNotificationSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      message:
        'Este navegador no soporta notificaciones web (en iPhone instalá la app en Inicio primero).',
    };
  }

  if (Notification.permission === 'denied') {
    return {
      ok: false,
      permission: 'denied',
      message:
        'Las notificaciones están bloqueadas. Habilitalas desde el candado/ajustes del navegador.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    saveNotificationPrefs({ enabled: true });
    return {
      ok: true,
      permission: 'granted',
      message: 'Notificaciones activadas.',
    };
  }

  return {
    ok: false,
    permission,
    message:
      permission === 'denied'
        ? 'Bloqueaste el permiso. Podés reactivarlo desde la configuración del sitio.'
        : 'No se otorgó el permiso de notificaciones.',
  };
}

export async function showBrowserNotification(payload, { onNavigate } = {}) {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  const targetUrl = payload?.url || '/';
  const options = {
    body: payload?.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: payload?.tag,
    requireInteraction: Boolean(payload?.requireInteraction),
    vibrate: payload?.vibrate,
    data: { url: targetUrl },
  };

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(payload.title, options);
        return true;
      }
    }
  } catch {
    // Fallback a window.Notification si Service Worker falla
  }

  try {
    const n = new Notification(payload.title, options);
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignora error de focus
      }
      if (onNavigate && targetUrl) {
        onNavigate(targetUrl);
      } else if (targetUrl) {
        window.location.assign(targetUrl);
      }
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

export async function notifyForAlertRow(
  row,
  { canUseCadeteTools = false, currentUserId = null, onNavigate } = {}
) {
  if (isNativeAndroid()) return false;
  if (getNotificationPermission() !== 'granted') return false;
  const prefs = getNotificationPrefs();
  if (!prefs.enabled) return false;

  const payload = classifyNotifiableAlert(row, { canUseCadeteTools, currentUserId });
  if (!payload) return false;
  if (!prefs[payload.kind]) return false;
  if (hasAlertBeenNotified(payload.id)) return false;

  markAlertAsNotified(payload.id);
  return showBrowserNotification(payload, { onNavigate });
}
