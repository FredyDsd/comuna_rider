# Design Doc: App Android (Capacitor + FCM), Botón PWA y Distribución — Comuna Rider

> **Estado:** Propuesta técnica lista para validación Goldfish (pre-implementación).  
> **Rama de diseño:** `docs/ideas-apk-fcm`  
> **Principio rector:** Un solo repositorio (`FredyDsd/comuna_rider`, público), un solo backend principal (Supabase) y convivencia real entre **Web/PWA** y **APK Android**.

---

## 1. Objetivo y Alcance (v1)

Permitir que los repartidores de Jujuy reciban **notificaciones push confiables en segundo plano** (incluso con pantalla apagada o usando PedidosYa/Google Maps encima) mediante un **APK Android (Capacitor + FCM)** que carga en vivo `https://comunarider.vercel.app`, manteniendo operativa la **Web/PWA** con un botón visible de instalación para iOS y usuarios que no deseen instalar APK.

### Decisiones cerradas de producto
1. **Alcance v1 de push en segundo plano:** Exclusivo del **APK Android (FCM)**. La Web/PWA conserva sus notificaciones locales actuales por Realtime ([`src/lib/browserNotifications.js`](../src/lib/browserNotifications.js)) y suma un botón visible **"Instalar App"** + página pública `/app`.
2. **Audiencia por categoría (siempre excluyendo `is_banned = true` y al autor del evento):**
   - `🚨 SOS Emergencia`: **Nivel 2+** (`cadete_verificado`, `cadete_emprendedor`, `admin`).
   - `🚔 Controles policiales`: **Nivel 1 (`ciudadano`) + Nivel 2+** (solo cuentas autenticadas; excluye visitantes anónimos).
   - `📢 Avisos oficiales del Admin`: **Nivel 2+**.
   - `📅 Turnos publicados`: **Nivel 2+**.
   - `🛍️ Feria «Mulitas emprendedoras»`: **Nivel 2+**.
3. **Franja horaria por defecto:** **08:00 a 01:00** hora fija `America/Argentina/Jujuy` (`UTC-3`), evaluada **en servidor**.
   - Modo descanso automático de **01:00 a 08:00**.
   - `🚨 SOS Emergencia` **respeta el descanso por defecto**, pero el usuario puede activar el switch opcional **"Recibir SOS también de madrugada"** (`sos_ignore_quiet_hours = true`).
   - Presets en UI de la campanita: `08:00 a 01:00` (default), `08:00 a 02:00`, y `Siempre (24 hs)`.
4. **Hosting y distribución del APK:** **GitHub Releases** en `FredyDsd/comuna_rider` (repositorio confirmado **público**, por lo que la URL `https://github.com/FredyDsd/comuna_rider/releases/latest/download/comuna-rider.apk` es accesible sin autenticación ni 404).
5. **Excepción acotada a Regla 1 de [`DESICIONES.md`](./DESICIONES.md):** Al implementar esta fase se registrará explícitamente en `DESICIONES.md` que **Firebase Cloud Messaging (FCM)** se utiliza **exclusivamente como transporte de notificaciones push Android** (nunca Auth ni Firestore), con la API Key de `google-services.json` restringida en Google Cloud por `packageName` + SHA-1 del `keystore`.

---

## 2. Pre-requisito Obligatorio de Seguridad (Anti-Spam SQL)

Antes de conectar webhooks de base de datos a FCM, se debe cerrar el pendiente #1 de [`proyecto/SEGURIDAD.md`](./SEGURIDAD.md) agregando triggers `BEFORE INSERT` de *rate limiting* en PostgreSQL (`supabase/migration_push_notifications.sql` + `supabase/schema.sql`):

| Tabla | Regla de Rate Limit por `user_id` | Excepción |
| :--- | :--- | :--- |
| `public.alerts` | Nivel 1 (`ciudadano`): máx. **3 filas / 10 min**. Nivel 2+: máx. **10 filas / 10 min**. | `admin` sin tope |
| `public.shifts` | Máx. **10 filas / 1 hora**. | `admin` sin tope |
| `public.directory_items` | Máx. **10 filas / 1 hora**. | `admin` sin tope |

Esto impide que una cuenta recién registrada dispare ráfagas de notificaciones push a toda la comunidad o agote cuota de Edge Functions.

---

## 3. Esquema de Base de Datos, RLS y Disparadores

