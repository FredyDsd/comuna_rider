import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALL_AUTHENTICATED_ROLES,
  CADETE_ROLES,
  buildFcmMessage,
  classifyPushWebhookPayload,
  getArgentinaHour,
  isDeadFcmTokenError,
  isWithinActiveWindow,
  parseAlertExtraSafe,
  shouldReceivePushNow,
  timingSafeStringEqual,
} from '../supabase/functions/send-push/logic.js';
import {
  compareAppVersion,
  getSchedulePresetId,
  normalizeNotificationPrefs,
  sanitizeInternalDeepLink,
} from '../src/lib/pushUtils.js';
import { shouldBypassWelcomeGate } from '../src/lib/welcomeGateUtils.js';
import {
  __setPushPluginLoaderForTests,
  checkNativePushPermission,
  ensureAndroidPushChannels,
  initNativePushListeners,
  requestAndRegisterNativePush,
} from '../src/lib/nativePush.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepoFile = (relPath) => fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');

test('send-push/logic: evalúa franjas horarias normales, cruce de medianoche (08-01), 24h y override SOS', () => {
  // Franja normal 08 a 22
  assert.equal(isWithinActiveWindow(8, 8, 22), true);
  assert.equal(isWithinActiveWindow(15, 8, 22), true);
  assert.equal(isWithinActiveWindow(21, 8, 22), true);
  assert.equal(isWithinActiveWindow(22, 8, 22), false);
  assert.equal(isWithinActiveWindow(7, 8, 22), false);

  // Cruce de medianoche 08 a 01
  assert.equal(isWithinActiveWindow(8, 8, 1), true);
  assert.equal(isWithinActiveWindow(23, 8, 1), true);
  assert.equal(isWithinActiveWindow(0, 8, 1), true);
  assert.equal(isWithinActiveWindow(1, 8, 1), false);
  assert.equal(isWithinActiveWindow(7, 8, 1), false);

  // Modo 24 hs
  assert.equal(isWithinActiveWindow(3, 0, 0), true);
  assert.equal(isWithinActiveWindow(14, 8, 8), true);

  // Hora Argentina fija UTC-3
  assert.equal(getArgentinaHour(new Date('2026-12-17T03:00:00Z')), 0);
  assert.equal(getArgentinaHour(new Date('2026-12-17T11:00:00Z')), 8);
  assert.equal(getArgentinaHour(new Date('2026-12-17T02:00:00Z')), 23);

  // Preferencias por defecto: 08..01 activo, 01..08 descanso (incluyendo SOS por defecto)
  assert.equal(shouldReceivePushNow('control', null, 12), true);
  assert.equal(shouldReceivePushNow('control', null, 0), true);
  assert.equal(shouldReceivePushNow('control', null, 3), false);
  assert.equal(shouldReceivePushNow('sos', null, 3), false);

  // Override sos_ignore_quiet_hours de madrugada
  assert.equal(
    shouldReceivePushNow('sos', { sos_enabled: true, quiet_hours_enabled: true, sos_ignore_quiet_hours: true }, 3),
    true
  );
  assert.equal(
    shouldReceivePushNow('sos', { sos_enabled: false, sos_ignore_quiet_hours: true }, 3),
    false
  );
  assert.equal(
    shouldReceivePushNow('control', { controles_enabled: true, quiet_hours_enabled: true, sos_ignore_quiet_hours: true }, 3),
    false
  );

  // Modo 24h sin descanso
  assert.equal(
    shouldReceivePushNow('shift', { shifts_enabled: true, quiet_hours_enabled: false }, 4),
    true
  );
  assert.equal(
    shouldReceivePushNow('feria', { feria_enabled: false, quiet_hours_enabled: false }, 14),
    false
  );
});

