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