Archivo de migración incremental: `supabase/migration_push_notifications.sql` (y reflejado en `supabase/schema.sql`).

### 3.1 Tablas nuevas

1. **`public.push_tokens`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
   - `fcm_token text NOT NULL UNIQUE CHECK (char_length(fcm_token) BETWEEN 20 AND 512)`
   - `platform text NOT NULL DEFAULT 'android' CHECK (platform IN ('android'))`
   - `app_version_code integer NOT NULL DEFAULT 1 CHECK (app_version_code >= 1)`
   - `is_active boolean NOT NULL DEFAULT true`
   - `last_seen_at timestamptz NOT NULL DEFAULT now()`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()`
   - **Índices:** `idx_push_tokens_user_active (user_id) WHERE is_active = true`.

2. **`public.notification_preferences`**
   - `user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE`
   - `sos_enabled boolean NOT NULL DEFAULT true`
   - `controles_enabled boolean NOT NULL DEFAULT true`
   - `announcements_enabled boolean NOT NULL DEFAULT true`
   - `shifts_enabled boolean NOT NULL DEFAULT true`
   - `feria_enabled boolean NOT NULL DEFAULT true`
   - `quiet_hours_enabled boolean NOT NULL DEFAULT true`
   - `active_from_hour smallint NOT NULL DEFAULT 8 CHECK (active_from_hour BETWEEN 0 AND 23)`
   - `active_to_hour smallint NOT NULL DEFAULT 1 CHECK (active_to_hour BETWEEN 0 AND 23)`
   - `sos_ignore_quiet_hours boolean NOT NULL DEFAULT false`
   - `updated_at timestamptz NOT NULL DEFAULT now()`

3. **`public.push_dispatch_log`** *(idempotencia ante reintentos de webhooks)*
   - `dedupe_key text PRIMARY KEY` (formato `${event_type}:${record_id}`)
   - `event_type text NOT NULL`
   - `sent_count integer NOT NULL DEFAULT 0`
   - `failed_count integer NOT NULL DEFAULT 0`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - Incluir purga de filas `> 14 días` en `public.cleanup_expired_records()`.

### 3.2 Políticas RLS y RPCs `SECURITY DEFINER`
- **`push_tokens`:** RLS habilitada. El cliente solo puede `SELECT` y `DELETE` sobre `auth.uid() = user_id`.
  - **Registro/reasignación segura (evita colisión `UNIQUE(fcm_token)` si el usuario B inicia sesión en el celular del usuario A):**
    - `public.register_push_token(p_token text, p_version_code integer DEFAULT 1) RETURNS void` (`SECURITY DEFINER`): valida `auth.uid() IS NOT NULL AND NOT current_user_is_banned()`, hace `INSERT ... ON CONFLICT (fcm_token) DO UPDATE SET user_id = auth.uid(), app_version_code = EXCLUDED.app_version_code, is_active = true, last_seen_at = now(), updated_at = now()`.
  - **Baja al cerrar sesión:**
    - `public.unregister_push_token(p_token text) RETURNS void` (`SECURITY DEFINER`): elimina la fila donde `fcm_token = p_token AND user_id = auth.uid()`.
- **`notification_preferences`:** RLS habilitada. `SELECT / INSERT / UPDATE` únicamente si `auth.uid() = user_id AND NOT current_user_is_banned()`.
- **`push_dispatch_log`:** RLS habilitada sin políticas para `anon`/`authenticated` (acceso exclusivo de `service_role`).

### 3.3 Eventos y Database Webhooks
Cuatro Database Webhooks en Supabase (tipo `INSERT`) hacia la Edge Function `send-push` con cabecera obligatoria `x-push-webhook-secret`.

> **Nota sobre `public.alerts.extra`:** En `supabase/schema.sql`, `extra` es de tipo `text` (JSON serializado nullable), **no `jsonb`**. Por eso el filtrado fino sobre `subType` se realiza en la Edge Function con un `JSON.parse` defensivo (tolerante a `null` o texto inválido, igual que `parseAlertExtra` en `src/lib/browserNotifications.js`), sin usar operadores JSON (`->>`) en SQL.

| Tabla origen | Criterio exacto evaluado en la Edge Function | `event_type` | Canal Android |
| :--- | :--- | :--- | :--- |
| `public.alerts` | `category = 'sos'` | `sos` | `comuna_sos_v1` |
| `public.alerts` | `category = 'gruas'` AND `badge NOT IN ('🚩 Reporte Feria', '📢 Aviso Admin')` AND `(parsedExtra.subType == null \|\| parsedExtra.subType === 'control')` | `control` | `comuna_info_v1` |
| `public.alerts` | `badge = '📢 Aviso Admin'` OR `parsedExtra.subType === 'admin_announcement'` *(cubre fallback legacy de `NoticiasPage.jsx`)* | `admin_announcement` | `comuna_info_v1` |
| `public.announcements` | Todos los `INSERT` | `admin_announcement` | `comuna_info_v1` |
| `public.shifts` | Todos los `INSERT` | `shift` | `comuna_silent_v1` |
| `public.directory_items` | `section = 'feria'` | `feria` | `comuna_silent_v1` |

*(Cualquier otro registro en `alerts`, como `lluvia`, `gomeria` o `🚩 Reporte Feria`, se descarta sin enviar push).*

---

## 4. Backend de Envío: Edge Function `supabase/functions/send-push/index.ts`

### 4.1 Flujo de ejecución
1. **Autenticación del webhook:** Verifica `req.headers.get('x-push-webhook-secret') === Deno.env.get('PUSH_WEBHOOK_SECRET')` (comparación constante; `401` si falla).
2. **Clasificación e idempotencia:** Parsea `record.extra` de forma defensiva (`JSON.parse` con `try/catch`) si proviene de `alerts` y determina `event_type` según la tabla 3.3. Si no aplica, responde `200 { ignored: true }`. Inserta `dedupe_key = "${event_type}:${record.id}"` en `push_dispatch_log` (`ON CONFLICT DO NOTHING`); si ya existía, responde `200 { duplicate: true }`.
3. **Consulta de destinatarios (`service_role`):**
   - `JOIN public.push_tokens pt ON pt.user_id = p.id`
   - `LEFT JOIN public.notification_preferences np ON np.user_id = p.id` (usando valores por defecto si no existe fila).
   - Filtros obligatorios en tiempo de envío:
     - `pt.is_active = true`
     - `p.is_banned = false`
     - `p.id IS DISTINCT FROM record.user_id` *(nunca auto-notificar; seguro incluso cuando `directory_items.user_id` es `NULL`)*
     - Rol permitido: `('ciudadano', 'cadete_verificado', 'cadete_emprendedor', 'admin')` para `control`; `('cadete_verificado', 'cadete_emprendedor', 'admin')` para el resto.
     - Toggle de categoría habilitado (`sos_enabled`, `controles_enabled`, etc.).
4. **Evaluación de franja horaria (hora fija Argentina `UTC-3`):**
   - Se calcula `currentHourAR = (utcHour - 3 + 24) % 24`.
   - Función pura `isWithinActiveWindow(hour, fromHour, toHour)`:
     - Si `fromHour === toHour` → `true` (24 hs).
     - Si `fromHour < toHour` → `hour >= fromHour && hour < toHour`.
     - Si `fromHour > toHour` *(cruce de medianoche, ej. `08` a `01`)* → `hour >= fromHour || hour < toHour`.
   - Un usuario recibe el push si `!quiet_hours_enabled` OR `isWithinActiveWindow(...)` OR (`event_type === 'sos' && sos_ignore_quiet_hours`).
5. **Envío por FCM HTTP v1 API:**
   - Genera OAuth2 Access Token firmando JWT RS256 con `FIREBASE_SERVICE_ACCOUNT_JSON` (scope `https://www.googleapis.com/auth/firebase.messaging`).
   - Envía en lotes concurrentes acotados (**25 requests paralelos**) a `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send` (no se usan *FCM Topics* para garantizar revocación instantánea ante bans, exclusión del autor y horarios individuales).
   - **Limpieza automática de tokens muertos:** si FCM devuelve error `UNREGISTERED` o `INVALID_ARGUMENT`, desactiva/elimina ese `fcm_token` de `public.push_tokens`.
   - Actualiza `sent_count` y `failed_count` en `push_dispatch_log`.

