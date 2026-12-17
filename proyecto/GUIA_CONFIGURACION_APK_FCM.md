# Guía Paso a Paso: Activación de APK Android, Firebase FCM y Webhooks

> Todo el código, esquema SQL, Edge Function y workflow CI ya quedaron implementados en el repositorio. Seguí esta guía una única vez para conectar tus cuentas externas (**Supabase**, **Firebase** y **GitHub Secrets**) y publicar el primer APK.

---

## 1. Base de Datos y Anti-Spam en Supabase

1. Entrá a **Supabase Dashboard → SQL Editor → New query**.
2. Copiá y ejecutá el contenido completo de [`supabase/migration_push_notifications.sql`](../supabase/migration_push_notifications.sql).
3. Verificá que se hayan creado:
   - Tablas: `push_tokens`, `notification_preferences`, `push_dispatch_log`.
   - RPCs: `register_push_token`, `unregister_push_token`.
   - Triggers anti-spam `BEFORE INSERT` en `alerts`, `shifts` y `directory_items`.

---

## 2. Proyecto Firebase y Credenciales FCM

1. Entrá a [Firebase Console](https://console.firebase.google.com/) y creá un proyecto (ej. `comuna-rider-jujuy`) **sin Google Analytics** si querés mantenerlo liviano.
2. Agregá una app **Android**:
   - **Package name (inmutable):** `ar.comunarider.app`
   - **Apodo:** `Comuna Rider Android`
   - Descargá el archivo **`google-services.json`**.
3. Generá la **Cuenta de Servicio** para que Supabase pueda enviar push por FCM HTTP v1:
   - En Firebase Console → **Configuración del proyecto (⚙️) → Cuentas de servicio**.
   - Pulsá **Generar nueva clave privada** y guardá el archivo JSON descargado (`firebase-service-account.json`).

---

## 3. Generar y Resguardar el Keystore Android (`.jks`)

> ⚠️ **MUY IMPORTANTE:** Si perdés este archivo o sus contraseñas, no podrás actualizar el APK encima de instalaciones anteriores sin que los repartidores tengan que desinstalar la app. Guardalo también en un respaldo cifrado offline (ej. Google Drive o gestor de contraseñas).

En tu computadora (con JDK instalado, o desde Git Bash / Linux):

```bash
keytool -genkeypair -v \
  -keystore comuna-rider-release.jks \
  -alias comuna_rider_key \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Anotá:
- `ANDROID_KEYSTORE_PASSWORD` (contraseña del almacén)
- `ANDROID_KEY_ALIAS` (`comuna_rider_key`)
- `ANDROID_KEY_PASSWORD` (contraseña de la clave)

### Obtener el SHA-1 del keystore (para restringir la API key)

```bash
keytool -list -v -keystore comuna-rider-release.jks -alias comuna_rider_key
```

Copiá la huella **SHA-1** (`AA:BB:CC:...`) y en **Google Cloud Console → APIs y servicios → Credenciales**, editá la **Android key** generada por Firebase para restringirla únicamente a:
- Package name: `ar.comunarider.app`
- Huella digital SHA-1: la de tu `comuna-rider-release.jks`

### Convertir `keystore` y `google-services.json` a Base64

En Linux / macOS / Git Bash:

```bash
base64 -w 0 comuna-rider-release.jks > keystore.b64.txt
base64 -w 0 google-services.json > google-services.b64.txt
```

*(En macOS usá `base64 -i archivo | tr -d '\n'`)*

---

## 4. Secretos en GitHub Actions

Entrá a tu repo en GitHub → **Settings → Secrets and variables → Actions → New repository secret** y creá estos **5 secretos**:

| Nombre del secreto | Valor |
| :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | Contenido completo de `keystore.b64.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | Contraseña del archivo `.jks` |
| `ANDROID_KEY_ALIAS` | `comuna_rider_key` |
| `ANDROID_KEY_PASSWORD` | Contraseña del alias |
| `GOOGLE_SERVICES_JSON_BASE64` | Contenido completo de `google-services.b64.txt` |

*(Borrá los archivos temporales `.b64.txt` de tu escritorio después de copiarlos; nunca subas `.jks` ni `google-services.json` al repositorio).*

---

## 5. Desplegar Edge Function `send-push` y Database Webhooks en Supabase

### 5.1 Generar un secreto compartido para webhooks
Generá una cadena aleatoria larga (ej. `openssl rand -hex 32`) y guardala como `PUSH_WEBHOOK_SECRET`.

### 5.2 Cargar secretos y desplegar la función
Con [Supabase CLI](https://supabase.com/docs/guides/cli):

```bash
supabase login
supabase link --project-ref TU_PROJECT_REF

# Secretos de la Edge Function
supabase secrets set \
  PUSH_WEBHOOK_SECRET="TU_SECRETO_ALEATORIO" \
  FIREBASE_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}'

# Despliegue (usando --no-verify-jwt porque el webhook autentica por x-push-webhook-secret)
supabase functions deploy send-push --no-verify-jwt
```

### 5.3 Crear los 4 Database Webhooks en Supabase
En **Supabase Dashboard → Database → Webhooks → Create a new hook**:

1. **`push_on_alerts_insert`**
   - Table: `public.alerts` | Event: `INSERT`
   - Type: `Supabase Edge Functions` → `send-push` (POST)
   - HTTP Headers: `x-push-webhook-secret: TU_SECRETO_ALEATORIO`
2. **`push_on_announcements_insert`**
   - Table: `public.announcements` | Event: `INSERT`
   - Edge Function: `send-push` (POST) + Header `x-push-webhook-secret`
3. **`push_on_shifts_insert`**
   - Table: `public.shifts` | Event: `INSERT`
   - Edge Function: `send-push` (POST) + Header `x-push-webhook-secret`
4. **`push_on_directory_items_insert`**
   - Table: `public.directory_items` | Event: `INSERT`
   - Edge Function: `send-push` (POST) + Header `x-push-webhook-secret`

---

## 6. Habilitar Google OAuth en el APK Android

1. Entrá a **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs**.
2. Agregá:
   ```
   comunarider://auth-callback
   ```
3. Guardá los cambios. Con eso el login con Google abre Chrome Custom Tabs y regresa directo al APK sin pasar por el WelcomeGate.

---

## 7. Publicar el Primer APK y Futuras Actualizaciones

1. Mergeá esta rama a `master` y asegurate de que Vercel haya desplegado la última versión web.
2. Dispará la compilación en GitHub de cualquiera de estas dos formas:
   - **Opción A (tag):**
     ```bash
     git tag android-v1.0.0
     git push origin android-v1.0.0
     ```
   - **Opción B (manual):** GitHub → **Actions → Build & Release Android APK → Run workflow**.
3. Al finalizar, el workflow verificará la firma con `apksigner` y publicará el release con el asset fijo `comuna-rider.apk`, disponible automáticamente en:
   `https://github.com/FredyDsd/comuna_rider/releases/latest/download/comuna-rider.apk`
4. Para futuras versiones nativas (nuevos permisos, cambio de sonido o plugins nativos), incrementá `latestVersionCode` y `latestVersionName` en [`public/app-version.json`](../public/app-version.json) (y `minSupportedVersionCode` solo si querés exigir actualización obligatoria).
