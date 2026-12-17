import { supabase, isSupabaseConfigured } from './supabase.js';
import {
  getNativeAppVersionCode,
  isNativeAndroid,
  isPluginAvailable,
} from './nativePlatform.js';
import { sanitizeInternalDeepLink } from './pushUtils.js';

export const NATIVE_FCM_TOKEN_STORAGE_KEY = 'comuna_rider_native_fcm_token_v1';

export const ANDROID_CHANNELS = [
  {
    id: 'comuna_sos_v1',
    name: 'SOS Emergencias',
    description: 'Alertas urgentes de auxilio entre cadetes en ruta',
    importance: 5,
    sound: 'sos_alert',
    vibration: true,
    visibility: 1,
  },
  {
    id: 'comuna_info_v1',
    name: 'Controles y Avisos',
    description: 'Controles policiales y avisos oficiales de Administración',
    importance: 4,
    vibration: true,
    visibility: 1,
  },
  {
    id: 'comuna_silent_v1',
    name: 'Turnos y Feria',
    description: 'Avisos silenciosos de turnos publicados y Feria Mulitas',
    importance: 2,
    vibration: false,
    visibility: 1,
  },
];

let channelsCreatedPromise = null;

function readCachedFcmToken() {
  try {
    if (typeof localStorage === 'undefined') return '';
    return String(localStorage.getItem(NATIVE_FCM_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function writeCachedFcmToken(token) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (token) {
      localStorage.setItem(NATIVE_FCM_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(NATIVE_FCM_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignora error de storage
  }
}

async function getPushPlugin() {
  if (!isNativeAndroid() || !isPluginAvailable('PushNotifications')) {
    return null;
  }
  const mod = await import('@capacitor/push-notifications');
  return mod?.PushNotifications || null;
}

export async function ensureAndroidPushChannels() {
  const PushNotifications = await getPushPlugin();
  if (!PushNotifications || typeof PushNotifications.createChannel !== 'function') {
    return false;
  }
  if (!channelsCreatedPromise) {
    channelsCreatedPromise = Promise.all(
      ANDROID_CHANNELS.map((channel) =>
        PushNotifications.createChannel(channel).catch(() => {})
      )
    )
      .then(() => true)
      .catch(() => {
        channelsCreatedPromise = null;
        return false;
      });
  }
  return channelsCreatedPromise;
}

export async function checkNativePushPermission() {
  const PushNotifications = await getPushPlugin();
  if (!PushNotifications) return 'unsupported';
  try {
    const status = await PushNotifications.checkPermissions();
    return status?.receive || 'prompt';
  } catch {
    return 'unsupported';
  }
}

export async function registerTokenOnServer(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || !isSupabaseConfigured) return false;

  writeCachedFcmToken(cleanToken);

  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user?.id) return false;

    const versionCode = await getNativeAppVersionCode();
    const { error } = await supabase.rpc('register_push_token', {
      p_token: cleanToken,
      p_version_code: versionCode,
    });
    return !error;
  } catch {
    return false;
  }
}

export async function requestAndRegisterNativePush({ promptIfNeeded = true } = {}) {
  const PushNotifications = await getPushPlugin();
  if (!PushNotifications) {
    return {
      ok: false,
      permission: 'unsupported',
      message: 'Las notificaciones nativas solo están disponibles en el APK Android.',
    };
  }

  await ensureAndroidPushChannels();

  let receiveState = await checkNativePushPermission();
  if (receiveState !== 'granted') {
    if (!promptIfNeeded) {
      return {
        ok: false,
        permission: receiveState,
        message: 'Todavía no autorizaste las notificaciones en Android.',
      };
    }
    try {
      const requested = await PushNotifications.requestPermissions();
      receiveState = requested?.receive || 'denied';
    } catch {
      return {
        ok: false,
        permission: 'denied',
        message: 'No se pudo solicitar el permiso de notificaciones.',
      };
    }
  }

  if (receiveState !== 'granted') {
    return {
      ok: false,
      permission: receiveState,
      message:
        receiveState === 'denied'
          ? 'Notificaciones bloqueadas en Android. Habilitalas desde Ajustes → Apps → Comuna Rider.'
          : 'No se otorgó el permiso de notificaciones.',
    };
  }

  try {
    await PushNotifications.register();
    const cached = readCachedFcmToken();
    if (cached) {
      await registerTokenOnServer(cached);
    }
    return {
      ok: true,
      permission: 'granted',
      message: 'Notificaciones push Android activadas.',
    };
  } catch {
    return {
      ok: false,
      permission: receiveState,
      message: 'Permiso otorgado, pero no se pudo registrar el dispositivo con FCM.',
    };
  }
}

export async function syncRegisteredPushToken(userId) {
  if (!userId || !isNativeAndroid() || !isPluginAvailable('PushNotifications')) {
    return false;
  }
  const permission = await checkNativePushPermission();
  if (permission !== 'granted') {
    return false;
  }
  await ensureAndroidPushChannels();
  const PushNotifications = await getPushPlugin();
  if (!PushNotifications) return false;

  const cached = readCachedFcmToken();
  if (cached) {
    await registerTokenOnServer(cached);
  }
  try {
    await PushNotifications.register();
    return true;
  } catch {
    return false;
  }
}

export async function unregisterNativePushToken() {
  const token = readCachedFcmToken();
  writeCachedFcmToken('');
  if (!token || !isSupabaseConfigured) return false;

  try {
    const { error } = await supabase.rpc('unregister_push_token', {
      p_token: token,
    });
    return !error;
  } catch {
    return false;
  }
}

export async function initNativePushListeners({
  onForegroundNotification,
  onDeepLink,
  getUserId,
} = {}) {
  const PushNotifications = await getPushPlugin();
  if (!PushNotifications) {
    return () => {};
  }

  await ensureAndroidPushChannels();

  const handles = [];

  try {
    const regHandle = await PushNotifications.addListener('registration', async (token) => {
      const value = String(token?.value || '').trim();
      if (!value) return;
      writeCachedFcmToken(value);
      if (getUserId?.()) {
        await registerTokenOnServer(value);
      }
    });
    handles.push(regHandle);

    const errHandle = await PushNotifications.addListener('registrationError', (err) => {
      console.warn('[Comuna Rider] Error de registro FCM:', err?.error || err);
    });
    handles.push(errHandle);

    const fgHandle = await PushNotifications.addListener(
      'pushNotificationReceived',
      (notification) => {
        const data = notification?.data || {};
        onForegroundNotification?.({
          title: notification?.title || 'Nueva alerta en Comuna Rider',
          body: notification?.body || '',
          category: String(data.category || 'info'),
          eventId: String(data.eventId || ''),
          url: sanitizeInternalDeepLink(data.url || '/'),
        });
      }
    );
    handles.push(fgHandle);

    const tapHandle = await PushNotifications.addListener(
      'pushNotificationActionPerformed',
      (action) => {
        const rawUrl = action?.notification?.data?.url || '/';
        onDeepLink?.(sanitizeInternalDeepLink(rawUrl));
      }
    );
    handles.push(tapHandle);
  } catch (err) {
    console.warn('[Comuna Rider] No se pudieron inicializar listeners FCM:', err);
  }

  return () => {
    for (const handle of handles) {
      try {
        handle?.remove?.();
      } catch {
        // Ignora error al desmontar listener
      }
    }
  };
}