test('send-push/logic: clasifica payloads de webhooks (alerts, announcements, shifts, directory_items) y arma mensaje FCM', () => {
  assert.deepEqual(parseAlertExtraSafe(null), {});
  assert.deepEqual(parseAlertExtraSafe('{invalido'), {});
  assert.deepEqual(parseAlertExtraSafe('{"subType":"control"}'), { subType: 'control' });

  // Ignora eventos que no son INSERT
  assert.equal(
    classifyPushWebhookPayload({
      type: 'UPDATE',
      table: 'alerts',
      record: { id: 'a1', category: 'sos' },
    }),
    null
  );

  // 1. SOS -> canal comuna_sos_v2 + soscomuna en v2, fallback comuna_sos_v1 + sos_alert en v1
  const sosClassified = classifyPushWebhookPayload({
    type: 'INSERT',
    table: 'alerts',
    record: {
      id: 'sos-123',
      user_id: 'u-author',
      category: 'sos',
      type: 'sos',
      title: 'Pinchadura fuerte',
      zone: 'Alto Comedero',
      lat: -24.2365,
      lng: -65.261,
      extra: '{"subType":"sos"}',
    },
  });
  assert.equal(sosClassified?.eventType, 'sos');
  assert.equal(sosClassified?.channelId, 'comuna_sos_v2');
  assert.deepEqual(sosClassified?.allowedRoles, CADETE_ROLES);
  assert.equal(sosClassified?.url, '/?layer=sos&lat=-24.2365&lng=-65.261');
  const sosMsg = buildFcmMessage('fcm-tok-1', sosClassified);
  assert.equal(sosMsg.message.android.priority, 'HIGH');
  assert.equal(sosMsg.message.android.notification.sound, 'soscomuna');
  assert.equal(sosMsg.message.android.notification.channel_id, 'comuna_sos_v2');
  assert.equal(sosMsg.message.data.url, '/?layer=sos&lat=-24.2365&lng=-65.261');

  const sosMsgV1 = buildFcmMessage('fcm-tok-1', sosClassified, 1);
  assert.equal(sosMsgV1.message.android.notification.channel_id, 'comuna_sos_v1');
  assert.equal(sosMsgV1.message.android.notification.sound, 'sos_alert');

  // 2. Control -> canal comuna_control_v2 + notificationpolice en v2, fallback comuna_info_v1 en v1
  const ctrlClassified = classifyPushWebhookPayload({
    type: 'INSERT',
    table: 'public.alerts',
    record: {
      id: 'ctrl-1',
      user_id: 'u-1',
      category: 'gruas',
      badge: '🚓 Control Policial',
      title: 'Puente Lavalle',
      zone: 'Centro',
      lat: -24.1912,
      lng: -65.3014,
      extra: '{not-valid-json',
    },
  });
  assert.equal(ctrlClassified?.eventType, 'control');
  assert.equal(ctrlClassified?.channelId, 'comuna_control_v2');
  assert.deepEqual(ctrlClassified?.allowedRoles, ALL_AUTHENTICATED_ROLES);
  assert.equal(ctrlClassified?.url, '/?layer=controles&lat=-24.1912&lng=-65.3014');
  const ctrlMsgV2 = buildFcmMessage('fcm-tok-ctrl', ctrlClassified, 2);
  assert.equal(ctrlMsgV2.message.android.notification.channel_id, 'comuna_control_v2');
  assert.equal(ctrlMsgV2.message.android.notification.sound, 'notificationpolice');
  const ctrlMsgV1 = buildFcmMessage('fcm-tok-ctrl', ctrlClassified, 1);
  assert.equal(ctrlMsgV1.message.android.notification.channel_id, 'comuna_info_v1');
  assert.equal(ctrlMsgV1.message.android.notification.sound, undefined);

  // 3. Fallback legacy Aviso Admin en alerts -> admin_announcement
  const legacyAdmin = classifyPushWebhookPayload({
    type: 'INSERT',
    table: 'alerts',
    record: {
      id: 'adm-legacy',
      user_id: 'admin-1',
      category: 'gruas',
      badge: '📢 Aviso Admin',
      title: 'Corte programado en centro',
      extra: '{"subType":"admin_announcement"}',
    },
  });
  assert.equal(legacyAdmin?.eventType, 'admin_announcement');
  assert.equal(legacyAdmin?.channelId, 'comuna_info_v1');
  assert.equal(legacyAdmin?.url, '/novedades');

  // 4. Ignora lluvia, gomería y reporte feria
  assert.equal(
    classifyPushWebhookPayload({
      type: 'INSERT',
      table: 'alerts',
      record: { id: 'l1', category: 'lluvia', title: 'Badén' },
    }),
    null
  );
  assert.equal(
    classifyPushWebhookPayload({
      type: 'INSERT',
      table: 'alerts',
      record: { id: 'g1', category: 'gomeria', title: 'Gomería' },
    }),
    null
  );
  assert.equal(
    classifyPushWebhookPayload({
      type: 'INSERT',
      table: 'alerts',
      record: {
        id: 'rf1',
        category: 'gruas',
        badge: '🚩 Reporte Feria',
        extra: '{"subType":"feria_report"}',
      },
    }),
    null
  );

  // 5. Announcements table -> admin_announcement (se mantiene en comuna_info_v1 sin sonido policial)
  const ann = classifyPushWebhookPayload({
    type: 'INSERT',
    table: 'announcements',
    record: { id: 'ann-1', user_id: 'admin-1', title: 'Reunión hoy 20 hs' },
  });
  assert.equal(ann?.eventType, 'admin_announcement');
  assert.equal(ann?.channelId, 'comuna_info_v1');
  const annMsg = buildFcmMessage('tok-ann', ann, 2);
  assert.equal(annMsg.message.android.notification.channel_id, 'comuna_info_v1');
  assert.equal(annMsg.message.android.notification.sound, undefined);

  // 6. Shifts -> comuna_silent_v1, NORMAL, tag comuna_shifts
  const sh = classifyPushWebhookPayload({
    type: 'INSERT',
    table: 'shifts',
    record: {
      id: 'sh-1',
      user_id: 'cadete-1',
      type: 'permuto',
      time_range: '19:00 a 23:00',
      zone: 'Centro',
    },
  });
  assert.equal(sh?.eventType, 'shift');
  assert.equal(sh?.channelId, 'comuna_silent_v1');
  const shMsg = buildFcmMessage('tok-2', sh);
  assert.equal(shMsg.message.android.priority, 'NORMAL');
  assert.equal(shMsg.message.android.notification.tag, 'comuna_shifts');
  assert.equal(shMsg.message.data.url, '/turnos');

  // 7. Directory items: solo section === 'feria'
  const feria = classifyPushWebhookPayload({
    type: 'INSERT',
    table: 'directory_items',
    record: { id: 'f-1', user_id: 'cadete-2', section: 'feria', title: 'Empanadas x12', price: '$7.500' },
  });
  assert.equal(feria?.eventType, 'feria');
  assert.equal(feria?.channelId, 'comuna_silent_v1');
  assert.equal(buildFcmMessage('tok-3', feria).message.android.notification.tag, 'comuna_feria');

  assert.equal(
    classifyPushWebhookPayload({
      type: 'INSERT',
      table: 'directory_items',
      record: { id: 's-1', section: 'servicios', title: 'Taller' },
    }),
    null
  );

  // Secreto y tokens muertos FCM
  assert.equal(timingSafeStringEqual('secreto-123', 'secreto-123'), true);
  assert.equal(timingSafeStringEqual('secreto-123', 'secreto-124'), false);
  assert.equal(timingSafeStringEqual('', ''), false);

  assert.equal(
    isDeadFcmTokenError(404, { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }),
    true
  );
  assert.equal(
    isDeadFcmTokenError(400, {
      error: { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token' },
    }),
    true
  );
  assert.equal(isDeadFcmTokenError(503, { error: { status: 'UNAVAILABLE' } }), false);
});

test('pushUtils y welcomeGateUtils: versionado, deep links seguros, presets y bypass WelcomeGate', () => {
  assert.equal(
    compareAppVersion(1, {
      latestVersionCode: 1,
      latestVersionName: '1.0.0',
      minSupportedVersionCode: 1,
      downloadUrl: 'https://github.com/FredyDsd/comuna_rider/releases/latest/download/comuna-rider.apk',
    }).status,
    'up_to_date'
  );

  assert.equal(
    compareAppVersion(1, {
      latestVersionCode: 2,
      latestVersionName: '1.1.0',
      minSupportedVersionCode: 1,
      downloadUrl: 'https://github.com/FredyDsd/comuna_rider/releases/latest/download/comuna-rider.apk',
    }).status,
    'optional'
  );

  const reqUpdate = compareAppVersion(1, {
    latestVersionCode: 3,
    latestVersionName: '2.0.0',
    minSupportedVersionCode: 2,
    downloadUrl: 'javascript:alert(1)',
  });
  assert.equal(reqUpdate.status, 'required');
  assert.match(reqUpdate.downloadUrl, /^https:\/\/github\.com\/FredyDsd\/comuna_rider/);

  assert.equal(sanitizeInternalDeepLink('/?layer=sos&lat=-24.18&lng=-65.3'), '/?layer=sos&lat=-24.18&lng=-65.3');
  assert.equal(sanitizeInternalDeepLink('/novedades'), '/novedades');
  assert.equal(sanitizeInternalDeepLink('/app'), '/app');
  assert.equal(sanitizeInternalDeepLink('https://comunarider.vercel.app/turnos'), '/turnos');
  assert.equal(sanitizeInternalDeepLink('//evil.com/phish'), '/');
  assert.equal(sanitizeInternalDeepLink('javascript:alert(1)'), '/');
  assert.equal(sanitizeInternalDeepLink('/admin-falso'), '/');

  assert.equal(getSchedulePresetId(normalizeNotificationPrefs(null)), '08-01');
  assert.equal(getSchedulePresetId({ quiet_hours_enabled: true, active_from_hour: 8, active_to_hour: 2 }), '08-02');
  assert.equal(getSchedulePresetId({ quiet_hours_enabled: false, active_from_hour: 0, active_to_hour: 0 }), '24h');

  assert.equal(shouldBypassWelcomeGate({ pathname: '/' }, { isNative: false }), false);
  assert.equal(shouldBypassWelcomeGate({ pathname: '/' }, { isNative: true }), true);
  assert.equal(shouldBypassWelcomeGate({ pathname: '/app' }, { isNative: false }), true);
  assert.equal(shouldBypassWelcomeGate({ pathname: '/', search: '?code=pkce-123' }, { isNative: false }), true);
});

test('Invariantes SQL, Vercel, Capacitor Android, Assets nativos, CI y UI sin alert()', () => {
  for (const sqlPath of ['supabase/migration_push_notifications.sql', 'supabase/schema.sql']) {
    const sql = readRepoFile(sqlPath);
    assert.match(sql, /enforce_alert_insert_rate_limit\(\)/i);
    assert.match(sql, /enforce_shift_insert_rate_limit\(\)/i);
    assert.match(sql, /enforce_directory_insert_rate_limit\(\)/i);
    assert.match(sql, /create table if not exists public\.push_tokens/i);
    assert.match(sql, /create table if not exists public\.notification_preferences/i);
    assert.match(sql, /create table if not exists public\.push_dispatch_log/i);
    assert.match(sql, /create or replace function public\.register_push_token\(/i);
    assert.match(sql, /create or replace function public\.unregister_push_token\(/i);
    assert.match(sql, /deleted_push_dispatch_logs/i);
  }

  const vercel = JSON.parse(readRepoFile('vercel.json'));
  const globalHeaders = vercel.headers.find((h) => h.source === '/(.*)')?.headers || [];
  assert.ok(globalHeaders.some((h) => h.key === 'Content-Security-Policy'));
  assert.ok(vercel.headers.some((h) => h.source === '/app-version.json'));
  assert.match(vercel.rewrites[0].source, /app-version\\\.json/);
  assert.match(vercel.rewrites[0].source, /offline\\\.html/);

  const appVersion = JSON.parse(readRepoFile('public/app-version.json'));
  assert.ok(appVersion.latestVersionCode >= 1);
  assert.ok(appVersion.minSupportedVersionCode >= 1);
  assert.match(appVersion.downloadUrl, /^https:\/\/github\.com\/FredyDsd\/comuna_rider/);

  const offlineHtml = readRepoFile('public/offline.html');
  assert.match(offlineHtml, /Reintentar conexi/);

  const capConfig = JSON.parse(readRepoFile('capacitor.config.json'));
  assert.equal(capConfig.appId, 'ar.comunarider.app');
  assert.equal(capConfig.server?.url, 'https://comunarider.vercel.app');
  assert.equal(capConfig.server?.cleartext, false);
  assert.equal(capConfig.server?.errorPath, 'offline.html');

  const manifestXml = readRepoFile('android/app/src/main/AndroidManifest.xml');
  assert.match(manifestXml, /android\.permission\.POST_NOTIFICATIONS/);
  assert.match(manifestXml, /android:scheme="comunarider"/);
  assert.match(manifestXml, /android:host="auth-callback"/);
  assert.match(manifestXml, /@drawable\/ic_stat_comuna/);

  const statIconXml = readRepoFile('android/app/src/main/res/drawable/ic_stat_comuna.xml');
  assert.match(statIconXml, /<vector/);

  const wavBuf = fs.readFileSync(path.join(ROOT_DIR, 'android/app/src/main/res/raw/sos_alert.wav'));
  assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');

  const mp3Buf = fs.readFileSync(
    path.join(ROOT_DIR, 'android/app/src/main/res/raw/notificationpolice.mp3')
  );
  assert.ok(mp3Buf.length > 1000);
  const isValidMp3 =
    mp3Buf.subarray(0, 3).toString('ascii') === 'ID3' ||
    (mp3Buf[0] === 0xff && (mp3Buf[1] & 0xe0) === 0xe0);
  assert.equal(isValidMp3, true);

  const m4aBuf = fs.readFileSync(path.join(ROOT_DIR, 'android/app/src/main/res/raw/soscomuna.m4a'));
  assert.ok(m4aBuf.length > 1000);
  assert.equal(m4aBuf.subarray(4, 8).toString('ascii'), 'ftyp');

  const workflow = readRepoFile('.github/workflows/android-release.yml');
  assert.match(workflow, /assembleRelease/);
  assert.match(workflow, /apksigner/);
  assert.match(workflow, /comuna-rider\.apk/);

  for (const uiPath of [
    'src/pages/DescargaAppPage.jsx',
    'src/components/Header.jsx',
    'src/components/Layout.jsx',
    'src/App.jsx',
  ]) {
    const src = readRepoFile(uiPath);
    assert.doesNotMatch(src, /(^|[^\w.])alert\(/m, `Se encontró alert() en ${uiPath}`);
  }
});

test('nativePush: evita cuelgue con Proxy thenable de Capacitor al pedir permiso, crear canales v1/v2 y registrar listeners', async () => {
  const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

  let permissionState = 'prompt';
  let requestPermissionsCalls = 0;
  let registerCalls = 0;
  let thenAccessed = false;
  const createdChannels = [];
  const deletedChannels = [];
  const addedListeners = [];
  const removedListeners = [];

  const pluginImpl = {
    checkPermissions: async () => ({ receive: permissionState }),
    requestPermissions: async () => {
      requestPermissionsCalls += 1;
      permissionState = 'granted';
      return { receive: 'granted' };
    },
    createChannel: async (channel) => {
      createdChannels.push(channel.id);
    },
    deleteChannel: async ({ id }) => {
      deletedChannels.push(id);
    },
    register: async () => {
      registerCalls += 1;
    },
    addListener: async (eventName) => {
      addedListeners.push(eventName);
      return {
        remove: () => {
          removedListeners.push(eventName);
        },
      };
    },
  };

  // Replica exacta del Proxy de @capacitor/core registerPlugin(), donde acceder a `.then`
  // devuelve una función de método inexistente que nunca llama (resolve, reject).
  const capacitorLikeProxy = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === '$$typeof') return undefined;
        if (prop === 'toJSON') return () => ({});
        if (prop === 'then') {
          thenAccessed = true;
          return () => Promise.reject(new Error('PushNotifications.then() not implemented on android'));
        }
        if (Object.prototype.hasOwnProperty.call(pluginImpl, prop)) {
          return pluginImpl[prop];
        }
        return () =>
          Promise.reject(new Error(`PushNotifications.${String(prop)}() not implemented on android`));
      },
    }
  );

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        isPluginAvailable: (name) => name === 'PushNotifications',
      },
    },
  });

  __setPushPluginLoaderForTests(async () => ({ PushNotifications: capacitorLikeProxy }), {
    getVersionCode: async () => 2,
  });

  try {
    const initialPerm = await Promise.race([
      checkNativePushPermission(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('checkNativePushPermission se colgó')), 1000)
      ),
    ]);
    assert.equal(initialPerm, 'prompt');

    const res = await Promise.race([
      requestAndRegisterNativePush({ promptIfNeeded: true, isAuthenticated: false }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('requestAndRegisterNativePush se colgó')), 1000)
      ),
    ]);

    assert.equal(res.ok, true);
    assert.equal(res.permission, 'granted');
    assert.equal(requestPermissionsCalls, 1);
    assert.equal(registerCalls, 1);
    assert.deepEqual(createdChannels.sort(), [
      'comuna_control_v2',
      'comuna_info_v1',
      'comuna_silent_v1',
      'comuna_sos_v2',
    ]);
    assert.deepEqual(deletedChannels, ['comuna_sos_v1']);
    assert.match(res.message, /Perfil/i);

    assert.equal(await ensureAndroidPushChannels(), true);

    const cleanup = await Promise.race([
      initNativePushListeners(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('initNativePushListeners se colgó')), 1000)
      ),
    ]);
    assert.deepEqual(addedListeners, [
      'registration',
      'registrationError',
      'pushNotificationReceived',
      'pushNotificationActionPerformed',
    ]);

    cleanup();
    assert.deepEqual(removedListeners, [
      'registration',
      'registrationError',
      'pushNotificationReceived',
      'pushNotificationActionPerformed',
    ]);

    // Verifica compatibilidad retroactiva para APK v1.0.0 (versionCode = 1)
    createdChannels.length = 0;
    deletedChannels.length = 0;
    __setPushPluginLoaderForTests(async () => ({ PushNotifications: capacitorLikeProxy }), {
      getVersionCode: async () => 1,
    });
    assert.equal(await ensureAndroidPushChannels(), true);
    assert.deepEqual(createdChannels.sort(), [
      'comuna_info_v1',
      'comuna_silent_v1',
      'comuna_sos_v1',
    ]);
    assert.deepEqual(deletedChannels, []);
    assert.equal(thenAccessed, false);
  } finally {
    __setPushPluginLoaderForTests(null);
    if (prevWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', prevWindowDescriptor);
    } else {
      delete globalThis.window;
    }
  }
});
