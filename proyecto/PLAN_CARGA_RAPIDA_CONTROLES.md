# Design Doc: Carga Rápida de Controles (Puntos Frecuentes + Intérprete IA de WhatsApp) — Comuna Rider

> **Estado:** Propuesta técnica refinada tras auditoría Goldfish (lista para verificación final GO).  
> **Rama de diseño:** `docs/plan-carga-rapida-controles`  
> **Principio rector:** Maximizar la automatización con **pocos Administradores (1–2)**, manteniendo **supervisión y confirmación humana obligatoria** antes de publicar o bajar pines, sin bots externos de Telegram ni servidores 24/7.

---

## 1. Objetivo y Decisiones Cerradas

Eliminar la fatiga operativa de cargar controles policiales uno por uno cuando llegan reportes múltiples por grupos de WhatsApp, integrando una herramienta exclusiva de Administradores dentro de `/moderador` (heredada automáticamente por el futuro APK Android).

### Decisiones cerradas de producto
1. **Human-in-the-loop obligatorio:** La IA **nunca** publica ni borra alertas sola. Siempre genera una vista previa editable (con mini-mapa táctil) que el Admin revisa y confirma en un clic.
2. **Pocos Administradores y protección contra doble pegado / concurrencia:**
   - Si ya existe un control **visible y activo** en el mapa a `<= 120 m` (o en el mismo Punto Frecuente), la vista previa lo muestra **desmarcado por defecto** como **`🟡 Ya activo (hace X min)`**, ofreciendo marcar **"Confirmar 'Sigue ahí' (+1)"** en lugar de duplicar el pin.
   - Si otro Admin ya confirmó un lote con el mismo bloque de texto normalizado en los últimos **15 minutos**, la vista previa muestra una advertencia explícita (*"Otro Admin ya procesó este mismo mensaje hace X min"*). *(Nota: si dos Admins pegan el texto con segundos de diferencia mientras el primero aún no confirmó, el lock transaccional de la RPC impide igualmente cualquier duplicado al confirmar).*
   - **Doble defensa real contra race conditions:** `publish_control_batch` adquiere `pg_advisory_xact_lock(hashtext('comuna_rider:publish_control_batch'))` al iniciar la transacción, serializando lotes concurrentes y garantizando que dos Admins confirmando en el mismo segundo jamás creen pines duplicados.
3. **Detección de controles levantados (`clear`):** La IA también interpreta avisos tipo *"ya se fue / se levantó el control del puente / despejado"*, emparejándolos contra los controles actualmente visibles en el mapa y proponiendo quitarlos en la vista previa (requiere confirmación del Admin).
4. **Dos modos en la misma pantalla:**
   - **Modo Pegar WhatsApp (IA + fallback determinista):** Pega mensajes desordenados → sanitiza PII → interpreta controles nuevos, duplicados y levantados.
   - **Modo Puntos Frecuentes (1 toque, sin IA):** Lista de esquinas clásicas de Jujuy con checkboxes para publicar en 3 segundos sin depender de ningún servicio externo (con seed inicial opcional en la migración y CRUD en `/moderador`).
5. **Compatibilidad con el futuro APK + FCM:** Cada publicación por lote incluye `batchId` dentro de `alerts.extra` para que el futuro backend de push pueda emitir **una sola notificación agrupada** cuando el Admin cargue varios controles juntos.
6. **Excepción documental (Regla 1 de [`DESICIONES.md`](./DESICIONES.md)):** Al implementar esta fase se documentará en `DESICIONES.md` que Gemini API se utiliza únicamente como intérprete de texto sanitizado (sin PII) bajo demanda en servidor (Vercel) para `/moderador`, sin almacenar datos ni reemplazar Supabase.

---

## 2. Esquema de Base de Datos, RLS y RPC Atómica

Archivo de migración incremental: `supabase/migration_control_presets.sql` (y reflejado en `supabase/schema.sql`).