### 4.2 Contratos de Payload FCM por Canal

1. **Canal 1 — Urgente (`comuna_sos_v1`):**
   - `android.priority`: `"HIGH"`
   - `android.ttl`: `"1800s"`
   - `android.notification`: `{ channel_id: "comuna_sos_v1", sound: "sos_alert", icon: "ic_stat_comuna", color: "#EA0029" }`
   - `notification`: `{ title: "🚨 SOS en ${zone}", body: "${motivo corto} — Tocá para ver en el mapa" }`
   - `data`: `{ category: "sos", url: "/?layer=sos&lat=${record.lat}&lng=${record.lng}", eventId: "${record.id}" }` *(coincide con los query params reales de `src/pages/MapaPage.jsx` y `src/lib/browserNotifications.js`)*
2. **Canal 2 — Informativo (`comuna_info_v1`):**
   - `android.priority`: `"HIGH"` (controles y avisos urgentes)
   - `android.ttl`: `"3600s"`
   - `android.notification`: `{ channel_id: "comuna_info_v1", icon: "ic_stat_comuna", color: "#EA0029" }`
   - `notification`: título/cuerpo acotado (`🚔 Control en ${zone}` o `📢 Aviso oficial`).
   - `data`: `{ category: "control" | "admin_announcement", url: "/?layer=controles&lat=${record.lat}&lng=${record.lng}" | "/novedades", eventId: "${record.id}" }`
