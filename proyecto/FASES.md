# Fases de Implementación — Comuna Rider

> **INSTRUCCIÓN PARA EL AGENTE:** Documentar fielmente cada hito ejecutado y mantener alineado el estado con `proyecto/DESICIONES.md`.

---

### ✅ Fase 0 - Inicialización (COMPLETADA)
- Proyecto inicializado con React 19 + Vite 8 + Tailwind CSS 3.
- Instalados React Router v7 (`react-router-dom`) y Supabase SDK v2 (`@supabase/supabase-js`).
- Estructura base de carpetas creada (`src/components`, `src/pages`, `src/lib/supabase.js`).

---

### ✅ Fase 1 - Maquetado Base, Navegación y Design System (COMPLETADA)
- **Design System & Tokens:** `tailwind.config.js` e `index.css` configurados con paleta roja/blanca estilo PedidosYa, tipografía *Plus Jakarta Sans* e iconos *Material Symbols Outlined*.
- **Shell Móvil & Layout:** Contenedor responsivo PWA centrado (`max-w-md mx-auto`) con soporte para *safe-areas* móviles.
- **Navegación Global:** `BottomNav.jsx` con 4 pestañas principales y botón global `SOS`.

---

### ✅ Fase 2 - Autenticación, Perfiles y Roles (COMPLETADA)
- **Integración Supabase Auth (`src/context/AuthContext.jsx`):** Login y registro con Email/Password y Google OAuth asignando por defecto rol base Nivel 1 (`ciudadano`) con foto por defecto (`DEFAULT_AVATAR_URL`), WhatsApp obligatorio al registrarse y soporte para 4 niveles (`ciudadano`, `cadete_verificado`, `cadete_emprendedor`, `admin`).
- **Gestión de Perfil (`src/pages/PerfilPage.jsx`):** Edición de vehículo, zona, estado (`Disponible` / `En Pausa`), WhatsApp, subida de foto de perfil propia (`360x360` JPEG) y Panel de Moderación para Nivel 4.
- **Esquema SQL y Políticas RLS (`supabase/schema.sql`):** Tablas `profiles`, `alerts`, `shifts` y `directory_items` con Row Level Security vinculando escrituras a `auth.uid() = user_id`.

---

### ✅ Fase 3 - Mapa Interactivo y Alertas con Expiración (COMPLETADA)
- **Mapa Full-Screen (`src/pages/MapaPage.jsx`, `src/components/JujuyMap.jsx`):** Mapa Leaflet y OpenStreetMap centrado en Jujuy a pantalla completa con panel inferior deslizable (bottom sheet) de 3 posiciones.
- **Alertas Georreferenciadas en Supabase:** Creación, consulta y borrado de pines (controles policiales, badenes, lluvia, gomerías, zonas rojas y SOS) con expiración automática a las 12 horas.

---

### ✅ Fase 4 - Tablón de Turnos y Calculadora Financiera (COMPLETADA)
- **Turnos Dinámicos (`src/pages/TurnosPage.jsx`):**
  - Integración en tiempo real con `public.shifts`.
  - Tira única horizontal desplazable de días sin botones de semana; oculta días pasados automáticamente y habilita la semana siguiente recién los **miércoles**.
  - Botón de publicar ubicado exclusivamente en **"Mis horarios"** tomando el teléfono automáticamente desde `profiles.whatsapp`.
- **Calculadora Operativa (`src/pages/CalculadoraPage.jsx`):** Rendición en tiempo real con combustible, plus por clima (+25%), gastos extra, saldo neto en efectivo, historial y reporte por WhatsApp.

---

### ✅ Fase 5 - Feria «Mulitas emprendedoras» y PWA (COMPLETADA)
- **Feria Rider Exclusiva (`src/pages/DirectorioPage.jsx`, pestaña `"Feria"`):** Catálogo en tiempo real (`public.directory_items`) exclusivo de **«Mulitas emprendedoras»** con filtros por categoría, búsqueda, borrado propio/admin y contacto directo por WhatsApp.
- **Optimización PWA (`public/manifest.json`, `public/icon.svg`, `public/sw.js`):** App instalable en dispositivos móviles.

---