### 2.1 Función auxiliar SQL segura para `alerts.extra`
Dado que `public.alerts.extra` es `text` (`supabase/schema.sql:55`) y puede contener texto plano legacy no-JSON (`src/pages/MapaPage.jsx:380-390`), nunca se hace `extra::jsonb` directo:
- `public.try_parse_jsonb(p_raw text) RETURNS jsonb` (`IMMUTABLE`): si `p_raw` es nulo o no comienza con `{`, devuelve `'{}'::jsonb`; intenta `p_raw::jsonb` dentro de `BEGIN ... EXCEPTION WHEN others THEN RETURN '{}'::jsonb; END;`.

### 2.2 Definición unificada de "Control Visible y Activo" (SQL + API = `MapaPage.jsx`)
Para mantener 100% coherencia con `src/pages/MapaPage.jsx:1206-1209, 1282-1291, 1971-2007`:
- `category = 'gruas'`
- `created_at > now() - interval '12 hours'` *(acotado por `idx_alerts_category_created_at`; cubre controles extendidos más allá de 3h por votos "Sigue ahí")*
- `coalesce(badge, '') NOT IN ('🚩 Reporte Feria', '📢 Aviso Admin')`
- `coalesce(extra_json->>'subType', 'control') = 'control'` *(descarta automáticamente `'feria_report'` y `'admin_announcement'`)*
- `coalesce((extra_json->>'dismissVotes')::int, 0) < 2` *(excluye controles ocultados por 2 votos "Ya se fue")*
- `coalesce((extra_json->>'expiresAt')::bigint, (extract(epoch from created_at) * 1000)::bigint + 9000000) > (extract(epoch from now()) * 1000)::bigint`

### 2.3 Tablas nuevas

1. **`public.control_presets`** *(Puntos Frecuentes de controles en Jujuy)*
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `name text NOT NULL UNIQUE CHECK (char_length(trim(name)) BETWEEN 3 AND 90)` *(ej. `"Puente Lavalle"`)*
   - `aliases text[] NOT NULL DEFAULT '{}' CHECK (coalesce(cardinality(aliases), 0) <= 15)` *(apodos locales, ej. `{"el puente", "puente lavalle", "lavalle"}`)*
   - `zone text NOT NULL DEFAULT 'Centro y Barrios' CHECK (char_length(trim(zone)) BETWEEN 2 AND 60)` *(alineado a macrozonas reales de `MapaPage.jsx` y `PerfilPage.jsx`: `'Centro y Barrios'`, `'Alto Comedero'`, `'Palpalá'`)*
   - `lat double precision NOT NULL CHECK (lat BETWEEN -24.6 AND -23.8)`
   - `lng double precision NOT NULL CHECK (lng BETWEEN -65.7 AND -64.8)`
   - `usage_count integer NOT NULL DEFAULT 0 CHECK (usage_count >= 0)`
   - `is_active boolean NOT NULL DEFAULT true`
   - `created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()` *(mantenido por trigger `BEFORE UPDATE`)*
   - **Índices:** `idx_control_presets_active_usage (is_active, usage_count DESC)`.
   - **Seed inicial:** La migración puede incluir `ON CONFLICT (name) DO NOTHING` con 8–10 esquinas clásicas de Jujuy confirmadas por el Admin, editables desde `/moderador`.

