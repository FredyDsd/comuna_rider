# Criterios de Aprobación y Pruebas (Testing)

## Pruebas Base por Fase
- **Prueba Fase 0:** El proyecto compila sin errores (`npm run build`) y la conexión a Supabase está inicializada (`src/lib/supabase.js`).
- **Prueba Fase 1:** La aplicación se adapta a vista móvil sin recargar la página al navegar entre `Mapa`, `Turnos`, `Noticias`, `Feria` y `Perfil`.
- **Prueba Fase 2:** Un usuario puede registrarse dejando guardado su perfil (incluyendo `whatsapp` y `DEFAULT_AVATAR_URL`) en `public.profiles` con rol inicial `ciudadano`.
- **Prueba Fase 3:** El mapa Leaflet se muestra a pantalla completa con bottom sheet de 3 niveles; al cambiar de capa (`Controles`, `Calles`, `Gomerías`, `Negocios`, `Clientes`, `SOS`) o publicar una alerta, la barra inferior se mantiene abajo y solo sube si el usuario la arrastra o pulsa `"Subir barra ↑"`; al tocar **"Agregar Alerta"**, se ocultan el radar de zonas, el clima y los botones flotantes, apareciendo un pin que se mueve libremente (arrastrando o tocando el mapa) junto a dos botones modestos sin marco (`X` para cancelar y `✓` para confirmar ubicación y abrir el modal **"Agregar Punto al Mapa"** con pestañas `En Ruta` y `Trabajo Delivery`, permitiendo a Deliverys Nivel 2+ guardar gomerías, negocios (con foto opcional comprimida visible en el pin del mapa, popup y tarjeta ampliable, y con ventana de **15 minutos** para que el autor edite o borre su negocio antes de quedar exclusivo para Admin) y clientes permanentes de forma dedicada en `public.map_places` y sus notas individuales en `public.map_place_notes` (con fallback automático a `alerts` antes de correr `migration_map_places.sql`), detectando registros similares por cercanía (≤75 m), teléfono o nombre para fusionar notas al historial existente sin duplicar pines y permitiendo abrir dicho historial tocando directamente el pin en el mapa); un usuario autenticado puede agregar/borrar pines vinculados a su `user_id` y las alertas expiran tras 12 horas.
- **Prueba Fase 4:**
  - **Turnos:** Solo muestra días vigentes, habilita los días de la semana siguiente a partir del miércoles, permite publicar únicamente dentro de **"Mis horarios"** usando el WhatsApp del perfil y permite eliminar turnos publicados.
- **Prueba Fase 5:** La pestaña **"Feria"** aparece únicamente para Nivel 2+ (`cadete_verificado`, `cadete_emprendedor`, `admin`), redirigiendo a `/perfil` si un Nivel 1 o visitante intenta entrar a `/directorio`, y abre **«Mulitas emprendedoras»** con búsqueda por categoría/texto y contacto por WhatsApp.

## Pruebas de Refinamiento UX, SOS y Verificación de Foto (Fase 6)
- **Botón SOS Arrastrable:**
  - Se visualiza circular y centrado (`SOS`), sin cortarse en `Mapa`, `Turnos`, `Noticias` ni `Feria`.
  - Se puede arrastrar por la pantalla, conserva su posición entre vistas/recargas (`localStorage`) y **no aparece en `/perfil` ni `/moderador`**.
- **Publicar en Feria («Mulitas emprendedoras»):**
  - Un usuario sin foto aprobada que toca publicar en Feria es redirigido directamente a `/perfil` con la tarjeta de foto resaltada (y en `/perfil` no aparece ningún anuncio de "Permiso Feria").
  - Si un usuario con foto en estado `'pending'` toca publicar, ve el aviso de revisión pendiente.
  - Si un Administrador (`admin`) sube su foto, se aprueba automáticamente sin revisión previa y puede publicar al instante.
- **Zoom Admin y Rechazo de Foto:**
  - Al tocar la miniatura de un solicitante o usuario (en Feria o en el Panel de Moderación de `/perfil`), se abre el modal Lightbox ampliado con su foto `360x360`.
  - Al pulsar **Rechazar Foto**: desaparece de pendientes, `avatar_url` vuelve a `DEFAULT_AVATAR_URL`, `verification_status` pasa a `'rejected'`, un usuario `cadete_verificado` conserva su nivel 2 operativo y en su `/perfil` ve `❌ Foto rechazada por el Admin` pudiendo subir una nueva foto para volver a revisión.
- **Feria sin "Vendedor Confiable", Pop-up WhatsApp y Reportes:**
  - Las tarjetas de Feria no muestran `"Vendedor Confiable"` ni `"Verificado"`.
  - Al tocar **"Charlar"**, aparece el pop-up de exención de responsabilidad de Comuna Rider y solo al pulsar **"Continuar"** se abre WhatsApp.
  - Al tocar la bandera (`flag`), enviar un reporte con motivo lo envía al panel de reportes del Administrador en Feria (sin contaminar los pines del mapa) para poder borrar la publicación o descartar el reporte.
