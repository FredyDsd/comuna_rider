# Seguridad, Endurecimiento y Contingencia — Comuna Rider

> Documento operativo de referencia para mantener las defensas activas al desarrollar nuevas funciones, pasar de beta cerrada a público abierto o responder ante incidentes.

---

## 1. Qué ya está protegido en producción

- **Base de datos y control de acceso (Supabase RLS + `SECURITY DEFINER`):**
  - Definido en [`supabase/schema.sql`](../supabase/schema.sql) y [`supabase/migration_hardening.sql`](../supabase/migration_hardening.sql).
  - Funciones `STABLE SECURITY DEFINER` (`current_user_role`, `current_user_is_banned`, `current_user_is_admin`, `current_user_is_super_admin`, `current_user_is_cadete`) que evitan recursión infinita en políticas RLS.
  - **Sin fuga de PII:** los visitantes no logueados (`anon`) no pueden consultar `profiles` (emails/WhatsApps), `shifts`, `directory_items`, `announcements`, reportes de Feria ni alertas `SOS` o `clientes`. Solo leen capas públicas del mapa (`gruas`, `lluvia`, `gomeria`).
  - Los teléfonos de contacto en Turnos se obtienen únicamente para cadetes verificados mediante la función RPC `public.get_shift_contacts(target_ids uuid[])`.
- **Triggers anti-escalada, anti-spoofing y rate limits:**
  - `enforce_profile_security`: impide que un usuario cambie su `role`, `score` o `is_banned`, bloquea modificaciones de cuentas suspendidas, protege la cuenta fundadora **Super Admin** (`mfdiony@gmail.com`) e impide que un Admin común nombre o degrade a otros Admins.
  - `enforce_alert_update_security`: en actualizaciones comunitarias ("Sigue ahí", "Ya se fue", "Voy en camino"), impide modificar campos base (`user_id`, `title`, `description`, `category`, `type`, `badge`, `lat`, `lng`) y acota el incremento de `confirm_count` a `+1`.
  - `enforce_map_place_insert_security` / `enforce_map_place_update_security` (`supabase/migration_map_places_v2.sql`): fuerzan `created_at = now()`, `reports_count = 1`, `author_name` desde `profiles`, `verified = false` para no-admins, bloquean teléfonos/fotos en `cliente`, validan URLs de Storage `map-place-photos` y aplican rate limits por hora (`2` lugares/h Nivel 1, `5` lugares/h Nivel 2+). La ventana de 15 min (edición/borrado/reubicación) se habilita para los 3 tipos siempre que `map_place_has_third_party_notes()` sea `false`, evitando colisión con `recalculate_map_place_stats()` mediante `app.map_places_sync` + `pg_trigger_depth() > 1`.
  - `enforce_map_place_note_insert_security` & `enforce_map_place_report_insert_security`: tope de `15` notas/h (+ `30s` cooldown por lugar) y `10` reportes/h (1 reporte abierto por usuario y objetivo en `map_place_reports`).
  - **Storage RLS (`map-place-photos`):** bucket público de solo lectura con escritura restringida por carpeta `{auth.uid()}/` (`<= 512 KB`, JPEG/WebP) y borrado por dueño o Administrador.
  - **Rate limit anti-spam en SQL (`supabase/migration_push_notifications.sql` + `schema.sql`):** triggers `BEFORE INSERT` que fuerzan `created_at = now()`, bloquean usuarios suspendidos y limitan inserciones por `user_id` en `alerts` (`3 / 10 min` Nivel 1, `10 / 10 min` Nivel 2+), `shifts` (`10 / hora`) y `directory_items` (`10 / hora`) salvo `admin`.
  - **Notificaciones Push FCM (`push_tokens`, `notification_preferences`, `push_dispatch_log`):** RLS estricto por `auth.uid()`, registro/baja de tokens únicamente mediante RPCs `SECURITY DEFINER` (`register_push_token` y `unregister_push_token`), autenticación de webhook con comparación constante `x-push-webhook-secret`, idempotencia en `push_dispatch_log` (purga a los 14 días) y verificación de rol/baneo/autor/franja horaria en servidor antes de emitir cada push.