2. **`public.control_import_logs`** *(anti-doble-pegado entre Admins + auditoría)*
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `admin_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
   - `admin_name text NOT NULL DEFAULT 'Administrador'`
   - `text_hash text NOT NULL CHECK (char_length(text_hash) = 64)` *(SHA-256 hex del texto normalizado y sanitizado)*
   - `batch_id uuid NOT NULL`
   - `created_count integer NOT NULL DEFAULT 0`
   - `confirmed_count integer NOT NULL DEFAULT 0`
   - `cleared_count integer NOT NULL DEFAULT 0`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - **Índices:** `idx_control_import_logs_hash_time (text_hash, created_at DESC)`.
   - Incluir purga de filas `> 30 días` en `public.cleanup_expired_records()`.

### 2.4 Políticas RLS
- **`control_presets`:** RLS habilitada. `SELECT / INSERT / UPDATE / DELETE` exclusivos para `public.current_user_is_admin() AND NOT public.current_user_is_banned()`.
- **`control_import_logs`:** RLS habilitada. `SELECT` exclusivo para `public.current_user_is_admin() AND NOT public.current_user_is_banned()`. **Sin política `INSERT` directa para clientes**: solo escribe la RPC `publish_control_batch` (`SECURITY DEFINER`).

### 2.5 RPC `public.publish_control_batch(p_items jsonb, p_text_hash text DEFAULT NULL) RETURNS jsonb`
- **Declaración segura:** `SECURITY DEFINER SET search_path = public`, con `REVOKE ALL ON FUNCTION public.publish_control_batch(jsonb, text) FROM PUBLIC;` y `GRANT EXECUTE ON FUNCTION public.publish_control_batch(jsonb, text) TO authenticated;`. *(Debe invocarse con sesión autenticada de Admin, nunca con `service_role`, para que `auth.uid()` y `current_user_is_admin()` pasen `trg_enforce_alert_update_security` sin fricción).*
- **Guardas iniciales:**
  1. Verifica `auth.uid() IS NOT NULL AND public.current_user_is_admin() AND NOT public.current_user_is_banned()`.
  2. Adquiere lock transaccional: `PERFORM pg_advisory_xact_lock(hashtext('comuna_rider:publish_control_batch'));`.
  3. Valida `jsonb_typeof(p_items) = 'array'` y `jsonb_array_length(p_items) BETWEEN 1 AND 15`.
  4. Lee `full_name` y `vehicle` del Admin desde `public.profiles` (`coalesce(nullif(trim(full_name), ''), 'Moderación')` y `coalesce(nullif(trim(vehicle), ''), 'Moto')`).
- **Contrato de cada elemento de `p_items`:**
  ```json
  {
    "action": "create | confirm | clear",
    "title": "Puente Lavalle",
    "note": "Control de tránsito y motos",
    "zone": "Centro y Barrios",
    "lat": -24.1912,
    "lng": -65.3014,
    "presetId": "uuid | null",
    "targetAlertId": "uuid | null",
    "saveAsPreset": false,
    "presetAliases": ["puente lavalle"]
  }
  ```
- **Reglas de ejecución por acción** *(formato compatible con `MapaPage.jsx:1867-1907` y columnas `NOT NULL` de `schema.sql:38-57`)*:
  - `v_new_expires_ms := (extract(epoch from now()) * 1000)::bigint + 9000000;` *(+2h 30m)*
  - **`action = 'create'`:**
    - Valida `lat BETWEEN -24.6 AND -23.8`, `lng BETWEEN -65.7 AND -64.8`, `title` (3–90 chars), `description := coalesce(nullif(trim(item.note), ''), 'Control policial reportado por Moderación.')`, `zone := coalesce(nullif(trim(item.zone), ''), 'Centro y Barrios')`.
    - Busca un control **visible y activo** (regla 2.2) a `<= 120 m` (Haversine en SQL):
      - **Si existe:** NO duplica; actualiza esa fila sumando `confirm_count = confirm_count + 1` y fusionando `extra` vía `try_parse_jsonb(extra) || jsonb_build_object('expiresAt', v_new_expires_ms, 'dismissVotes', 0)` (asegurando que siga visible) y suma `deduped`.
      - **Si no existe:** inserta en `public.alerts` (`user_id = auth.uid()`, `author_name`, `vehicle`, `type = 'critical'`, `category = 'gruas'`, `badge = '🚓 Control Policial • 2h 30m'`, `title`, `description`, `zone`, `lat`, `lng`, `confirm_count = 1`, `verified = true`, `extra = jsonb_build_object('subType', 'control', 'expiresAt', v_new_expires_ms, 'dismissVotes', 0, 'batchId', v_batch_id, 'presetId', item.presetId)::text`). Si `presetId` es válido, incrementa `control_presets.usage_count + 1`.
    - Si `saveAsPreset = true` y `presetId IS NULL`: inserta en `public.control_presets` con `ON CONFLICT (name) DO NOTHING` (evita fallo del lote si el nombre ya existe).
  - **`action = 'confirm'`:**
    - Sobre `targetAlertId` (verificando que sea control de `category = 'gruas'` y no reporte/aviso), actualiza `confirm_count = confirm_count + 1` y fusiona `extra` vía `try_parse_jsonb(extra) || jsonb_build_object('expiresAt', v_new_expires_ms, 'dismissVotes', 0)`.
  - **`action = 'clear'`:**
    - Elimina `targetAlertId` de `public.alerts` (validando `category = 'gruas'`, `badge NOT IN ('🚩 Reporte Feria', '📢 Aviso Admin')` y `coalesce(try_parse_jsonb(extra)->>'subType', 'control') = 'control'`).
- Si `p_text_hash` (64 chars hex) está presente, inserta el registro en `public.control_import_logs`.
- Devuelve `{ batchId, created, confirmed, deduped, cleared, presetsSaved }`.

---

## 3. Backend Serverless: `api/interpretar-controles.js` (Vercel)

### 3.1 Seguridad, PII, Límites y Presupuesto de Tiempo
- **Solo `POST`** (`405` para otros métodos) con cabecera `Cache-Control: no-store` y lectura acotada del body HTTP a `MAX_BODY_BYTES = 16 * 1024` (mismo patrón de `api/verify-turnstile.js:6,97-105`).
- **Variables de entorno en Serverless y `vite.config.js`:**
  - Supabase: `process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL` y `process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY` (documentar en `.env.example`).
  - IA (solo servidor, nunca `VITE_*`): `GEMINI_API_KEY` y opcional `GEMINI_MODEL` (default `gemini-2.5-flash`).
- **Autenticación estricta Admin:** Exige `Authorization: Bearer <supabase_access_token>`. Verifica el JWT contra `${SUPABASE_URL}/auth/v1/user` y consulta `public.profiles` con ese mismo JWT verificando `role === 'admin' && is_banned === false`. Caso contrario devuelve `401` / `403`.
- **Protección de PII (obligatoria antes de Gemini Free Tier):**
  - Antes de llamar a Gemini o calcular `textHash`, se ejecuta la función pura `redactWhatsAppPii(rawText)` que:
    1. Elimina encabezados de WhatsApp (`[14:32, 12/4/2026] +54 9 388 ...:` y `12/4/2026, 14:32 - Nombre:`).
    2. Reemplaza teléfonos (`+54...`, secuencias de 7+ dígitos), emails y DNIs por `[oculto]`.
  - `rawText` acotado a `10..2000` caracteres.
- **Presupuesto total de ejecución (evita `504` en Vercel):**
  - Configurar `"functions": { "api/interpretar-controles.js": { "maxDuration": 25 } }` en `vercel.json` (y en el código usar `deadlineMs = Date.now() + 20000` — o `8500` si corre con tope de 10s).
  - Timeout de **Gemini:** `6500 ms` (`AbortController`).
  - **Nominatim:** máx. **3 direcciones nuevas** por request, timeout `2500 ms` cada una, pausa `>= 1100 ms` entre consultas, `User-Agent: ComunaRiderJujuy/1.0 (+https://github.com/FredyDsd/comuna_rider)`, caché en memoria por dirección normalizada y normalización `"esq."`/`"esquina"` → `"y"`. Si el tiempo restante antes de `deadlineMs` es `< 3000 ms` o Nominatim responde `403`/`429`, aborta las búsquedas restantes y devuelve esos ítems en `needs_pin`.
- **Rate limit:** `Map` en memoria *best-effort* (`20 req/hora` por `admin_id`, aceptando su carácter efímero por instancia) complementado por el control de autenticación Admin y opcionalmente Vercel Firewall.

### 3.2 Flujo de interpretación y contrato JSON
1. Sanitiza `rawText` con `redactWhatsAppPii`, normaliza y calcula `textHash` (SHA-256 hex). Consulta `public.control_import_logs` (últimos 15 min) para devolver `recentDuplicateImport: { adminName, minutesAgo } | null`.
2. Carga `control_presets` activos y controles **visibles y activos** (regla 2.2: últimos 12h, `expiresAt > now`, `dismissVotes < 2`, `subType === 'control'`).
3. **Intérprete IA (Gemini Flash) anti prompt-injection:**
   - Usa un delimitador con nonce aleatorio por request (`<<<WA_${nonce}>>> ... <<<END_WA_${nonce}>>>`) para evitar escapes con etiquetas fijas, y `responseMimeType: "application/json"`.
   - Valida por **whitelist estricta** que todo `presetId` exista en los presets cargados y todo `matchedAlertId` exista en las alertas activas cargadas (descartando IDs inventados).
4. **Fallback determinista sin IA (`mode: 'preset_fallback'`):**
   - Si falta `GEMINI_API_KEY` o Gemini falla/timeout/JSON inválido, ejecuta el matcher determinista local (`src/lib/controlQuickLoaderUtils.js`) reutilizando `normalizePlaceText` de `src/lib/placeMatchUtils.js` sobre `name` + `aliases`, detectando palabras clave de levantamiento (*"se fue"*, *"se levantó"*, *"ya no está"*, *"despejado"*).
5. **Geocodificación y cruce espacial (`<= 120 m`):**
   - Reutiliza `calculateDistanceMeters` (`src/lib/placeMatchUtils.js`) contra los controles visibles y activos:
     - `ready_create` (`defaultSelected: true`)
     - `duplicate_active` (`defaultSelected: false`, con `matchedAlertId`, `matchedMinutesAgo`)
     - `ready_clear` (`defaultSelected: true`, emparejado por `matchedAlertId`, `presetId` o `<= 150 m`)
     - `needs_pin` (`defaultSelected: false`, `lat: null`, `lng: null`, requiere tocar el mini-mapa antes de marcarse).
6. **Contrato exacto de respuesta `200 OK`:**
   ```json
   {
     "mode": "gemini | preset_fallback",
     "textHash": "64-hex-sha256",
     "recentDuplicateImport": { "adminName": "Fredy", "minutesAgo": 4 },
     "items": [
       {
         "tempId": "item-1",
         "status": "ready_create | duplicate_active | ready_clear | needs_pin",
         "defaultSelected": true,
         "title": "Puente Lavalle",
         "note": "Control de motos",
         "zone": "Centro y Barrios",
         "lat": -24.1912,
         "lng": -65.3014,
         "presetId": "uuid | null",
         "matchedAlertId": "uuid | null",
         "matchedMinutesAgo": 12,
         "evidenceSnippet": "zorros en el puente lavalle",
         "confidence": "high | medium | low"
       }
     ]
   }
   ```

---

## 4. Integración en Frontend: Refactor Pro de `/moderador` (`ModeradorPage.jsx`)

En lugar de seguir cargando `src/pages/PerfilPage.jsx` (1.955 líneas) con una 5.ª pestaña apretada, se extrae el panel de moderación a su propia página lazy-loaded (`src/pages/ModeradorPage.jsx`), aliviando además el bundle de los cadetes comunes en `/perfil`.

### 4.1 Estructura del nuevo Panel de Control (`/moderador`)
1. **Semáforo superior (4 tarjetas compactas):**
   - `⏳ Solicitudes`: query dedicada e independiente sobre `profiles` (nunca derivada del listado paginado/buscado de `Comunidad`), excluyendo `role = 'admin'` y `verification_status IN ('approved', 'rejected')` (corrige el bug actual donde aprobar N2 con foto propia dejaba al usuario visible; se aplica el mismo fix de 2 líneas en `src/pages/DirectorioPage.jsx:203-218`).
   - `🚩 Reportes`: suma **Reportes de Feria** (`alerts` con `badge = '🚩 Reporte Feria'`) + **Reportes de Lugares** (`map_place_reports` con `status = 'open'`) en una sola bandeja.
   - `🚓 En vivo`: total de alertas **activas ahora mismo** (`SOS + Controles + Calles`), aplicando la vigencia real por tipo (alineada 1:1 con `MapaPage.jsx` y `sosUtils.js`, **sin** recortar `lluvia/obra` a 12 h):
     - **`SOS`** (`category = 'sos'` o `type = 'sos'`): vigencia por `parseSosAlertRow` (TTL default **90 min**).
     - **`Controles`** (`category = 'gruas'`, `subType = 'control'`): regla 2.2 (TTL default **2h 30m**, oculto con `dismissVotes >= 2`).
     - **`Calles — Lluvia/Corte`** (`category = 'lluvia'`, `subType !== 'obra'`): TTL default **5 h**, oculto con `dismissVotes >= 2`.
     - **`Calles — Obra`** (`category = 'lluvia'`, `subType === 'obra'`): TTL default **30 días**, oculto con **`dismissVotes >= 3`** (consultar `created_at > now() - interval '31 days'` para no ocultar obras vigentes).
   - `⚠️ Salud`: errores recientes de `client_error_logs` (últimas 24 h) + botón exclusivo **Super Admin** para ejecutar `cleanup_expired_records()` (endurecida a `public.current_user_is_super_admin()` en `migration_control_presets.sql`, mostrando en toast los contadores `deleted_alerts`, `deleted_shifts`, `deleted_announcements`, `deleted_logs`, `deleted_control_import_logs`).

2. **4 pestañas orientadas a tareas (tira horizontal limpia en móvil):**
   - **`Pendientes`** *(default)*:
     - **Solicitudes de Cadete/Foto** (Lightbox + WhatsApp + Aprobar N2 / Aprobar Feria / Rechazar).
     - **Reportes de Feria** (parseando `extra`: `itemId`, `itemTitle`, `itemPrice`, `sellerName`; **Descartar** = `DELETE alerts` por `id`; **Borrar publicación** con confirmación = `DELETE directory_items` por `itemId` si no es `seed-`/`local-` + `DELETE alerts` por `id`).
     - **Reportes de Lugares** (mismas acciones actuales + `Ver en mapa`).
   - **`Controles`**:
     - Arriba: **`QuickControlLoader.jsx`** (Pegar WhatsApp con IA + Puntos Frecuentes en 1 toque), recibiendo callback `onBatchPublished` para refrescar de inmediato la lista de alertas activas y el KPI `🚓 En vivo`.
     - Abajo: **solo alertas activas en vivo** (reglas de vigencia 4.1) con filtros (`Todas`, `SOS`, `Controles`, `Calles`), botón **`Ver en mapa`** usando `navigate('/', { state: { focusCoords: [lat, lng], focusLayer, focusPlaceId: alert.id } })` (`focusLayer` en `'sos' | 'controles' | 'calles'`), y borrado con confirmación.
   - **`Comunidad`**:
     - **Buscador server-side en Supabase** (debounce ~300 ms, paginación de 50 en 50 + botón *"Cargar más"*): sanitiza caracteres especiales de PostgREST (`, ( ) * % _ \`) antes de armar `.or('full_name.ilike.%q%,email.ilike.%q%,whatsapp.ilike.%q%,zone.ilike.%q%')` para evitar `400 Bad Request` al pegar números como `(388) 412-3456`.
     - **Filtros rápidos server-side:** `Todos`, `Admins` (`role = 'admin'`), `Baneados` (`is_banned = true`), y `Sin foto` (`avatar_url.is.null,avatar_url.eq.,avatar_url.ilike.%photo-1534528741775-53994a69daeb%`, alineado a `DEFAULT_AVATAR_URL` y `hasCustomProfilePhoto`).
     - **Confirmación obligatoria** antes de **Banear/Desbanear** o **Cambiar rol**.
     - **Avisos Oficiales:** publicar/borrar avisos reutilizando el mismo helper compartido con `NoticiasPage.jsx` (`public.announcements` con fallback automático a `public.alerts` `badge = '📢 Aviso Admin'`).
   - **`Lugares`**: Catálogo completo de Gomerías, Negocios y Clientes (`Sin verificar`, zoom de foto, verificar/borrar).

### 4.2 Archivos nuevos y modificados

| Archivo | Cambio concreto |
| :--- | :--- |
| `src/pages/ModeradorPage.jsx` *(nuevo)* | Nueva página exclusiva de `/moderador` (lazy-loaded en `src/App.jsx`) con Semáforo superior, 4 pestañas (`Pendientes`, `Controles`, `Comunidad`, `Lugares`), query independiente de `Solicitudes`, búsqueda server-side sanitizada + paginada de usuarios, Reportes de Feria + Lugares unificados, alertas activas por tipo con `Ver en mapa`, confirmaciones en acciones destructivas, vista de `client_error_logs` y botón Super Admin de `cleanup_expired_records()`. |
| `src/pages/PerfilPage.jsx` + `src/App.jsx` | Retirar la vista de moderación, los Lightboxes admin (`expandedPhotoUser`, `expandedPlacePhoto`) y sus imports sin uso de `PerfilPage.jsx` (conservando `location.state?.highlightPhotoUpload`). En `App.jsx`, apuntar `/moderador` a `<ModeradorPage />` dentro de `<AdminOnlyRoute>`. |
| `src/pages/DirectorioPage.jsx` | Aplicar el mismo fix de 2 líneas en `pendingRequests` (`DirectorioPage.jsx:203-218`) excluyendo `verification_status === 'approved'`. |
| `src/lib/announcementsUtils.js` *(nuevo)* | Helper compartido entre `NoticiasPage.jsx` y `ModeradorPage.jsx` para listar/publicar/borrar Avisos Oficiales (`public.announcements` + fallback `public.alerts`). |
| `src/lib/placeMatchUtils.js` | Reutilizar sin duplicar `calculateDistanceMeters` y `normalizePlaceText`. |
| `src/lib/controlQuickLoaderUtils.js` *(nuevo)* | `redactWhatsAppPii`, sanitización PostgREST para buscador de `Comunidad`, normalización/hash de texto, validación de bounding box Jujuy, matcher determinista de `control_presets` (fallback sin IA) y sanitización/whitelist de respuestas de la IA. |
| `src/components/QuickControlLoader.jsx` *(nuevo)* | Montado en la pestaña **`Controles`** de `ModeradorPage.jsx` con callback `onBatchPublished`. Interfaz móvil con 2 sub-modos: **Pegar WhatsApp (IA)** (textarea máx. 2000 chars + aviso *"Evitá pegar teléfonos, patentes o datos personales"*, banner de mensaje ya procesado, tarjetas editables `🟢 Nuevo`, `🟡 Ya activo`, `🔴 Levantado`, `🟠 Ubicar en mapa`, mini-mapa Leaflet con **toque para ubicar/mover pin** —y botón de mapa ampliado—, tilde *"Guardar como Punto Frecuente"*) y **Puntos Frecuentes (1 toque)** (checkboxes rápidos + CRUD de presets y apodos). Botón único `"Aplicar cambios"` con bloqueo anti-doble-clic invocando `publish_control_batch`. |
| `api/interpretar-controles.js` *(nuevo)* + `vite.config.js` | Endpoint Serverless en Vercel + middleware dev local equivalente para `npm run dev`. |
| `vercel.json` | Agregar `"functions": { "api/interpretar-controles.js": { "maxDuration": 25 } }`. |
| `supabase/migration_control_presets.sql` *(nuevo)* + `supabase/schema.sql` | `try_parse_jsonb`, `control_presets`, `control_import_logs`, RLS, `publish_control_batch` (`SECURITY DEFINER` + advisory lock + `GRANT EXECUTE` + `left(..., 1200)` en `description`), purga de `control_import_logs > 30 días` y endurecimiento de `cleanup_expired_records()` a `current_user_is_super_admin()`. |
| `.env.example` + `package.json` | Documentar `GEMINI_API_KEY`, `GEMINI_MODEL` y variables Supabase server; actualizar `"test"` a `"node --test tests"` (portable en Linux/Windows). |

---

## 5. Plan de Pruebas y Criterios de Aceptación

### 5.1 Pruebas automatizadas (`tests/controlQuickLoader.test.mjs`)
1. **`redactWhatsAppPii` y `textHash`:** elimina encabezados de WhatsApp, teléfonos, emails y DNIs; textos equivalentes generan el mismo SHA-256.
2. **Sanitización PostgREST:** buscar `(388) 412-3456, test*` no rompe `.or(...ilike...)`.
3. **Matcher determinista fallback (sin IA):** reconoce apodos con/sin tildes y frases de levantamiento (*"ya se levantó el puente"*).
4. **Cruce espacial y visibilidad:** ignora controles con `expiresAt <= now` o `dismissVotes >= 2`; detecta duplicados `<= 120 m` incluso si el control superó las 3h por votos *"Sigue ahí"*; preserva obras activas de hasta 30 días (`dismissVotes < 3`).
5. **Resiliencia y seguridad:** rechaza coordenadas fuera de Jujuy (`needs_pin`), descarta `presetId`/`matchedAlertId` inventados por la IA y soporta JSON malformado o intentos de prompt-injection con etiquetas cerradas.

### 5.2 Pruebas E2E manuales (pre-producción)
1. **Refactor `/moderador`:** Verificar que `/perfil` ya no carga código de moderación; aprobar un cadete con foto propia en `Aprobar N2` lo quita inmediatamente de `Pendientes` y de `/directorio`; reportes de Feria + Lugares aparecen unificados y se pueden descartar/borrar; `Banear`, cambiar rol y `Borrar alerta` piden confirmación; `Controles` muestra solo alertas activas (incluyendo obras vigentes > 12 h) con `Ver en mapa`; buscar `(388) ...` y filtrar `Sin foto` en `Comunidad` funcionan sin error; `cleanup_expired_records()` solo accesible para Super Admin.
2. **Lote mixto desde WhatsApp:** Pegar mensaje real con 2 puntos frecuentes + 1 calle nueva → verificar vista previa en mini-mapa → tocar mapa para ajustar pin → marcar *"Guardar como Punto Frecuente"* → confirmar → ver los 3 controles en `/` con `🚓 Control Policial • 2h 30m` y refresco inmediato en `Controles`.
3. **Doble pegado entre 2 Admins:** Admin B pega el mismo mensaje 2 min después → banner de aviso + los 3 controles salen como `🟡 Ya activo` desmarcados por defecto → sin duplicados.
4. **Race condition simultánea:** Dos Admins confirman el mismo control al mismo tiempo → `pg_advisory_xact_lock` serializa y crea 1 solo pin (el segundo queda `deduped: 1` con `expiresAt` renovado y `dismissVotes = 0`).
5. **Control levantado (`clear`):** Pegar *"ya se fueron del puente lavalle"* → vista previa sugiere `🔴 Levantado` → Admin confirma → pin desaparece del mapa.
6. **Fallback sin IA y límites de Nominatim:** Simular fallo de Gemini → entra `preset_fallback` sin bloquear; simular >3 direcciones nuevas o `429` de Nominatim → caen en `needs_pin` sin `504`.
7. **Seguridad:** Usuario Nivel 2 intenta llamar a `POST /api/interpretar-controles` o `rpc('publish_control_batch')` → `403` / error de permisos.
8. **Verificación de build:** `npm test` y `npm run build` en verde.
