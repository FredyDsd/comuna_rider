# Contexto del Proyecto: Comuna Rider

## ¿Qué es?
App móvil-first (PWA) para **cadetes y repartidores de Jujuy**, enfocada en San Salvador de Jujuy, Alto Comedero, Chijra, Cuyaya, Los Perales, La Viña y Palpalá.
Desplegada en producción en Vercel: `https://comunarider.vercel.app`.

## Stack Tecnológico
- **Frontend:** React 19 + Vite 8 + Tailwind CSS 3
- **Routing:** React Router v7 (`react-router-dom`)
- **Backend / Auth / Realtime:** Supabase (PostgreSQL + Auth + RLS + Realtime)
- **Mapas:** Leaflet + OpenStreetMap (`src/components/JujuyMap.jsx`)

## Estructura Actual del Proyecto
```
comuna_rider/
├── api/
│   ├── interpretar-controles.js # Vercel Serverless Function (Intérprete IA/fallback + Nominatim)
│   ├── noticias.js              # Vercel Serverless Function (Google News RSS AR)
│   └── verify-turnstile.js      # Vercel Serverless Function (Turnstile siteverify)
├── public/
│   ├── icon.svg             # Ícono SVG PWA
│   ├── manifest.json        # Manifiesto PWA instalable
│   └── sw.js                # Service Worker
├── src/
│   ├── components/
│   │   ├── BottomNav.jsx    # Barra inferior fija (Mapa, Turnos, Novedades, Feria)
│   │   ├── ErrorBoundary.jsx # Pantalla de recuperación ante fallos de renderizado
│   │   ├── Header.jsx       # Cabecera superior, Instalar App (PWA/APK) y preferencias push
│   │   ├── JujuyMap.jsx     # Mapa Leaflet interactivo centrado en Jujuy
│   │   ├── Layout.jsx       # Shell móvil, botón SOS, toast push y control de versión APK
│   │   └── QuickControlLoader.jsx # Carga Rápida de Controles (WhatsApp IA + Puntos Frecuentes)
│   ├── context/
│   │   └── AuthContext.jsx  # Sesión Supabase Auth (PKCE + OAuth nativo), roles, avatar 360x360
│   ├── lib/
│   │   ├── announcementsUtils.js # Helper compartido de Avisos Oficiales (announcements + fallback alerts)
│   │   ├── controlQuickLoaderUtils.js # Redacción PII, sanitización PostgREST, matcher y cruce espacial
│   │   ├── errorUtils.js    # Traducción de errores, fetchWithTimeout y client_error_logs
│   │   ├── nativePlatform.js # Detección segura Capacitor Android / PWA / iOS Safari
│   │   ├── nativePush.js    # Canales FCM Android, registro/baja de tokens y deep-links
│   │   ├── placeMatchUtils.js # Detección de duplicados, ventana 15m y constantes de lugares
│   │   ├── placePhotoStorage.js # Compresión y carga/borrado en bucket map-place-photos
│   │   ├── pushUtils.js     # Preferencias push, presets horarios, app-version y sanitizeInternalDeepLink
│   │   ├── sosUtils.js      # Utilidades SOS: parseo/vigencia, IDs vistos y WhatsApp
│   │   ├── supabase.js      # Cliente Supabase (.env + PKCE; sin override localStorage en PROD)
│   │   └── useModalBackHandler.js # Cierre limpio de modales con botón Atrás móvil
│   ├── pages/
│   │   ├── DescargaAppPage.jsx  # Landing pública /app (APK Android, pasos Play Protect y PWA)
│   │   ├── MapaPage.jsx         # Mapa full-screen + bottom sheet + alertas 12h
│   │   ├── TurnosPage.jsx       # Tablón de turnos con tira móvil y regla del miércoles
│   │   ├── NoticiasPage.jsx     # Novedades: avisos del Admin + máx. 7 noticias con preview OpenGraph
│   │   ├── DirectorioPage.jsx   # Feria exclusiva «Mulitas emprendedoras»
│   │   ├── ModeradorPage.jsx    # Panel Moderador Pro (/moderador) con Semáforo y Carga Rápida
│   │   └── PerfilPage.jsx       # Login/Registro y Mi Perfil (/perfil)
│   ├── App.jsx
│   ├── index.css
│   └── main.jsx
├── supabase/
│   ├── functions/send-push/          # Edge Function FCM HTTP v1 (logic.js + index.ts)
│   ├── schema.sql                    # Esquema canónico endurecido (RLS, triggers, Storage, índices)
│   ├── migration_hardening.sql       # Migración incremental segura para BD existente
│   ├── migration_map_places.sql      # Migración inicial V1 de map_places
│   ├── migration_map_places_v2.sql   # Migración incremental V2 (Storage, reportes, triggers)
│   ├── migration_control_presets.sql # Migración Carga Rápida (control_presets, logs, publish_control_batch)
│   ├── migration_push_notifications.sql # Migración Push FCM + Rate limits anti-spam SQL
│   └── rollback_hardening.sql        # Reversión de emergencia de triggers/políticas
├── android/                          # Proyecto nativo Capacitor 7 (ar.comunarider.app)
├── .github/workflows/android-release.yml # CI/CD firma y publicación APK en GitHub Releases
├── tests/
│   ├── hardening.test.mjs            # Suite de hardening y mapa (node:test)
│   ├── controlQuickLoader.test.mjs   # Suite de Carga Rápida, PII y Moderador Pro (node:test)
│   └── push.test.mjs                 # Suite de Push FCM, franja horaria, APK y SQL (node:test)
├── proyecto/                # Documentación viva del proyecto (CONTEXTO, DESICIONES, SEGURIDAD, FASES, PRUEBAS...)
├── capacitor.config.json
├── index.html
├── vite.config.js
├── tailwind.config.js
├── postcss.config.js
├── vercel.json
├── .env.example
└── package.json
```

