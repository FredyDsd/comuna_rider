import { supabase, isSupabaseConfigured } from './supabase.js';
import {
  getNativeAppVersionCode,
  isNativeAndroid,
  isPluginAvailable,
} from './nativePlatform.js';
import { sanitizeInternalDeepLink } from './pushUtils.js';

export const NATIVE_FCM_TOKEN_STORAGE_KEY = 'comuna_rider_native_fcm_token_v1';
export const CUSTOM_SOUNDS_MIN_VERSION_CODE = 2;

export const ANDROID_CHANNELS_V1 = [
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

export const ANDROID_CHANNELS = [
  {
    id: 'comuna_sos_v2',
    name: 'SOS Emergencias',
    description: 'Alertas urgentes de auxilio entre cadetes en ruta',
    importance: 5,
    sound: 'soscomuna',
    vibration: true,
    visibility: 1,
  },
  {
    id: 'comuna_control_v2',
    name: 'Controles Policiales',
    description: 'Operativos de tránsito y controles reportados en el mapa',
    importance: 4,
    sound: 'notificationpolice',
    vibration: true,
    visibility: 1,
  },
  {
    id: 'comuna_info_v1',
    name: 'Avisos Oficiales',
    description: 'Comunicados importantes de Administración',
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

export function getAndroidChannelsForVersion(versionCode) {
  return Number(versionCode) >= CUSTOM_SOUNDS_MIN_VERSION_CODE
    ? ANDROID_CHANNELS
    : ANDROID_CHANNELS_V1;
}

const defaultPushPluginModuleLoader = () => import('@capacitor/push-notifications');
let pushPluginModuleLoader = defaultPushPluginModuleLoader;
let appVersionCodeLoader = getNativeAppVersionCode;
let channelsCreatedPromise = null;
let channelsCreatedForVersion = null;

export function __setPushPluginLoaderForTests(loader, options = {}) {
  pushPluginModuleLoader =
    typeof loader === 'function' ? loader : defaultPushPluginModuleLoader;
  appVersionCodeLoader =
    typeof options?.getVersionCode === 'function'
      ? options.getVersionCode
      : getNativeAppVersionCode;
  channelsCreatedPromise = null;
  channelsCreatedForVersion = null;
}

function withTimeout(promise, timeoutMs, timeoutMessage = 'Tiempo de espera agotado.') {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });

  return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  });
}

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

// Importante: nunca devolver directamente el Proxy de registerPlugin() desde una
// función async; ECMAScript invoca `.then` si el valor resuelto es un thenable,
// y el Proxy de Capacitor trata `.then` como método de plugin inexistente que cuelga el await.
async function loadPushPlugin() {
  if (!isNativeAndroid() || !isPluginAvailable('PushNotifications')) {
    return { plugin: null };
  }
  try {
    const mod = await pushPluginModuleLoader();
    return { plugin: mod?.PushNotifications || null };
  } catch {
    return { plugin: null };
  }
}

export async function ensureAndroidPushChannels() {
  const { plugin: PushNotifications } = await loadPushPlugin();
  if (!PushNotifications || typeof PushNotifications.createChannel !== 'function') {
    return false;
  }

  let versionCode = 1;
  try {
    const resolved = Number(await appVersionCodeLoader());
    if (Number.isFinite(resolved) && resolved >= 1) {
      versionCode = resolved;
    }
  } catch {
    versionCode = 1;
  }

  if (!channelsCreatedPromise || channelsCreatedForVersion !== versionCode) {
    channelsCreatedForVersion = versionCode;
    const channels = getAndroidChannelsForVersion(versionCode);

    const channelTasks = Promise.all(
      channels.map((channel) =>
        withTimeout(
          PushNotifications.createChannel(channel),
          5000,
          `Tiempo de espera agotado al crear canal ${channel.id}.`
        )
          .then(() => true)
          .catch(() => false)
      )
    );

    const cleanupTask =
      versionCode >= CUSTOM_SOUNDS_MIN_VERSION_CODE &&
      typeof PushNotifications.deleteChannel === 'function'
        ? withTimeout(
            PushNotifications.deleteChannel({ id: 'comuna_sos_v1' }),
            3000,
            'Tiempo de espera agotado al eliminar canal obsoleto.'
          ).catch(() => {})
        : Promise.resolve();

    channelsCreatedPromise = Promise.all([channelTasks, cleanupTask])
      .then(([results]) => {
        const allOk = results.every(Boolean);
        if (!allOk) {
          channelsCreatedPromise = null;
          channelsCreatedForVersion = null;
        }
        return allOk;
      })
      .catch(() => {
        channelsCreatedPromise = null;
        channelsCreatedForVersion = null;
        return false;
      });
  }
  return channelsCreatedPromise;
}

export async function checkNativePushPermission() {
  const { plugin: PushNotifications } = await loadPushPlugin();
  if (!PushNotifications) return 'unsupported';
  try {
    const status = await withTimeout(
      PushNotifications.checkPermissions(),
      6000,
      'Tiempo de espera agotado al verificar permisos.'
    );
    return status?.receive || 'prompt';
  } catch {
    return 'prompt';
  }
}

export async function registerTokenOnServer(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || !isSupabaseConfigured) return false;

  writeCachedFcmToken(cleanToken);

  try {
    const {
      data: { session },
    } = await withTimeout(
      supabase.auth.getSession(),
      10000,
      'Tiempo de espera agotado al verificar sesión.'
    );
    if (!session?.user?.id) return false;

    const versionCode = await getNativeAppVersionCode();
    const { error } = await withTimeout(
      supabase.rpc('register_push_token', {
        p_token: cleanToken,
        p_version_code: versionCode,
      }),
      10000,
      'Tiempo de espera agotado al guardar token FCM.'
    );
    return !error;
  } catch {
    return false;
  }
}

export async function requestAndRegisterNativePush({
  promptIfNeeded = true,
  isAuthenticated = null,
} = {}) {
  const { plugin: PushNotifications } = await loadPushPlugin();
  if (!PushNotifications) {
    return {
      ok: false,
      permission: 'unsupported',
      message: 'Las notificaciones nativas solo están disponibles en el APK Android.',
    };
  }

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
      const requested = await withTimeout(
        PushNotifications.requestPermissions(),
        60000,
        'Tiempo de espera agotado al solicitar permiso.'
      );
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

  await ensureAndroidPushChannels();

  try {
    await withTimeout(
      PushNotifications.register(),
      10000,
      'Tiempo de espera agotado al registrar FCM.'
    );
    const cached = readCachedFcmToken();
    if (cached) {
      await registerTokenOnServer(cached);
    }
    return {
      ok: true,
      permission: 'granted',
      message:
        isAuthenticated === false
          ? 'Permiso otorgado en Android. Iniciá sesión en Perfil para vincular tu dispositivo.'
          : 'Notificaciones push Android activadas.',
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
  const { plugin: PushNotifications } = await loadPushPlugin();
  if (!PushNotifications) return false;

  const cached = readCachedFcmToken();
  if (cached) {
    await registerTokenOnServer(cached);
  }
  try {
    await withTimeout(
      PushNotifications.register(),
      10000,
      'Tiempo de espera agotado al registrar FCM.'
    );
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
  const { plugin: PushNotifications } = await loadPushPlugin();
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