### ✅ Fase 6 - Refinamiento UX, Seguridad Comunitaria y Despliegue (COMPLETADA)
- **Botón SOS Global Arrastrable (`src/components/Layout.jsx`):** Botón circular centrado con texto `SOS`, posicionamiento arrastrable libre con límites seguros (sin recortes en móviles), guardado en `localStorage` y oculto en `/perfil`.
- **Verificación de Foto para Publicar en Feria y Turnos:**
  - Redirección directa desde Feria y desde el modal de seguridad en Turnos hacia `/perfil` con resaltado de la tarjeta de foto de perfil (sin tarjeta de anuncio extra en `/perfil`).
  - En `/turnos`, publicar turnos también exige `hasApprovedPhoto`, mostrando un aviso cálido de espacio seguro comunitario si aún no cuenta con foto aprobada.
  - Auto-aprobación instantánea cuando el usuario tiene rol `admin`.
  - Compresión mejorada a `360x360` y modal Lightbox para que el Administrador amplíe la foto de solicitantes y usuarios antes de aprobar o rechazar.
  - Lógica completa de rechazo: restaura `DEFAULT_AVATAR_URL`, fija `verification_status = 'rejected'`, conserva `cadete_verificado` y permite reenvío al subir una nueva foto.
- **Control Comunitario y Exención de Responsabilidad en Feria:**
  - Eliminadas las etiquetas de `"Vendedor Confiable"` y `"Verificado"` en tarjetas de Feria.
  - Pop-up previo a WhatsApp aclarando el carácter gratuito y sin responsabilidad de Comuna Rider sobre ventas entre usuarios.
  - Botón de bandera (`flag`) para reportar publicaciones con motivo de texto y panel exclusivo para que el Administrador borre la publicación o descarte el reporte.
- **Producción:** Desplegado en Vercel (`https://comunarider.vercel.app`) sincronizado con `origin/master`.

---

### ✅ Fase 7 - Reemplazo de Calculadora por Novedades y Alertas SOS Globales (COMPLETADA)
- **Eliminación de Calculadora:** Se removió `CalculadoraPage.jsx`, se reemplazó la pestaña inferior por **Novedades** (`/novedades`, Nivel 2+) y se agregaron redirecciones desde `/calculadora` y `/noticias` hacia `/novedades`.
- **Novedades Curadas con Preview Real (`api/noticias.js`):** Función serverless en Vercel (y middleware local en `vite.config.js`) que obtiene hasta 7 noticias balanceadas (delivery de plataformas, nafta en surtidor sin spam bursátil y Jujuy), decodifica la URL directa del portal y extrae `og:image`, `og:description` y favicon con caché CDN de 30 minutos.
- **UI Limpia + Avisos Oficiales del Admin (`src/pages/NoticiasPage.jsx` + `supabase/schema.sql`):** Sin buscador ni filtros; los avisos creados por el Administrador aparecen arriba destacados y se ocultan por completo si no hay avisos vigentes, dejando tarjetas editoriales con foto real y bajada de cada portal.
- **Alertas SOS en Novedades + Ventana Superpuesta por Única Vez (`Layout.jsx`, `NoticiasPage.jsx`, `MapaPage.jsx`, `sosUtils.js`):** Al emitir un SOS, aparece destacado en tiempo real dentro de `/novedades` y dispara una ventana emergente global por única vez (exclusiva Nivel 2+) que solo se cierra cuando el usuario pulsa `"Cerrar"` o navega a verla.
- **Jerarquía Super Admin vs Admin + Separación Perfil / Moderador (`AuthContext.jsx`, `PerfilPage.jsx`, `App.jsx`, `BottomNav.jsx`, `Header.jsx`):**
  - El **Super Admin** (`mfdiony@gmail.com` / `score = 100`) es el único que puede nombrar o degradar Administradores comunes; los Admins comunes solo realizan control operativo sin poder nombrar ni modificar otros Admins.
  - La foto de perfil abre `/perfil` únicamente con datos personales, mientras la pestaña **Moderador** abre `/moderador` con el panel de control limpio; se eliminaron el simulador de roles y las tarjetas explicativas innecesarias.

---