- **Requisito de Foto en Turnos:**
  - Un usuario sin foto aprobada que pulsa **Publicar** en **"Mis horarios"** ve el aviso de espacio seguro comunitario y puede ir directo a `/perfil` a subir su foto.

## Pruebas de Novedades (Fase 7)
- **Acceso y Navegación:**
  - La pestaña **"Novedades"** aparece solo para Nivel 2+ (`cadete_verificado`, `cadete_emprendedor`, `admin`). Los usuarios Nivel 1 que ingresen manualmente a `/novedades`, `/noticias` o `/calculadora` son redirigidos a `/perfil`.
  - Navegar a `/calculadora` o `/noticias` siendo Nivel 2+ redirige automáticamente a `/novedades`.
- **Avisos del Administrador:**
  - Si no existen avisos activos, no se muestra ningún bloque ni título de avisos (solo se ven las novedades).
  - Solo el Administrador ve el botón **"+ Aviso"** para publicar comunicados y el ícono de papelera para borrarlos.
  - Al publicar un aviso oficial, aparece destacado arriba del feed para todos los cadetes sin contaminar los pines del mapa.
- **Novedades Automáticas con Preview Real (`/api/noticias`):**
  - Vista limpia sin buscador ni chips de filtro, mostrando un máximo de 7 tarjetas curadas con portada real (`og:image`), bajada (`og:description`), favicon/dominio del portal, enlace directo al medio y botón para compartir por WhatsApp.
- **Alertas SOS en Novedades y Ventana Superpuesta (Nivel 2+):**
  - Al lanzar una alerta SOS, aparece automáticamente en el bloque `🚨 Alertas SOS en Vivo` de `/novedades` con acciones `"Voy en camino"`, `"Ver Mapa"`, `"WhatsApp"` y `"Cerrar SOS"`.
  - Se superpone una ventana modal global en toda la app únicamente para usuarios Nivel 2+ (`cadete_verificado`, `cadete_emprendedor`, `admin`); solo se cierra cuando el usuario presiona `"Cerrar"` (o navega a Mapa/Novedades) y no vuelve a mostrarse por segunda vez para esa misma alerta.
- **Super Admin, Admin Común y Separación de Pantallas:**
  - Presionar la foto de perfil en el header abre `/perfil` únicamente con datos personales y foto (sin simulador de roles ni tabla explicativa de jerarquías).
  - La pestaña `"Moderador"` abre `/moderador` únicamente con el Panel de Control limpio.
  - Un **Admin Común** puede aprobar/rechazar solicitudes, banear Nivel 1–3 y borrar alertas, pero **no** ve la opción `Administrador` en el selector ni puede editar/banear a otro Admin o al Super Admin.
  - Solo el **Super Admin** puede asignar el rol `Administrador` o degradar/banear a un Administrador común.

## Pruebas de Endurecimiento Pre-Lanzamiento (Fase 8)
- **Suite Automatizada (`npm test`):** pruebas en `tests/hardening.test.mjs` cubriendo RSS/anti-SSRF de `/api/noticias`, invariantes RLS/triggers en SQL, preservación de dirección SOS (`buildUpdatedSosExtra`), traducción/timeout (`errorUtils`), limpieza de `alert()`/teléfonos ficticios, `routePoints` y configuración PWA/ErrorBoundary/code-splitting.
- **Compilación y Chunks (`npm run build`):** Genera chunks separados (`index`, `vendor-react`, `vendor-supabase` y vistas `lazy`) sin advertencias de chunks `> 500 kB`.
- **Seguridad en BD:** Un usuario Nivel 1/2 no puede auto-promoverse en `profiles` ni emitir falsos SOS; un visitante anónimo no puede consultar `profiles`, `shifts` ni `directory_items`.

## Pruebas de APK Android, Push FCM y Botón PWA (Fase 11)
- **Suite Automatizada (`tests/push.test.mjs`):** verifica `isWithinActiveWindow` (franja normal, cruce de medianoche `08–01` en `00, 01, 07, 08, 23` y modo `24 hs`), `shouldReceivePushNow` (toggles y `sos_ignore_quiet_hours`), clasificación de webhooks (`alerts`, `announcements`, `shifts`, `directory_items`), `buildFcmMessage`, `compareAppVersion`, `sanitizeInternalDeepLink`, `shouldBypassWelcomeGate`, invariantes SQL anti-spam/push, `vercel.json` CSP, `capacitor.config.json`, `AndroidManifest.xml`, `sos_alert.wav` y workflow CI.
- **Pruebas en dispositivos reales (pre-lanzamiento APK):**
  1. Verificar en Android 13+ y Android < 13 la entrega de los 3 canales (`comuna_sos_v1` con sonido propio, `comuna_info_v1`, `comuna_silent_v1` con `tag` reemplazable) en foreground, background y app cerrada.
  2. Comprobar descanso nocturno automático `01:00–08:00` hora Jujuy y recepción de SOS al activar *"Recibir SOS también de madrugada"*.
  3. Confirmar login Google vía `comunarider://auth-callback`, `signOut()` con baja de token, landing `/app` sin `WelcomeGate`, `offline.html` en modo avión y botón Instalar App en Web/PWA.
