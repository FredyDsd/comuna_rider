# CMDB — Catálogo Operativo y Configuración (Comuna Rider)

> **Línea base:** 2026-12-19 (commit base `85dcd7a`, APK `v1.1.0` / `versionCode 2`).
>
> **Alcance documental:** Este archivo registra el inventario operativo vivo (**CIs** críticos, integraciones, cuotas, nombres de secretos y rollback). No duplica la estructura de carpetas de [CONTEXTO.md](./CONTEXTO.md), las reglas de negocio/UX de [DESICIONES.md](./DESICIONES.md), los controles de hardening de [SEGURIDAD.md](./SEGURIDAD.md) ni los incidentes de [KB.md](./KB.md).

---

## 1. Vista de Negocio

- **Servicio:** **Comuna Rider** — plataforma comunitaria mobile-first (Web/PWA + APK Android) para cadetes/repartidores y vecinos de Jujuy (San Salvador de Jujuy, Alto Comedero, Chijra, Cuyaya, Los Perales, La Viña y Palpalá).
- **Función Vital (no puede caerse en horas pico de reparto: mediodía, noches de fin de semana y días de lluvia):**
  1. **Mapa de alertas viales en tiempo real (`/`):** visualización y reporte de controles policiales (`gruas`) y calles cortadas/badenes/lluvia (`lluvia`).
  2. **Emisión y recepción de SOS en vivo:** botón global, modal en tiempo real (`Layout.jsx`), bloque en `/novedades` y push urgente FCM en Android.
  3. **Tablón de Turnos (`/turnos`):** coordinación de permutas y cesión de horarios entre cadetes verificados.

### Servicios Activos por Audiencia / Rol (`profiles.role`)

| Servicio / Ruta | Anónimo | N1 `ciudadano` | N2 `cadete_verificado` | N3 `cadete_emprendedor` | N4 `admin` / Super Admin |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Mapa público (`Controles`, `Calles`, `Gomerías`) | Solo lectura | Lectura; escribe solo `Controles` | Completo | Completo | Completo + moderación |
| Mapa delivery (`Negocios`, `Clientes`, `SOS`) | — | — | Completo | Completo | Completo + moderación |
| Turnos (`/turnos`) | — | — | Lectura; publica con foto aprobada | Lectura; publica con foto aprobada | Completo + moderación |
| Novedades (`/novedades`, SOS + avisos + noticias) | — | — | Lectura | Lectura | Lectura + avisos oficiales |
| Feria «Mulitas emprendedoras» (`/directorio`) | — | — | Lectura/reporte | Lectura/reporte; publica con foto aprobada | Completo + moderación |
| Mi Perfil (`/perfil`) | Login/Registro | Completo | Completo | Completo | Completo |
| Moderador Pro (`/moderador` + Carga Rápida IA) | — | — | — | — | Completo (Super Admin gestiona admins y limpieza) |
| Descarga App (`/app`, sin `WelcomeGate`) | Público | Público | Público | Público | Público |

---

## 2. Vista Técnica — Elementos de Configuración (CIs)

