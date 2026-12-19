# Base de Conocimiento (KB) — Incidentes y Soluciones

> Bitácora operativa de incidentes complejos o recurrentes de **Comuna Rider**. Cada entrada documenta datos reales verificados en el historial del repositorio para evitar repetir fallos ya resueltos.

## Plantilla para nuevas entradas

```markdown
### KB-XXX — Título corto del problema
- **Fecha / Referencia:** YYYY-MM-DD (commit / PR / workflow)
- **Severidad / Impacto:** SEV-1 / SEV-2 / SEV-3 — componentes afectados
- **Síntoma:** Qué observaba el usuario, el desarrollador o el CI/CD.
- **Causa:** Causa raíz concreta identificada.
- **Solución:** Cambio exacto aplicado para resolverlo.
- **Prevención / Verificación:** Test, regla o chequeo que evita la regresión.
```

---

## Entradas registradas (Línea base)

### KB-001 — Cuelgue al inicializar Push Notifications en Android por `Proxy` thenable de Capacitor
- **Fecha / Referencia:** 2026-12-18 (commit `cc62d0b`, `src/lib/nativePush.js`, `src/components/Header.jsx`, `tests/push.test.mjs`)
- **Severidad / Impacto:** SEV-2 — Flujo de activación de notificaciones push FCM en APK Android.
- **Síntoma:** Las llamadas `await` al cargar el plugin `@capacitor/push-notifications` podían quedar colgadas indefinidamente al abrir el modal de notificaciones o registrar canales/permisos, además de mostrar mensajes poco claros si aún no había sesión iniciada.
- **Causa:** `registerPlugin()` de `@capacitor/core` devuelve un `Proxy`. Al retornar ese objeto directamente desde una función `async` (`getPushPlugin`), ECMAScript consulta la propiedad `.then` para resolver si es *thenable*; el `Proxy` de Capacitor interpreta `.then` como un método de plugin inexistente y deja la promesa colgada.
- **Solución:** Se reemplazó `getPushPlugin()` por `loadPushPlugin()`, que envuelve el retorno en un objeto plano (`{ plugin: mod?.PushNotifications || null }`), y se agregaron timeouts defensivos (`withTimeout`) en `ensureAndroidPushChannels`, `checkNativePushPermission`, `registerTokenOnServer` y llamadas de registro FCM, junto con mejoras UX en `Header.jsx` para usuarios sin sesión.
- **Prevención / Verificación:** Nunca devolver directamente un `Proxy` de Capacitor desde funciones `async`. Cubierto por tests unitarios en `tests/push.test.mjs` (con `__setPushPluginLoaderForTests`).

---

### KB-002 — Fallo en pipeline `android-release.yml` con `android-actions/setup-android@v3`
- **Fecha / Referencia:** 2026-12-17 (commit `3d20e99`, `.github/workflows/android-release.yml`)
- **Severidad / Impacto:** SEV-2 — Bloqueo de compilación y publicación del APK Android release en GitHub Actions.
- **Síntoma:** El workflow `Build & Release Android APK` fallaba en el paso `Setup Android SDK` al ejecutar `android-actions/setup-android@v3`.
- **Causa:** Dependencia de una acción de terceros innecesaria cuando el runner `ubuntu-latest` ya incluye el Android SDK preinstalado en `/usr/local/lib/android/sdk`.
- **Solución:** Se reemplazó `uses: android-actions/setup-android@v3` por un paso shell que detecta `ANDROID_HOME`/`ANDROID_SDK_ROOT`, exporta ambas variables a `$GITHUB_ENV`, localiza el `sdkmanager` más reciente, acepta licencias e instala explícitamente `platforms;android-35` y `build-tools;35.0.0`.
- **Prevención / Verificación:** Verificar la salida `ls -la "$SDK_DIR/build-tools"` en el log de CI y evitar acciones externas si la herramienta ya viene preinstalada en el runner.

---

### KB-003 — Fallo en despliegue automático de Edge Function `send-push` con Supabase CLI v3
- **Fecha / Referencia:** 2026-12-18 (commit `85dcd7a`, `.github/workflows/deploy-supabase-functions.yml`)
- **Severidad / Impacto:** SEV-2 — Bloqueo del auto-despliegue de `supabase/functions/send-push` desde `master`.
- **Síntoma:** El paso `Deploy send-push Edge Function` fallaba en GitHub Actions al ejecutarse con `supabase/setup-cli@v1` en `version: latest` (CLI v3).
- **Causa:** El comando original usaba `--project-ref "$SUPABASE_PROJECT_REF"` sin modo no interactivo; en Supabase CLI v3 los flags requeridos para deploy remoto en CI son `--remote="$SUPABASE_PROJECT_REF"` y `--yes`.
- **Solución:** Se actualizó el comando en `.github/workflows/deploy-supabase-functions.yml` a:
  ```bash
  supabase functions deploy send-push \
    --remote="$SUPABASE_PROJECT_REF" \
    --no-verify-jwt \
    --use-api \
    --yes
  ```
- **Prevención / Verificación:** Recordar que `deploy-supabase-functions.yml` usa `version: latest` y auto-despliega en `push` a `master`; ante cambios mayores de Supabase CLI, revisar flags de `functions deploy` antes de fusionar.