3. **Canal 3 — Mudo / Silencioso (`comuna_silent_v1`):**
   - `android.priority`: `"NORMAL"` *(evita degradación de cuota `HIGH` en Doze por Google)*
   - `android.ttl`: `"7200s"`
   - `android.notification`: `{ channel_id: "comuna_silent_v1", tag: "comuna_shifts" | "comuna_feria", icon: "ic_stat_comuna", color: "#EA0029" }`
   - *(Semántica de `tag`: reemplaza la notificación muda anterior de la misma categoría para no apilar carteles en la barra de estado).*
   - `data`: `{ category: "shift" | "feria", url: "/turnos" | "/directorio", eventId: "${record.id}" }`

---

## 5. Configuración Nativa Android / Capacitor

### 5.1 Identidad y dependencias
- **`applicationId` (inmutable):** `ar.comunarider.app`
- **`appName`:** `Comuna Rider`
- **SDKs:** `minSdkVersion = 24` (Android 7.0+), `targetSdkVersion = 35` (Android 15), `versionCode` entero incremental (`1, 2, 3...`), `versionName` semántico (`1.0.0`).
- **Paquetes a instalar:** `@capacitor/core`, `@capacitor/cli` (dev), `@capacitor/android`, `@capacitor/push-notifications`, `@capacitor/app`, `@capacitor/browser`.

### 5.2 `capacitor.config.ts` y seguridad de `server.url`
```ts
server: {
  url: 'https://comunarider.vercel.app',
  cleartext: false,
  errorPath: 'offline.html',
  allowNavigation: ['comunarider.vercel.app'],
}
```
- **`offline.html`** empaquetado localmente en `android/app/src/main/assets/public/offline.html` con estética Comuna Rider y botón **"Reintentar conexión"** (evita la pantalla blanca `net::ERR_INTERNET_DISCONNECTED` si no hay 4G en la calle).
- **Seguridad del puente nativo (`window.Capacitor`):**
  - `allowNavigation` restringido exclusivamente a `comunarider.vercel.app`; enlaces externos (WhatsApp `wa.me`, noticias, Google Maps) se abren fuera de la WebView con `@capacitor/browser` o `target="_blank"`.
  - Agregar `Content-Security-Policy` en [`vercel.json`](../vercel.json) cubriendo todos los orígenes reales usados por la app sin romper producción:
    - `default-src 'self'`
    - `script-src 'self' https://challenges.cloudflare.com`
    - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`
    - `font-src 'self' https://fonts.gstatic.com data:`
    - `img-src 'self' data: blob: https:` *(cubre tiles Esri `server.arcgisonline.com`, avatar por defecto `images.unsplash.com`, Storage de Supabase, portadas OpenGraph y favicons de medios en `NoticiasPage.jsx`)*
    - `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.open-meteo.com https://nominatim.openstreetmap.org https://challenges.cloudflare.com`
    - `frame-src https://challenges.cloudflare.com`

### 5.3 Permisos, Assets y Canales Android
- **`AndroidManifest.xml`:**
  - Permisos: `INTERNET`, `POST_NOTIFICATIONS`, `VIBRATE`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`.
  - `intent-filter` con esquema `comunarider` y host `auth-callback` (`comunarider://auth-callback`).
  - Meta-data de ícono y color por defecto de FCM (`@drawable/ic_stat_comuna`, `#EA0029`).