### 2.1 Frontend Web / PWA
- **Stack (versiones resueltas en `package-lock.json`; `package.json` usa rangos `^`):** React `19.3.1`, React DOM `19.3.1`, Vite `8.3.5`, `@vitejs/plugin-react 6.1.2`, Tailwind CSS `3.4.19`, PostCSS `8.5.32`, Autoprefixer `10.6.2`, `react-router-dom 7.18.5`, Leaflet `1.9.4`, `@supabase/supabase-js 2.118.0`.
- **Hosting y dominio:** Vercel (`https://comunarider.vercel.app`).
- **Configuración de seguridad y caché (`vercel.json`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (`geolocation=(self)`), CSP explícita, `no-cache, no-store` en `/sw.js` y `/app-version.json`, `no-cache` en `/index.html`, rewrite SPA excluyendo `/api/`, `/assets/` y archivos estáticos.
- **PWA:** `public/manifest.json`, `public/sw.js` (desactivado dentro del APK nativo), íconos PNG `180x180`, `192x192`, `512x512` e `icon.svg`.

### 2.2 App Android Nativa (Capacitor 7)
- **Identificador:** `ar.comunarider.app` (`capacitor.config.json`, `android/app/build.gradle`).
- **Dependencias nativas:** `@capacitor/core 7.6.11`, `@capacitor/android 7.6.11`, `@capacitor/cli 7.6.11`, `@capacitor/app 7.1.2`, `@capacitor/browser 7.0.5`, `@capacitor/push-notifications 7.0.7`.
- **SDKs (`android/variables.gradle`):** `minSdkVersion 24`, `compileSdkVersion 35`, `targetSdkVersion 35`.
- **Versión vigente (`public/app-version.json`):** `latestVersionName: "1.1.0"`, `latestVersionCode: 2`, `minSupportedVersionCode: 1`. Descarga fija: `https://github.com/FredyDsd/comuna_rider/releases/latest/download/comuna-rider.apk`.
- **Modo de ejecución:** WebView remoto hacia `https://comunarider.vercel.app` (`cleartext: false`) con pantalla local de respaldo `offline.html` (copiada desde `public/offline.html` en `cap sync`) y OAuth PKCE vía Chrome Custom Tabs (`comunarider://auth-callback`).
- **Canales Push Android (`src/lib/nativePush.js` + `android/app/src/main/res/raw/`):**
  - **APK `v1.1.0+` (`versionCode >= 2`):**
    - `comuna_sos_v2` (importancia 5, sonido `soscomuna.m4a`) — SOS N2+.
    - `comuna_control_v2` (importancia 4, sonido `notificationpolice.mp3`) — Controles policiales N1+.
    - `comuna_info_v1` (importancia 4, sonido del sistema) — Avisos oficiales N2+.
    - `comuna_silent_v1` (importancia 2, mudo, con `tag` reemplazable `comuna_shifts` / `comuna_feria`) — Turnos y Feria N2+.
  - **Compatibilidad APK `v1.0.0` (`versionCode < 2`):** `comuna_sos_v1` (`sos_alert.wav`), `comuna_info_v1` (Controles y Avisos), `comuna_silent_v1`. Al actualizar a `v2+`, `nativePush.js` elimina `comuna_sos_v1`.

### 2.3 Backend, Base de Datos, Auth, Storage y Edge Function (Supabase)
- **Proyecto:** Supabase project ref `rxxuekukdkqbdjhvrjla` (`https://rxxuekukdkqbdjhvrjla.supabase.co`).
- **Auth:** Supabase Auth (`flowType: 'pkce'`, Email/Password + Google OAuth).
- **Tablas principales (`supabase/schema.sql`, 14 tablas):**
  - `profiles`, `alerts`, `shifts`, `directory_items`, `announcements`, `client_error_logs`
  - `map_places`, `map_place_notes`, `map_place_reports`
  - `control_presets`, `control_import_logs`
  - `push_tokens`, `notification_preferences`, `push_dispatch_log`
- **Funciones / RPCs clave (`supabase/schema.sql`):**
  - Helpers RLS: `current_user_role`, `current_user_is_banned`, `current_user_is_admin`, `current_user_is_super_admin`, `current_user_is_cadete`, `map_place_has_third_party_notes`.
  - RPCs de aplicación: `get_shift_contacts`, `publish_control_batch`, `register_push_token`, `unregister_push_token`, `cleanup_expired_records`.
  - Funciones utilitarias y de soporte interno: `try_parse_jsonb`, `recalculate_map_place_stats`.
  - Funciones trigger de seguridad, rate limit y sincronización (`14` triggers en `schema.sql`): `handle_new_user`, `enforce_profile_security`, `enforce_alert_update_security`, `enforce_alert_insert_rate_limit`, `enforce_shift_insert_rate_limit`, `enforce_directory_insert_rate_limit`, `enforce_map_place_insert_security`, `enforce_map_place_update_security`, `enforce_map_place_note_insert_security`, `sync_map_place_on_note_insert`, `sync_map_place_on_note_delete`, `enforce_map_place_report_insert_security`, `touch_control_presets_updated_at`, `touch_notification_preferences_updated_at`.
- **Storage:** bucket público `map-place-photos` (límite `524288` bytes / 512 KB, solo `image/jpeg` e `image/webp`, escritura restringida a cadetes no baneados en carpeta `{auth.uid()}/`; `admin` puede actualizar/borrar en cualquier carpeta).
- **Edge Function (`supabase/functions/send-push/`):** runtime Deno/TypeScript (`index.ts` + `logic.js`), desplegada con `--no-verify-jwt`; valida `x-push-webhook-secret` en tiempo constante (`timingSafeStringEqual`), asegura idempotencia en `push_dispatch_log`, respeta franja horaria fija Argentina (`UTC-3`), envía en lotes de concurrencia `25` a FCM HTTP v1 y depura tokens muertos.

### 2.4 Funciones Serverless Vercel (`api/`)
- `api/noticias.js` — Curaduría de hasta 7 noticias desde Google News RSS AR + decodificación de enlace y extracción acotada de OpenGraph (48 KB), caché CDN y caché en memoria.
- `api/interpretar-controles.js` — Intérprete de mensajes de WhatsApp (autenticación Admin por JWT, `maxDuration: 25` en `vercel.json`), redacción PII previa, Gemini Flash con timeout `6500 ms` + fallback determinista y geocodificación Nominatim acotada (caché en memoria con desalojo FIFO en `200` entradas para resultados válidos; cacheo de `null` sin tope).
- `api/verify-turnstile.js` — Verificación server-side de Cloudflare Turnstile (`siteverify`) para `WelcomeGate`.

### 2.5 Pipelines CI/CD (GitHub Actions)
- **`.github/workflows/android-release.yml`:** disparado por tags `android-v*` o `workflow_dispatch`. Ejecuta `npm ci`, `npm test`, `npm run build`, decodifica `google-services.json` y keystore, corre `npx cap sync android`, compila con Gradle (`./gradlew assembleRelease`), verifica firma con `apksigner verify`, sube artifact (30 días), publica/actualiza `comuna-rider.apk` en GitHub Releases y borra archivos sensibles decodificados (`if: always()`).
- **`.github/workflows/deploy-supabase-functions.yml`:** **auto-despliegue a producción en cada `push` a `master`** que modifique `supabase/functions/send-push/**` o el propio workflow (también `workflow_dispatch`). Ejecuta `npm ci`, `node --test tests/push.test.mjs` y despliega con `supabase/setup-cli@v1` (`version: latest`) usando los flags `--remote`, `--no-verify-jwt`, `--use-api` y `--yes`.

---

## 3. Integraciones Externas, Cuotas y Riesgos en Hora Pico

| Proveedor / Servicio | Uso en Comuna Rider | Degradación / Fallback | Riesgo en hora pico / Cuota |
| :--- | :--- | :--- | :--- |
| **Supabase (PG + Auth + Realtime + Storage + Edge Functions)** | Backend único, datos en vivo, Storage `map-place-photos`, webhook → `send-push` | Sin backend no hay escrituras ni sesiones; APK muestra `offline.html` si no carga la Web | **Alto.** Plan gratuito (cuota BD 500 MB, conexiones/realtime concurrentes). Mitigar con `cleanup_expired_records()` y rate limits SQL. |
| **Vercel (Hosting + Serverless)** | Entrega SPA y endpoints `/api/*` | Instant rollback de despliegue previo | **Medio.** Cuota de invocaciones/duración serverless; `interpretar-controles` acotado a `maxDuration: 25`. |
| **Firebase Cloud Messaging (FCM HTTP v1)** | Solo transporte push Android desde `send-push` | App web/modal SOS en vivo siguen operando vía Realtime | **Medio.** Lotes de 25 requests concurrentes desde `send-push`; `TTL` 1800s (SOS), 3600s (controles/avisos), 7200s (turnos/feria). |
| **Google Gemini (`gemini-2.5-flash`)** | Intérprete bajo demanda en Carga Rápida (`/moderador`) | Fallback determinista por presets (`preset_fallback`) si falta key o timeout > `6500 ms` | **Bajo** (solo uso Admin). Cuota por RPM/RPD de API key. |
| **OpenStreetMap Nominatim** | Geocodificación inversa en `MapaPage.jsx` y búsqueda acotada en `interpretar-controles.js` | Caché en memoria (`200` entradas) en servidor; coordenadas manuales en mapa | **Medio.** Servicio público con límite estricto de tasa (~1 req/s); posible bloqueo temporal bajo ráfagas. |
| **Cloudflare Turnstile** | Protección anti-bots en `WelcomeGate` (`/api/verify-turnstile.js`) | En dev usa claves de prueba oficiales; en prod las vars son obligatorias | **Bajo.** Servicio global; verificar que no falte configuración en prod. |
| **Open-Meteo (`api.open-meteo.com`)** | Pronóstico de clima en `MapaPage.jsx` | Degradación cosmética (el mapa y alertas siguen operando) | **Bajo.** API pública; ráfagas en días de lluvia pueden dar throttling. |
| **Esri.WorldTopoMap** | Tiles base del mapa Leaflet (`JujuyMap.jsx`) | Caché del navegador; alertas siguen en memoria/BD | **Medio.** Sin API key, acotado al área operativa de Gran Jujuy (+10 km margen). |
| **Google News RSS AR (`news.google.com`)** | Noticias en `/novedades` (`api/noticias.js`) | Caché CDN (`s-maxage=1800`) + caché memoria; SOS y avisos siguen visibles | **Bajo.** Cambios en formato RSS o `batchexecute` afectan solo el bloque de noticias. |
| **GitHub Releases** | Distribución de `comuna-rider.apk` | Descarga alternativa desde artifact temporal (30 días) o instalación PWA | **Bajo.** Enlace fijo `/releases/latest/download/comuna-rider.apk`. |

---

## 4. Catálogo de Variables y Secretos *(solo nombres, nunca valores)*

### Vercel / Cliente (públicas por diseño en bundle web)
- `VITE_SUPABASE_URL` *(tiene fallback público hardcoded en `src/lib/supabase.js`)*
- `VITE_SUPABASE_ANON_KEY` *(o `VITE_SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY`; fallback `sb_publishable_*`)*
- `VITE_SUPER_ADMIN_EMAIL` *(opcional; el email fundador ya está incluido)*
- `VITE_TURNSTILE_SITE_KEY` *(obligatoria en producción)*

### Vercel / Servidor (`api/*` — **sensibles**)
- `SUPABASE_URL` *(o fallback `VITE_SUPABASE_URL`)*
- `SUPABASE_ANON_KEY` *(o fallback `VITE_SUPABASE_*`)*
- `TURNSTILE_SECRET_KEY` *(obligatoria en producción)*
- `GEMINI_API_KEY` *(**solo servidor**, nunca prefijo `VITE_`)*
- `GEMINI_MODEL` *(opcional, default `gemini-2.5-flash`)*

### Supabase Edge Functions (`send-push` — **sensibles**)
- `PUSH_WEBHOOK_SECRET`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `FIREBASE_SERVICE_ACCOUNT_JSON`

### GitHub Actions — `.github/workflows/` (**sensibles**)
- `SUPABASE_ACCESS_TOKEN` *(workflow `deploy-supabase-functions.yml`; `SUPABASE_PROJECT_REF` es identificador público del proyecto)*
- `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` *(firma APK)*
- `GOOGLE_SERVICES_JSON_BASE64` *(configuración Firebase Android)*

---

## 5. Resiliencia, Backups y Estrategia de Rollback

- **Web / API (`comunarider.vercel.app`):** Instant Rollback desde Vercel Dashboard a un deployment anterior o `git revert` + push a `master`.
- **Edge Function `send-push`:** Revertir commit en `master` (dispara auto-deploy automático) o ejecutar `workflow_dispatch` sobre un estado sano.
- **APK Android (`ar.comunarider.app`):** Actualizar `public/app-version.json` para frenar avisos/ajustar `minSupportedVersionCode` y republicar un release estable en GitHub Releases. *Importante:* Android no permite downgrade silencioso de `versionCode`; si una versión falla, la corrección definitiva requiere un nuevo APK con `versionCode` superior.
- **Base de datos Supabase:**
  - Respaldos automáticos/manuales según plan de Supabase (sin PITR en plan gratuito).
  - Mantenimiento de espacio (cuota 500 MB): ejecutar `select public.cleanup_expired_records();` con cuenta Super Admin o SQL Editor (purga alertas, turnos, avisos, logs de errores y `control_import_logs`/`push_dispatch_log` vencidos).
  - **Advertencia de rollback SQL:** [`supabase/rollback_hardening.sql`](../supabase/rollback_hardening.sql) **solo revierte políticas/triggers de Fase 8** (`profiles`, `alerts`, `shifts`, `directory_items`). No cubre `map_places`, `map_place_notes`, `map_place_reports`, `control_presets`, `control_import_logs`, `push_tokens`, `notification_preferences` ni `push_dispatch_log`. **Cada migración SQL nueva debe incluir su propio script/pasos de rollback.**
- **Monitoreo de errores cliente:** `ErrorBoundary` + `src/lib/errorUtils.js` registran eventos acotados en `public.client_error_logs` (máx. 8 por sesión).
