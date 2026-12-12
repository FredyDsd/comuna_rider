# Ideas y Mejoras Futuras — Comuna Rider

- **App Android (APK con Capacitor) + Notificaciones Push (FCM) + Botón Instalar PWA:**
  - **Convivencia Web + APK:** Mantener operativos ambos formatos desde el mismo repositorio y backend en Supabase. Sumar en la web un botón visible para instalar la **PWA** (ideal para iOS o usuarios que no quieran instalar APK) y ofrecer además un **APK Android** para quienes busquen notificaciones nativas en segundo plano.
  - **Actualizaciones automáticas desde Vercel:** Configurar Capacitor para que el APK cargue en vivo `https://comunarider.vercel.app` conservando los plugins nativos (FCM, canales, sonidos). Así, el 95% de los cambios de UI/funcionalidad se actualizan solos al desplegar en Vercel sin requerir reinstalar el APK.
  - **Chequeo de versión nativa:** Incluir una verificación simple de versión del APK (opcional/obligatoria) solo para cuando se introduzcan cambios nativos nuevos (permisos, sonidos o plugins).
  - **Distribución informal (sin Play Store):** Alojar el `.apk` en **GitHub Releases** (compilable vía GitHub Actions) y enlazarlo desde una página fija en la web (ej. `/app`) con 3 pasos visuales para guiar la instalación ante avisos de orígenes desconocidos / Google Play Protect. Resguardar siempre la misma clave de firma (`keystore`) para que cada actualización se instale encima sin perder sesión ni datos.
  - **Notificaciones Push con Firebase Cloud Messaging (FCM) en 3 niveles (canales Android):**
    1. **Urgente (sonido propio corto + vibración fuerte + heads-up):** `🚨 SOS Emergencia` (exclusivo Nivel 2+).
    2. **Informativo (sonido normal + vibración corta):** `🚔 Controles policiales` y `📢 Avisos oficiales del Admin` (Nivel 2+).
    3. **Mudo / Silencioso (`IMPORTANCE_LOW`, sin sonido ni vibración, agrupado/reemplazable por `tag`):** `📅 Turnos publicados` y `🛍️ Feria «Mulitas emprendedoras»` (Nivel 2+).
  - **Franja horaria y preferencias:** Horario activo por defecto alineado al reparto de PedidosYa en Jujuy (**08:00 a 01:00**, hora Argentina), con modo descanso automático de 01:00 a 08:00 y opciones en la campanita para activar/desactivar cada categoría o extender el horario (ej. hasta 02:00 / 24 hs).
  - **Notas técnicas a resolver al implementar:** Backend de envío en Supabase (tabla de tokens/preferencias + Edge Function disparada por eventos), soporte de CORS en `/api/*` si aplica, login con Google vía Chrome Custom Tabs + deep link (`comunarider://`), y validación de Cloudflare Turnstile en entorno Capacitor.
- **Filtros por Barrio en Feria:** Filtrado rápido adicional en «Mulitas emprendedoras» por zona de entrega (Centro, Alto Comedero, Cuyaya, Chijra, Palpalá).
- **Confirmación de Expiración o Reactivación de Turnos:** Recordatorio visual automático en "Mis horarios" minutos antes de que venza el bloque publicado.
- **Búsqueda de Alerta Cercana:** Indicador de distancia aproximada desde la ubicación GPS actual del rider hasta el pin de alerta en el mapa.