- **Assets nativos obligatorios en `android/app/src/main/res/`:**
  - `raw/sos_alert.wav`: audio corto de alerta (1.5–2 s, sin copyright, minúsculas sin espacios).
  - `drawable/ic_stat_comuna.xml`: ícono vectorial monocromático blanco para barra de estado.
  - Íconos adaptativos generados desde `public/icon-512.png`.
- **Creación de canales al arrancar (`src/lib/nativePush.js`):**
  - Se invoca `PushNotifications.createChannel()` para `comuna_sos_v1` (`importance: 5`, `sound: 'sos_alert'`, `vibration: true`), `comuna_info_v1` (`importance: 4`, `vibration: true`) y `comuna_silent_v1` (`importance: 2`, `vibration: false`) **antes** de `PushNotifications.register()`.
  - Los IDs incluyen sufijo `_v1` porque en Android 8+ los canales son inmutables tras crearse; cualquier cambio futuro de sonido/importancia crea `_v2` y elimina `_v1`.

---

## 6. Cambios Específicos en el Código Web Existente

| Archivo | Cambio concreto |
| :--- | :--- |
| `src/lib/nativePlatform.js` *(nuevo)* | Helpers `isNativeAndroid()` y `isPluginAvailable(name)` protegidos para convivir con Web/iOS y APKs antiguos. |
| `src/lib/nativePush.js` *(nuevo)* | Creación de canales, solicitud contextual de permiso `POST_NOTIFICATIONS` (nunca en el primer milisegundo), registro vía RPC `register_push_token`, baja vía `unregister_push_token`, listeners `pushNotificationReceived` (toast discreto en foreground) y `pushNotificationActionPerformed` (deep-link en frío). |
| `src/main.jsx` | Si `isNativeAndroid()`, **no registrar `/sw.js`** (y desregistrar si existiera) para evitar conflictos de caché con Vercel. |
| `src/lib/supabase.js` | Configurar `auth: { persistSession: true, autoRefreshToken: true, flowType: 'pkce' }`. |
| `src/App.jsx` | 1) Omitir `WelcomeGate` si `isNativeAndroid()` o `pathname === '/app'`. 2) Agregar ruta pública `/app` (`DescargaAppPage.jsx`). 3) Registrar listener `App.addListener('appUrlOpen')` para OAuth PKCE y cola `pendingPushUrl` hasta que `AuthContext` termine `loading`. |
| `src/context/AuthContext.jsx` | En `signInWithGoogle()`: en Android nativo usar `skipBrowserRedirect: true` + `redirectTo: 'comunarider://auth-callback'` + `Browser.open({ url })`, completando sesión con `exchangeCodeForSession(code)` y `Browser.close()`. En `signOut()`: llamar `unregisterPushToken()` antes de cerrar sesión. Registrar `comunarider://auth-callback` en Supabase Auth Redirect URLs. |
| `src/components/Layout.jsx` y `src/lib/browserNotifications.js` | Si `isNativeAndroid()`, desactivar `notifyForAlertRow()` para evitar doble notificación con FCM (manteniendo el modal SOS en vivo en foreground). Agregar chequeo de versión nativa (`public/app-version.json`) al montar. |
| `src/components/Header.jsx` | Ampliar el modal de la campanita con las 5 categorías + selector de horario (`08:00–01:00`, `08:00–02:00`, `24 hs`) + switch `"Recibir SOS también de madrugada"` persistido en `notification_preferences`. Agregar botón **"Instalar App"** (captura `beforeinstallprompt` en Chromium, guía manual en iOS Safari; oculto en `standalone` y en APK). |
| `src/pages/DescargaAppPage.jsx` *(nuevo)* | Landing `/app` pública (sin `WelcomeGate`) con descarga directa del `.apk`, 3 pasos visuales para orígenes desconocidos / Play Protect y acceso alternativo a instalar PWA. |
| `public/app-version.json` *(nuevo)* + `vercel.json` | Contrato de versión nativa con `Cache-Control: no-cache`, **excluir `app-version\\.json` del negative lookahead del `rewrite` SPA** (`"/((?!api/\|assets/\|sw\\.js\|manifest\\.json\|app-version\\.json\|.*\\.(?:png\|svg\|ico\|webp)$).*)"`) para que Vercel no devuelva `index.html`, y agregar CSP defensiva completa (Sección 5.2). |

