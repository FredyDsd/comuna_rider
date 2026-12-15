# Ideas y Mejoras Futuras — Comuna Rider

- **App Android (APK con Capacitor) + Notificaciones Push (FCM) + Botón Instalar PWA:** *(Especificación técnica completa en [`PLAN_APK_NOTIFICACIONES.md`](./PLAN_APK_NOTIFICACIONES.md))*
  - **Convivencia Web + APK:** Mantener operativos ambos formatos desde el mismo repositorio y backend en Supabase. Sumar en la web un botón visible para instalar la **PWA** (ideal para iOS o usuarios que no quieran instalar APK) y ofrecer además un **APK Android** para quienes busquen notificaciones nativas en segundo plano.
  - **Actualizaciones automáticas desde Vercel:** Configurar Capacitor para que el APK cargue en vivo `https://comunarider.vercel.app` conservando los plugins nativos (FCM, canales, sonidos) y una pantalla local `offline.html` para zonas sin señal.
  - **Distribución informal (sin Play Store):** Alojar el `.apk` en **GitHub Releases** del repo público (compilable vía GitHub Actions con el mismo `keystore`) y enlazarlo desde `/app` (excluida de `WelcomeGate`) con 3 pasos visuales para Play Protect.
  - **Notificaciones Push con Firebase Cloud Messaging (FCM) en 3 niveles (canales Android):**
    1. **Urgente (`comuna_sos_v1`):** `🚨 SOS Emergencia` (Nivel 2+, sonido propio corto + vibración fuerte + heads-up).
    2. **Informativo (`comuna_info_v1`):** `🚔 Controles policiales` (Nivel 1 + Nivel 2+) y `📢 Avisos oficiales del Admin` (Nivel 2+).
    3. **Mudo / Silencioso (`comuna_silent_v1`, `tag` reemplazable):** `📅 Turnos publicados` y `🛍️ Feria «Mulitas emprendedoras»` (Nivel 2+).
  - **Franja horaria:** `08:00 a 01:00` (hora Argentina) evaluada en servidor; modo descanso automático de `01:00 a 08:00` (incluyendo SOS por defecto, con switch opcional *"Recibir SOS también de madrugada"*).
- **Filtros por Barrio en Feria:** Filtrado rápido adicional en «Mulitas emprendedoras» por zona de entrega (Centro, Alto Comedero, Cuyaya, Chijra, Palpalá).
- **Confirmación de Expiración o Reactivación de Turnos:** Recordatorio visual automático en "Mis horarios" minutos antes de que venza el bloque publicado.
- **Búsqueda de Alerta Cercana:** Indicador de distancia aproximada desde la ubicación GPS actual del rider hasta el pin de alerta en el mapa.
- **Carga Rápida de Controles (Puntos Frecuentes + Intérprete IA de WhatsApp):** Herramienta exclusiva en `/moderador` para pegar mensajes de WhatsApp o elegir esquinas frecuentes en 1 toque, con vista previa en mini-mapa, redacción de PII, detección de duplicados/controles levantados y confirmación humana obligatoria *(Design Doc validado en [`PLAN_CARGA_RAPIDA_CONTROLES.md`](./PLAN_CARGA_RAPIDA_CONTROLES.md))*.
- **Copiloto de Moderación IA (Etapa futura en `/moderador`):** Asistencia con modelo rápido (`gemini-2.5-flash` / `flash-lite` vía API de servidor, siempre con decisión final del Admin) enfocada en 3 frentes:
  - **Control preventivo de lo que se carga:** detectar insultos, posibles estafas o datos personales (teléfonos/DNIs) colados en Feria, Notas de Lugares y Clientes Conflictivos, marcando alertas `🟡 Revisar` sin frenar a usuarios normales.
  - **Triaje de reportes comunitarios (`flag`):** cruzar publicación + motivo del reporte para resumir en 1 línea y priorizar los casos más urgentes.
  - **Detección de comportamiento inusual y mejora continua:** revisar patrones agregados en Supabase (cuentas con muchas alertas descartadas por *"Ya se fue"*, ráfagas raras, picos en `client_error_logs` y esquinas nuevas repetidas para sumar a Puntos Frecuentes) en un resumen periódico para el Super Admin.
- **Tramo pintado en calles cortadas / obras (`L.polyline`):** ✅ **Implementado** (tramo opcional de 2 a 6 puntos con *"Deshacer último punto"*, ícono centrado al 50% del tramo y adaptativo al zoom, guardado en `alerts.extra` como `routePoints`).
- **Rotación del mapa con 2 dedos (migración a MapLibre GL JS):** Reemplazar Leaflet en `JujuyMap.jsx` por MapLibre GL con tiles vectoriales gratuitos (ej. OpenFreeMap, sin API key) para habilitar giro fluido con 2 dedos, botón brújula para volver al Norte y etiquetas de calles que se acomoden siempre derechas al rotar.