## Módulos Implementados
1. **Mapa de Alertas (`/`)** — Mapa Leaflet a pantalla completa con panel inferior deslizable de 3 estados, pines comunitarios en tiempo real (controles policiales, zonas rojas, badenes, lluvia, gomerías y SOS) y expiración automática a las 12 horas.
2. **Tablón de Turnos (`/turnos`)** — Intercambio/cesión de turnos entre cadetes en tira única desplazable horizontalmente; oculta días pasados, habilita la semana siguiente los miércoles, requiere foto de perfil aprobada para publicar, permite publicar solo desde **Mis horarios** y toma el WhatsApp del perfil (`profiles.whatsapp`).
3. **Novedades (`/novedades`, Nivel 2+)** — Reemplaza a la antigua Calculadora. Muestra alertas SOS activas en tiempo real (`🚨 Alertas SOS en Vivo`), arriba los avisos oficiales publicados únicamente por el Administrador (si no hay avisos vigentes, esa sección desaparece) y debajo hasta 7 noticias curadas (sin buscador ni filtros) vía `/api/noticias` con portada real (`og:image`), bajada (`og:description`), favicon del medio y enlace directo al portal.
4. **Feria «Mulitas emprendedoras» (`/directorio`, pestaña `"Feria"`)** — Marketplace exclusivo para la comunidad rider sin etiquetas de "Vendedor Confiable", con aviso previo de no responsabilidad antes de abrir WhatsApp, reportes comunitarios con bandera (`flag`) para revisión del Administrador y requisito de foto de perfil propia (`360x360`) aprobada para publicar (auto-aprobada si es `admin`).
5. **Mi Perfil (`/perfil`), Moderador Pro (`/moderador`) y Descarga App (`/app`)** — Al presionar la foto de perfil en `Header.jsx` se accede a `/perfil` (Login/Registro, datos personales, carga de foto y solicitud de alta de cadete). La pestaña `"Moderador"` abre `ModeradorPage.jsx` (`/moderador`, lazy-loaded) con Semáforo superior, 4 pestañas, Carga Rápida de Controles, buscador server-side paginado, reportes unificados y limpieza Super Admin. La ruta pública `/app` permite descargar el APK Android oficial (`comuna-rider.apk`) o instalar la PWA.
6. **Botón SOS Global, Ventana Emergente (Nivel 2+) y Notificaciones Push Android (FCM)** — Botón circular rojo arrastrable por pantalla (oculto en `/perfil`, `/moderador` y `/app`), ventana emergente única en vivo y notificaciones push en 3 canales Android (`comuna_sos_v1`, `comuna_info_v1`, `comuna_silent_v1`) con preferencias y franja horaria configurables desde la campanita del Header.

## Variables de Entorno
```
VITE_SUPABASE_URL=https://TU_PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=tu_anon_key_aqui
GEMINI_API_KEY=tu_gemini_api_key_servidor
GEMINI_MODEL=gemini-2.5-flash
```
*(Los secretos de Push FCM y firma Android se configuran en Supabase Edge Functions y GitHub Actions según `proyecto/GUIA_CONFIGURACION_APK_FCM.md`).*

## Reglas Operativas Clave
- Los visitantes no logueados solo leen capas públicas del mapa (`gruas`, `lluvia`, `gomeria`), sin acceder a PII (`profiles`), `Turnos`, `Novedades`, `Feria` ni `SOS`.
- Las cuentas **Ciudadano (Nivel 1)** ven las capas públicas (`Controles`, `Calles`, `Gomerías`) y solo pueden publicar/interactuar en **Controles de Policía** (`gruas`); `Calles`, `Gomerías` y las capas Nivel 2+ quedan restringidas a Cadetes Verificados (N2+) en UI y RLS.
- Cada escritura en `alerts`, `map_places`, `map_place_notes`, `map_place_reports`, `shifts`, `directory_items` y `announcements` requiere autenticación en Supabase, queda trazada con `user_id`/`reporter_id` y está validada por RLS, triggers de rate limiting y triggers anti-spoofing en PostgreSQL.
- Toda regla vigente de negocio y UX se consulta en `proyecto/DESICIONES.md`.
- El checklist de hardening, pendientes pre-público abierto y manual de contingencia se consultan en `proyecto/SEGURIDAD.md`.