### ✅ Fase 8 - Endurecimiento Pre-Lanzamiento (Hardening) (COMPLETADA)
- **Seguridad BD (`supabase/schema.sql`, `migration_hardening.sql`, `rollback_hardening.sql`):** Funciones `SECURITY DEFINER` anti-recursión, protección de columnas sensibles (`role`, `score`, `is_banned`, `alerts`) mediante triggers, eliminación de lectura anónima de `profiles`/`shifts`/`directory_items`/`SOS`, RPC `get_shift_contacts`, constraints `NOT VALID`, índices y `cleanup_expired_records()`.
- **API y Entorno (`api/noticias.js`, `src/lib/supabase.js`, `vite.config.js`):** Validación anti-SSRF (`isSafePublicHttpUrl`), lectura acotada de HTML (`48 KB`), caché en memoria de 5 min, bloqueo de override `localStorage` en producción y validación de `.env` en build.
- **Resiliencia, Datos Reales y Validación:** Eliminación de `seeds` y teléfonos ficticios cuando Supabase está configurado, queries paginadas/filtradas, lectura fresca antes de actualizar JSON `extra`, preservación de `address` en `buildUpdatedSosExtra`, timeouts con `AbortController`, bloqueo de doble clic, mensajes en español (`toFriendlyErrorMessage`) y cierre de modales con botón Atrás (`useModalBackHandler`).
- **PWA, iOS y Rendimiento:** Íconos PNG `180x180`, `192x192`, `512x512`, `sw.js` v2 con fallback SPA sin cachear `/api/` ni errores, headers defensivos en `vercel.json`, `font-size: 16px` en móvil para evitar zoom en iOS, safe-areas en `Layout.jsx`/`MapaPage.jsx`, `ErrorBoundary`, code-splitting con `React.lazy()` + Rolldown chunks (`< 260 KB`) y tabla `client_error_logs` + suite `tests/hardening.test.mjs`.

---

### ✅ Fase 9 - Endurecimiento V2, Storage y Moderación de `map_places` (COMPLETADA)
- **Migración SQL Incremental V2 (`supabase/migration_map_places_v2.sql` + `schema.sql`):**
  - Resolución de colisión de triggers (`app.map_places_sync` + `pg_trigger_depth()`) para que cadetes Nivel 2+ agreguen y borren notas libremente.
  - Triggers `BEFORE INSERT` anti-spoofing + rate limits en `map_places`, `map_place_notes` y `map_place_reports`, `ON DELETE SET NULL` en `user_id`, privacidad retroactiva en `cliente` (sin teléfono ni foto) y limpieza en `alerts` de filas ya migradas.
  - Ventana de 15 min (edición, borrado y ajuste de pin) unificada para los 3 tipos (`gomeria`, `negocio`, `cliente`) mientras no existan notas de terceros; `verified = false` por defecto con auto-verificación al alcanzar 3 autores distintos.
- **Storage (`map-place-photos` + `src/lib/placePhotoStorage.js`):** Fotos comprimidas de negocios y gomerías servidas desde Supabase Storage con limpieza automática al editar o borrar.
- **UX Mapa y Moderación (`MapaPage.jsx`, `JujuyMap.jsx`, `PerfilPage.jsx`, `placeMatchUtils.js`):**
  - Retiro del fallback legacy a `alerts`, fix de `isMissingRelationError`, verificación `.select('id')` en mutaciones, memoización para evitar cierre de popups, formularios completos (`address`, `hours`, `tag`), notas de hasta 400 caracteres en los 3 tipos, reportes comunitarios (`map_place_reports`) y nueva pestaña **"Lugares"** en `/moderador`.

---

### ✅ Fase 10 - Moderador Pro (`ModeradorPage.jsx`) + Carga Rápida de Controles (COMPLETADA)
- **BD y RPC Atómica (`supabase/migration_control_presets.sql` + `schema.sql`):** `try_parse_jsonb`, tablas `control_presets` (con 9 esquinas iniciales de Jujuy) y `control_import_logs`, RLS para Administradores activos, `publish_control_batch` (`SECURITY DEFINER`, `pg_advisory_xact_lock`, `GRANT EXECUTE`, `left(..., 1200)` en `description`) y endurecimiento de `cleanup_expired_records()` a `current_user_is_super_admin()` incluyendo purga de `control_import_logs > 30 días`.
- **Intérprete Serverless y Utilidades (`api/interpretar-controles.js`, `src/lib/controlQuickLoaderUtils.js`, `src/lib/announcementsUtils.js`, `vite.config.js`, `vercel.json`):** Autenticación Admin por JWT, límite `16 KB`, redacción previa de PII (`redactWhatsAppPii`), Gemini Flash con nonce anti-injection + fallback determinista (`preset_fallback`), Nominatim acotado (máx. 3 direcciones y presupuesto anti-504), middleware dev y `maxDuration: 25`.
- **Moderador Pro y Limpieza (`ModeradorPage.jsx`, `QuickControlLoader.jsx`, `PerfilPage.jsx`, `App.jsx`, `DirectorioPage.jsx`, `NoticiasPage.jsx`):** Extracción completa de moderación desde `PerfilPage.jsx` a `ModeradorPage.jsx` lazy-loaded, Semáforo de 4 KPIs, 4 pestañas (`Pendientes`, `Controles`, `Comunidad`, `Lugares`), buscador server-side sanitizado y paginado (`50`), filtro `Sin foto`, confirmaciones obligatorias, Carga Rápida con mini-mapa Leaflet y vista previa editable, y suite `tests/controlQuickLoader.test.mjs`.