- **Protección contra desbordamientos e inyecciones:**
  - **SQL Injection:** bloqueado porque todas las consultas pasan por el cliente parametrizado de Supabase / RPC tipados.
  - **Tamaños y formatos (`CHECK` en SQL):** límites de longitud en textos, coordenadas geográficas acotadas a Jujuy (`lat` `-24.6..-23.8`, `lng` `-65.7..-64.8`), y validación de fotos (`avatar_url`, `image_url`) hasta `220 KB` con esquema `https://` o `data:image/(jpeg|webp);base64,`. En cliente, `compressAvatarFile` rechaza archivos mayores a `8 MB`.
  - **API `/api/noticias` ([`api/noticias.js`](../api/noticias.js)):** validación anti-SSRF (`isSafePublicHttpUrl` bloquea `localhost`, IPs privadas y esquemas inseguros), descarga por stream acotada a ~48 KB (`readHtmlHeadBounded`), caché CDN (`s-maxage=1800`) + caché en memoria de 5 min y logging estructurado en errores `502`.
- **Cliente, red y recuperación:**
  - [`src/lib/supabase.js`](../src/lib/supabase.js): en producción (`import.meta.env.PROD`), ignora cualquier intento de sobreescribir la URL/key desde `localStorage` y usa `flowType: 'pkce'`.
  - [`vercel.json`](../vercel.json): cabeceras `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` restrictiva y `Content-Security-Policy` explícita (acotada al puente Capacitor + orígenes reales de Supabase, Open-Meteo, Nominatim, Cloudflare Turnstile y Google Fonts).
  - [`src/components/ErrorBoundary.jsx`](../src/components/ErrorBoundary.jsx) + [`src/lib/errorUtils.js`](../src/lib/errorUtils.js): pantalla de rescate con limpieza de caché local y registro acotado de errores críticos en `public.client_error_logs` (máx. 8 eventos por sesión, sin tokens, contraseñas ni GPS exacto).

---

## 2. Pendientes antes de abrir de Beta Cerrada a Público General

La app es segura para operar en **beta cerrada** con repartidores conocidos. Antes de difundir el link públicamente a cualquier persona, conviene cerrar estos puntos operativos contra **bots y spam automatizado**:

1. **Rate limit anti-spam en Supabase (SQL):** ✅ **Implementado en código (`migration_push_notifications.sql`)** — pendiente únicamente correr la migración en Supabase SQL Editor. *(Nota opcional a futuro: exigir `authenticated` o tope en `client_error_logs` si se detectara spam anónimo).*
2. **Anti-bots en registros (Supabase Auth):**
   - Activar **CAPTCHA (Cloudflare Turnstile)** desde el panel de Supabase en **Authentication → Attack Protection** para frenar registros masivos automatizados y proteger el cupo horario de correos.
3. **Rate Limiting en Vercel Firewall:**
   - Desde el panel de Vercel → **Firewall**, crear una regla de *Rate Limiting* sobre `/api/noticias` (ej. máx. 30 requests por minuto por IP) para evitar ráfagas repetidas desde una misma IP.

---

## 3. Manual Rápido de Emergencia y Mantenimiento

- **Ante un ataque de tráfico o ráfagas en la web:**
  1. Entrar a **Vercel Dashboard → `comuna_rider` → Firewall**.
  2. Activar **Attack Challenge Mode** (1 clic) para exigir verificación automática antes de servir la app.
- **Ante spam o abuso desde una cuenta de usuario:**
  1. Ir a **`/moderador`** → pestaña **Usuarios** → pulsar **Banear** (las políticas RLS y `enforce_profile_security` bloquean de inmediato toda escritura futura de esa cuenta).
  2. Borrar sus alertas desde **Moderador → Alertas** o publicaciones desde **Feria**.
- **Para revisar errores reportados en producción:**
  - En **Supabase → Table Editor / SQL Editor**, consultar `public.client_error_logs` ordenado por `created_at desc`.
- **Mantenimiento periódico de espacio (plan gratuito Supabase 500 MB):**
  - Ejecutar en **Supabase → SQL Editor** (o con cuenta Admin):
    ```sql
    select public.cleanup_expired_records();
    ```
    *(Elimina alertas temporales de >12 días, turnos vencidos de >14 días, avisos vencidos de >7 días y logs de errores de >30 días).*
- **Reversión de emergencia de políticas/triggers:**
  - Si alguna actualización futura en Supabase causara un bloqueo imprevisto en RLS/triggers sin pérdida de tablas ni datos, ejecutar [`supabase/rollback_hardening.sql`](../supabase/rollback_hardening.sql) en el SQL Editor y revisar luego el diagnóstico.