### Contrato de `public/app-version.json`
```json
{
  "latestVersionCode": 1,
  "latestVersionName": "1.0.0",
  "minSupportedVersionCode": 1,
  "downloadUrl": "https://github.com/FredyDsd/comuna_rider/releases/latest/download/comuna-rider.apk",
  "changelog": "Primera versión con notificaciones push FCM."
}
```
- Si `currentVersionCode < minSupportedVersionCode` → modal bloqueante **"Actualización obligatoria"** con botón directo a `downloadUrl`.
- Si `currentVersionCode < latestVersionCode` → banner descartable **"Hay una nueva versión disponible"**.

---

## 7. CI/CD, Firma (`keystore`) y Secretos

- **Workflow:** `.github/workflows/android-release.yml` (disparador: tag `android-v*` o `workflow_dispatch`).
- **Pasos:** Checkout → Node 22 + JDK 21 → `npm ci` → decodificar `GOOGLE_SERVICES_JSON_BASE64` y `ANDROID_KEYSTORE_BASE64` → `npx cap sync android` → `./gradlew assembleRelease` → `apksigner verify` → publicar GitHub Release con asset fijo `comuna-rider.apk`.
- **Custodia del `keystore`:** Almacenar el `.jks` en GitHub Secrets **y** mantener respaldo cifrado offline (Google Drive/gestor de contraseñas), ya que los Secrets de GitHub no pueden descargarse y perder la clave impide actualizar el APK encima de instalaciones previas.
- **Secretos a provisionar:**
  - **GitHub Actions:** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `GOOGLE_SERVICES_JSON_BASE64`.
  - **Supabase Edge Functions:** `FIREBASE_SERVICE_ACCOUNT_JSON`, `PUSH_WEBHOOK_SECRET`.

---

## 8. Plan de Pruebas y Criterios de Aceptación

### 8.1 Pruebas automatizadas (`npm test` + `npm run build`)
Agregar pruebas unitarias en `tests/push.test.mjs` y actualizar `"test"` en `package.json` a `"node --test tests/*.test.mjs"` cubriendo:
1. `isWithinActiveWindow(hour, from, to)`: franja normal (`08–22`), cruce de medianoche (`08–01` evaluado a las `00`, `01`, `07`, `08`, `23`), modo `24 hs` (`from === to`) y override `sos_ignore_quiet_hours`.
2. Clasificación de payloads de webhooks (`alerts` SOS vs control vs lluvia vs reporte feria vs fallback aviso admin; `announcements`; `shifts`; `directory_items` feria vs servicios).
3. Comparación de `app-version.json` (actualizado, opcional, obligatorio).

### 8.2 Pruebas E2E en dispositivos reales (pre-lanzamiento a la comunidad)
Probar en al menos **1 Android 13/14+** (Samsung/Motorola/Xiaomi), **1 Android < 13** y **1 iOS Safari**:
1. **Entrega de los 3 canales** en foreground, background y app cerrada (*killed*): verificar sonido propio + heads-up en SOS, sonido normal en Controles/Avisos, y silencio + reemplazo por `tag` en Turnos/Feria.
2. **Franja horaria:** simular alerta entre `01:00` y `08:00` AR y comprobar silencio por defecto + recepción al activar `"Recibir SOS también de madrugada"`.
3. **Seguridad y permisos:** Nivel 1 recibe Controles pero NO SOS/Avisos/Turnos/Feria; usuario `is_banned` recibe 0; autor no se auto-notifica; `signOut()` desvincula token y login de cuenta B en el mismo teléfono no hereda alertas de A; rate limit SQL frena ráfagas antes del webhook.
4. **OAuth y Deep Links:** Login con Google vía Chrome Custom Tabs → retorno por `comunarider://auth-callback` sin freno de `WelcomeGate`; toque en notificación SOS con app cerrada abre el mapa centrado en la alerta.
5. **Resiliencia y actualización:** Abrir APK en modo avión muestra `offline.html` con botón "Reintentar"; instalar APK `v2` sobre `v1` (mismo `keystore`) conserva sesión; verificar aviso opcional y bloqueo obligatorio de `app-version.json`.
6. **Web/PWA:** Botón "Instalar App" visible en Chrome Android y guía manual en iOS Safari; ocultos dentro del APK; página `/app` accesible sin `WelcomeGate`.