---

### ✅ Fase 11 - App Android (Capacitor + FCM), Botón Instalar PWA y Anti-Spam SQL (IMPLEMENTADA)
- **Seguridad SQL Anti-Spam y Push (`supabase/migration_push_notifications.sql` + `schema.sql`):** Triggers `BEFORE INSERT` de rate limiting en `alerts` (`3/10m` N1, `10/10m` N2+), `shifts` (`10/h`) y `directory_items` (`10/h`), tablas `push_tokens`, `notification_preferences` y `push_dispatch_log` con RLS, RPCs `register_push_token`/`unregister_push_token` y purga `> 14 días` en `cleanup_expired_records()`.
- **Despacho Push FCM (`supabase/functions/send-push/`):** Edge Function con validación de secreto de webhook en tiempo constante, idempotencia en `push_dispatch_log`, filtrado de audiencia por rol y no auto-notificación, franja horaria fija Argentina `UTC-3` (`08:00–01:00` default, `08:00–02:00`, `24 hs` y override SOS madrugada), lotes de 25 requests a FCM HTTP v1 y limpieza de tokens muertos (`UNREGISTERED`).
- **Web/PWA, Landing `/app` y Puente Nativo (`Header.jsx`, `Layout.jsx`, `App.jsx`, `AuthContext.jsx`, `DescargaAppPage.jsx`, `vercel.json`):** Botón **"Instalar App"** en Header, landing pública `/app` (sin `WelcomeGate`) con descarga del APK y 3 pasos Play Protect, configuración completa de 5 categorías y horarios en la campanita, OAuth PKCE vía Chrome Custom Tabs (`comunarider://auth-callback`), `public/app-version.json` con aviso opcional/modal obligatorio, `public/offline.html`, CSP en `vercel.json` y desactivación de SW y notificaciones locales duplicadas dentro del APK.
- **Proyecto Android + CI/CD (`capacitor.config.json`, `android/`, `.github/workflows/android-release.yml`, `tests/push.test.mjs`, `GUIA_CONFIGURACION_APK_FCM.md`):** Proyecto Capacitor 7 (`ar.comunarider.app`, `minSdk 24`, `targetSdk 35`), ícono de barra de estado `ic_stat_comuna.xml`, audio `sos_alert.wav`, firma release vía secretos, `apksigner verify` y publicación automática en GitHub Releases (`comuna-rider.apk`).
- **Corrección Push Android (`src/lib/nativePush.js`, `src/components/Header.jsx`, `tests/push.test.mjs`):** Evitado el cuelgue de `await` sobre el `Proxy` thenable de `@capacitor/core` (`registerPlugin`) encapsulándolo en `{ plugin }`, agregados timeouts defensivos en permisos/canales/registro FCM y mejorado el estado del modal de notificaciones Android cuando aún no hay sesión iniciada.
- **Sonidos propios v1.1.0 (`android/app/src/main/res/raw/`, `nativePush.js`, `send-push/`, `public/app-version.json`):** Canales versionados para SOS (`comuna_sos_v2` / `soscomuna.m4a`) y Controles (`comuna_control_v2` / `notificationpolice.mp3`), manteniendo `comuna_info_v1` (Avisos oficiales), `comuna_silent_v1` (Turnos/Feria) y compatibilidad automática por `app_version_code` con dispositivos en `v1.0.0`.

