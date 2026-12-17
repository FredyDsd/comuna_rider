-- ============================================================================
-- COMUNA RIDER JUJUY — ESQUEMA SQL CANÓNICO ENDURECIDO Y RLS (SUPABASE)
-- Para BD ya existente, ejecutar: supabase/migration_hardening.sql
-- ============================================================================

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. TABLA: profiles
-- ============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text not null default 'Vecino Jujuy',
  role text not null default 'ciudadano'
    check (role in ('ciudadano', 'visitante', 'cadete_verificado', 'cadete_emprendedor', 'admin')),
  whatsapp text,
  verification_status text not null default 'none'
    check (verification_status in ('none', 'pending', 'approved', 'rejected')),
  verification_requested_at timestamptz,
  vehicle text not null default 'Moto'
    check (vehicle in ('Moto', 'Bici')),
  zone text not null default 'Centro',
  status text not null default 'online'
    check (status in ('online', 'paused')),
  score integer not null default 98,
  is_banned boolean not null default false,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- ============================================================================
-- 2. TABLA: alerts
-- ============================================================================
create table if not exists public.alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null default 'Cadete Verificado',
  vehicle text not null default 'Moto',
  type text not null default 'critical'
    check (type in ('critical', 'warning', 'weather', 'security', 'sos')),
  category text not null default 'gruas'
    check (category in ('gruas', 'lluvia', 'cuponeros', 'gomeria', 'sos')),
  badge text not null default 'Crítica • Control Policial',
  title text not null,
  description text not null,
  zone text not null default 'Centro',
  lat double precision default -24.1858,
  lng double precision default -65.2995,
  confirm_count integer not null default 1,
  verified boolean not null default true,
  extra text,
  created_at timestamptz not null default now()
);

alter table public.alerts enable row level security;

-- ============================================================================
-- 3. TABLA: shifts
-- ============================================================================
create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  cadete_name text not null,
  cadete_score text not null default 'Score 98% • Cadete Verificado',
  avatar_url text,
  day_id text not null default 'vie24',
  type text not null default 'suelto'
    check (type in ('suelto', 'permuto', 'urgente')),
  type_badge text not null default 'Suelto / Cedo libre',
  time_range text not null,
  period text not null default '(Turno Jujuy)',
  zone text not null default 'Centro',
  detail text not null default '• San Salvador de Jujuy',
  high_demand boolean not null default false,
  taken_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.shifts enable row level security;

-- ============================================================================
-- 4. TABLA: directory_items
-- ============================================================================
create table if not exists public.directory_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  section text not null default 'servicios'
    check (section in ('servicios', 'locales', 'feria')),
  category text not null default 'gomerias'
    check (category in ('gomerias', 'mecanica', 'locales', 'feria')),
  title text not null,
  subtitle text,
  badge text,
  address text,
  zone text not null default 'Centro',
  distance text,
  discount text,
  phone text,
  whatsapp text,
  price text,
  seller_name text,
  seller_verified boolean not null default false,
  image_url text,
  icon text not null default 'tire_repair',
  created_at timestamptz not null default now()
);

alter table public.directory_items enable row level security;

-- ============================================================================
-- 5. TABLA: announcements
-- ============================================================================
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null default 'Administración',
  title text not null,
  body text not null,
  priority text not null default 'info'
    check (priority in ('info', 'importante', 'urgente')),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.announcements enable row level security;

-- ============================================================================
-- 6. TABLA: client_error_logs (Monitoreo liviano de beta / producción)
-- ============================================================================
create table if not exists public.client_error_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  scope text not null,
  message text not null,
  route text,
  meta text,
  created_at timestamptz not null default now()
);

alter table public.client_error_logs enable row level security;

-- ============================================================================
-- 6b. TABLAS PERMANENTES: map_places, map_place_notes y map_place_reports
-- ============================================================================
create table if not exists public.map_places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  author_name text not null default 'Cadete Verificado',
  place_type text not null
    check (place_type in ('gomeria', 'negocio', 'cliente')),
  title text not null,
  description text not null default '',
  tag text,
  phone text,
  hours text,
  address text,
  image_url text,
  zone text not null default 'Centro y Barrios',
  lat double precision not null,
  lng double precision not null,
  reports_count integer not null default 1,
  verified boolean not null default false,
  verified_by_admin boolean not null default false,
  legacy_alert_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.map_place_notes (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.map_places(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  author_name text not null default 'Cadete Verificado',
  note text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.map_place_reports (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.map_places(id) on delete cascade,
  note_id uuid references public.map_place_notes(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reporter_name text not null default 'Usuario',
  reason text not null
    check (reason in ('cerrado', 'ubicacion_erronea', 'datos_personales', 'duplicado', 'contenido_indebido', 'otro')),
  details text not null default ''
    check (char_length(details) <= 400),
  status text not null default 'open'
    check (status in ('open', 'resolved', 'dismissed')),
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.map_places enable row level security;
alter table public.map_place_notes enable row level security;
alter table public.map_place_reports enable row level security;

-- ============================================================================
-- 6c. TABLAS DE CARGA RÁPIDA DE CONTROLES: control_presets y control_import_logs
-- ============================================================================
create table if not exists public.control_presets (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(trim(name)) between 3 and 90),
  aliases text[] not null default '{}' check (coalesce(cardinality(aliases), 0) <= 15),
  zone text not null default 'Centro y Barrios' check (char_length(trim(zone)) between 2 and 60),
  lat double precision not null check (lat between -24.6 and -23.8),
  lng double precision not null check (lng between -65.7 and -64.8),
  usage_count integer not null default 0 check (usage_count >= 0),
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.control_presets enable row level security;

create table if not exists public.control_import_logs (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete cascade,
  admin_name text not null default 'Administrador',
  text_hash text not null check (char_length(text_hash) = 64),
  batch_id uuid not null,
  created_count integer not null default 0,
  confirmed_count integer not null default 0,
  cleared_count integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.control_import_logs enable row level security;

create index if not exists idx_control_presets_active_usage
  on public.control_presets (is_active, usage_count desc);

create index if not exists idx_control_import_logs_hash_time
  on public.control_import_logs (text_hash, created_at desc);

create or replace function public.try_parse_jsonb(p_raw text)
returns jsonb
language plpgsql
immutable
as $$
begin
  if p_raw is null or left(ltrim(p_raw), 1) <> '{' then
    return '{}'::jsonb;
  end if;
  return p_raw::jsonb;
exception when others then
  return '{}'::jsonb;
end;
$$;

create or replace function public.touch_control_presets_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_touch_control_presets_updated_at on public.control_presets;
create trigger trg_touch_control_presets_updated_at
  before update on public.control_presets
  for each row execute procedure public.touch_control_presets_updated_at();

-- ============================================================================
-- 6d. TABLAS DE NOTIFICACIONES PUSH (FCM): push_tokens, notification_preferences y push_dispatch_log
-- ============================================================================
create table if not exists public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  fcm_token text not null unique check (char_length(fcm_token) between 20 and 512),
  platform text not null default 'android' check (platform in ('android')),
  app_version_code integer not null default 1 check (app_version_code >= 1),
  is_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.push_tokens enable row level security;

create index if not exists idx_push_tokens_user_active
  on public.push_tokens (user_id)
  where is_active = true;

create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  sos_enabled boolean not null default true,
  controles_enabled boolean not null default true,
  announcements_enabled boolean not null default true,
  shifts_enabled boolean not null default true,
  feria_enabled boolean not null default true,
  quiet_hours_enabled boolean not null default true,
  active_from_hour smallint not null default 8 check (active_from_hour between 0 and 23),
  active_to_hour smallint not null default 1 check (active_to_hour between 0 and 23),
  sos_ignore_quiet_hours boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;

create or replace function public.touch_notification_preferences_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_touch_notification_preferences_updated_at on public.notification_preferences;
create trigger trg_touch_notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute procedure public.touch_notification_preferences_updated_at();

create table if not exists public.push_dispatch_log (
  dedupe_key text primary key,
  event_type text not null,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.push_dispatch_log enable row level security;

create index if not exists idx_push_dispatch_log_created_at
  on public.push_dispatch_log (created_at desc);

-- ============================================================================
-- 7. FUNCIONES AUXILIARES SECURITY DEFINER (Evitan recursión infinita en RLS)
-- ============================================================================
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.role
  from public.profiles p
  where p.id = auth.uid()
  limit 1;
$$;

create or replace function public.current_user_is_banned()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select p.is_banned
    from public.profiles p
    where p.id = auth.uid()
    limit 1
  ), false);
$$;

create or replace function public.current_user_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_banned = false
      and p.role = 'admin'
  );
$$;

create or replace function public.current_user_is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_banned = false
      and p.role = 'admin'
      and (
        lower(coalesce(p.email, '')) = 'mfdiony@gmail.com'
        or p.score = 100
      )
  );
$$;

create or replace function public.current_user_is_cadete()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_banned = false
      and p.role in ('cadete_verificado', 'cadete_emprendedor', 'admin')
  );
$$;

create or replace function public.get_shift_contacts(target_ids uuid[])
returns table (id uuid, whatsapp text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.current_user_is_cadete() then
    return;
  end if;

  return query
  select p.id, p.whatsapp
  from public.profiles p
  where p.id = any(target_ids)
    and p.is_banned = false
    and p.whatsapp is not null
    and length(trim(p.whatsapp)) > 0;
end;
$$;

create or replace function public.map_place_has_third_party_notes(
  target_place_id uuid,
  owner_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.map_place_notes n
    where n.place_id = target_place_id
      and (owner_id is null or n.user_id is distinct from owner_id)
  );
$$;

grant execute on function public.current_user_role() to anon, authenticated;
grant execute on function public.current_user_is_banned() to anon, authenticated;
grant execute on function public.current_user_is_admin() to anon, authenticated;
grant execute on function public.current_user_is_super_admin() to anon, authenticated;
grant execute on function public.current_user_is_cadete() to anon, authenticated;
grant execute on function public.map_place_has_third_party_notes(uuid, uuid) to authenticated;
grant execute on function public.get_shift_contacts(uuid[]) to authenticated;

-- ============================================================================
-- 8. POLÍTICAS RLS ENDURECIDAS
-- ============================================================================

-- PROFILES
drop policy if exists "Perfiles visibles para todos" on public.profiles;
drop policy if exists "Usuario o admin ve perfiles" on public.profiles;
create policy "Usuario o admin ve perfiles"
  on public.profiles for select
  to authenticated
  using (
    auth.uid() = id
    or public.current_user_is_admin()
  );

drop policy if exists "Usuario puede crear su propio perfil" on public.profiles;
create policy "Usuario puede crear su propio perfil"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Usuario o admin puede actualizar perfil" on public.profiles;
create policy "Usuario o admin puede actualizar perfil"
  on public.profiles for update
  to authenticated
  using (
    (auth.uid() = id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  )
  with check (
    (auth.uid() = id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  );

-- ALERTS
drop policy if exists "Alertas visibles para todos (incluyendo visitantes)" on public.alerts;
drop policy if exists "Mapa público visible para visitantes y ciudadanos" on public.alerts;
create policy "Mapa público visible para visitantes y ciudadanos"
  on public.alerts for select
  using (
    category in ('gruas', 'lluvia', 'gomeria')
    and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
  );

drop policy if exists "Alertas Nivel 2+ visibles para cadetes" on public.alerts;
create policy "Alertas Nivel 2+ visibles para cadetes"
  on public.alerts for select
  to authenticated
  using (
    public.current_user_is_cadete()
    and coalesce(badge, '') <> '🚩 Reporte Feria'
  );

drop policy if exists "Reportes y alertas visibles para admin" on public.alerts;
create policy "Reportes y alertas visibles para admin"
  on public.alerts for select
  to authenticated
  using (public.current_user_is_admin());

drop policy if exists "Solo cadetes verificados crean alertas" on public.alerts;
drop policy if exists "Usuarios registrados no baneados crean alertas" on public.alerts;
create policy "Usuarios registrados no baneados crean alertas"
  on public.alerts for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and not public.current_user_is_banned()
    and (
      (coalesce(badge, '') = '📢 Aviso Admin' and public.current_user_is_admin())
      or (
        coalesce(badge, '') <> '📢 Aviso Admin'
        and (
          (
            category = 'gruas'
            and type <> 'sos'
            and coalesce(badge, '') <> '🚩 Reporte Feria'
          )
          or (
            (category in ('lluvia', 'sos', 'cuponeros', 'gomeria') or type = 'sos' or coalesce(badge, '') = '🚩 Reporte Feria')
            and public.current_user_is_cadete()
          )
        )
      )
    )
  );

drop policy if exists "Cadetes registrados pueden actualizar confirmaciones" on public.alerts;
create policy "Cadetes registrados pueden actualizar confirmaciones"
  on public.alerts for update
  to authenticated
  using (
    not public.current_user_is_banned()
    and (
      (
        category = 'gruas'
        and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
      )
      or public.current_user_is_cadete()
    )
  )
  with check (
    not public.current_user_is_banned()
    and (
      (
        category = 'gruas'
        and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
      )
      or public.current_user_is_cadete()
    )
  );

drop policy if exists "Autor o admin puede borrar alerta" on public.alerts;
create policy "Autor o admin puede borrar alerta"
  on public.alerts for delete
  to authenticated
  using (
    public.current_user_is_admin()
    or (
      auth.uid() = user_id
      and not public.current_user_is_banned()
      and category not in ('gomeria', 'cuponeros')
      and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
      and (
        category = 'gruas'
        or (category in ('lluvia', 'sos') and public.current_user_is_cadete())
      )
    )
  );

-- SHIFTS
drop policy if exists "Turnos visibles para todos" on public.shifts;
drop policy if exists "Cadetes verificados ven turnos" on public.shifts;
create policy "Cadetes verificados ven turnos"
  on public.shifts for select
  to authenticated
  using (public.current_user_is_cadete());

drop policy if exists "Solo cadetes verificados publican turnos" on public.shifts;
create policy "Solo cadetes verificados publican turnos"
  on public.shifts for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and public.current_user_is_cadete()
    and (
      public.current_user_is_admin()
      or exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.verification_status = 'approved'
          and p.avatar_url is not null
          and p.avatar_url not like '%photo-1534528741775-53994a69daeb%'
      )
    )
  );

drop policy if exists "Cadetes verificados pueden tomar o actualizar turnos" on public.shifts;
drop policy if exists "Autor o admin actualiza turno" on public.shifts;
create policy "Autor o admin actualiza turno"
  on public.shifts for update
  to authenticated
  using (
    (auth.uid() = user_id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  )
  with check (
    (auth.uid() = user_id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  );

drop policy if exists "Autor o admin puede borrar turno" on public.shifts;
create policy "Autor o admin puede borrar turno"
  on public.shifts for delete
  to authenticated
  using (
    (auth.uid() = user_id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  );

-- DIRECTORY_ITEMS
drop policy if exists "Directorio y mercado visible para todos" on public.directory_items;
drop policy if exists "Cadetes verificados ven feria" on public.directory_items;
create policy "Cadetes verificados ven feria"
  on public.directory_items for select
  to authenticated
  using (public.current_user_is_cadete());

drop policy if exists "Cadete Emprendedor o Admin publica en Mercado" on public.directory_items;
create policy "Cadete Emprendedor o Admin publica en Mercado"
  on public.directory_items for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and not public.current_user_is_banned()
    and (
      public.current_user_is_admin()
      or (
        public.current_user_role() = 'cadete_emprendedor'
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid()
            and p.verification_status = 'approved'
        )
      )
    )
  );

drop policy if exists "Autor o admin actualiza item de directorio" on public.directory_items;
create policy "Autor o admin actualiza item de directorio"
  on public.directory_items for update
  to authenticated
  using (
    (auth.uid() = user_id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  )
  with check (
    (auth.uid() = user_id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  );

drop policy if exists "Autor o admin borra item de directorio" on public.directory_items;
create policy "Autor o admin borra item de directorio"
  on public.directory_items for delete
  to authenticated
  using (
    (auth.uid() = user_id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  );

-- ANNOUNCEMENTS
drop policy if exists "Cadetes verificados leen avisos oficiales" on public.announcements;
create policy "Cadetes verificados leen avisos oficiales"
  on public.announcements for select
  to authenticated
  using (public.current_user_is_cadete());

drop policy if exists "Solo admin publica avisos oficiales" on public.announcements;
create policy "Solo admin publica avisos oficiales"
  on public.announcements for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and public.current_user_is_admin()
  );

drop policy if exists "Solo admin actualiza avisos oficiales" on public.announcements;
create policy "Solo admin actualiza avisos oficiales"
  on public.announcements for update
  to authenticated
  using (public.current_user_is_admin())
  with check (public.current_user_is_admin());

drop policy if exists "Solo admin borra avisos oficiales" on public.announcements;
create policy "Solo admin borra avisos oficiales"
  on public.announcements for delete
  to authenticated
  using (public.current_user_is_admin());

-- CLIENT_ERROR_LOGS
drop policy if exists "Cualquiera registra error cliente acotado" on public.client_error_logs;
create policy "Cualquiera registra error cliente acotado"
  on public.client_error_logs for insert
  to anon, authenticated
  with check (
    (user_id is null or user_id = auth.uid())
    and char_length(scope) between 1 and 60
    and char_length(message) between 1 and 500
    and (route is null or char_length(route) <= 120)
    and (meta is null or char_length(meta) <= 1000)
  );

drop policy if exists "Solo admin lee errores cliente" on public.client_error_logs;
create policy "Solo admin lee errores cliente"
  on public.client_error_logs for select
  to authenticated
  using (public.current_user_is_admin());

drop policy if exists "Solo admin borra errores cliente" on public.client_error_logs;
create policy "Solo admin borra errores cliente"
  on public.client_error_logs for delete
  to authenticated
  using (public.current_user_is_admin());

-- MAP_PLACES
drop policy if exists "Gomerías del mapa visibles para todos" on public.map_places;
create policy "Gomerías del mapa visibles para todos"
  on public.map_places for select
  using (place_type = 'gomeria');

drop policy if exists "Negocios y clientes visibles para cadetes" on public.map_places;
create policy "Negocios y clientes visibles para cadetes"
  on public.map_places for select
  to authenticated
  using (
    place_type in ('negocio', 'cliente')
    and public.current_user_is_cadete()
  );

drop policy if exists "Admin ve todos los lugares del mapa" on public.map_places;
create policy "Admin ve todos los lugares del mapa"
  on public.map_places for select
  to authenticated
  using (public.current_user_is_admin());

drop policy if exists "Usuarios no baneados crean lugares según nivel" on public.map_places;
create policy "Usuarios no baneados crean lugares según nivel"
  on public.map_places for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and not public.current_user_is_banned()
    and public.current_user_is_cadete()
    and place_type in ('gomeria', 'negocio', 'cliente')
  );

drop policy if exists "Cadetes completan teléfono o autor y admin editan" on public.map_places;
drop policy if exists "Autor edita dentro de 15 min o admin edita" on public.map_places;
drop policy if exists "Autor edita en 15 min sin notas ajenas o admin edita" on public.map_places;
create policy "Autor edita en 15 min sin notas ajenas o admin edita"
  on public.map_places for update
  to authenticated
  using (
    public.current_user_is_admin()
    or (
      auth.uid() = user_id
      and not public.current_user_is_banned()
      and public.current_user_is_cadete()
      and created_at >= now() - interval '15 minutes'
      and not public.map_place_has_third_party_notes(id, user_id)
    )
  )
  with check (
    public.current_user_is_admin()
    or (
      auth.uid() = user_id
      and not public.current_user_is_banned()
      and public.current_user_is_cadete()
      and created_at >= now() - interval '15 minutes'
      and not public.map_place_has_third_party_notes(id, user_id)
    )
  );

drop policy if exists "Solo admin borra lugares permanentes" on public.map_places;
drop policy if exists "Autor borra negocio en 15 min o admin borra" on public.map_places;
drop policy if exists "Autor borra en 15 min sin notas ajenas o admin borra" on public.map_places;
create policy "Autor borra en 15 min sin notas ajenas o admin borra"
  on public.map_places for delete
  to authenticated
  using (
    public.current_user_is_admin()
    or (
      auth.uid() = user_id
      and not public.current_user_is_banned()
      and public.current_user_is_cadete()
      and created_at >= now() - interval '15 minutes'
      and not public.map_place_has_third_party_notes(id, user_id)
    )
  );

-- MAP_PLACE_NOTES
drop policy if exists "Cadetes y admin ven historial de lugares" on public.map_place_notes;
create policy "Cadetes y admin ven historial de lugares"
  on public.map_place_notes for select
  to authenticated
  using (
    public.current_user_is_cadete()
    or public.current_user_is_admin()
  );

drop policy if exists "Cadetes no baneados suman notas al historial" on public.map_place_notes;
create policy "Cadetes no baneados suman notas al historial"
  on public.map_place_notes for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and not public.current_user_is_banned()
    and public.current_user_is_cadete()
    and exists (select 1 from public.map_places p where p.id = place_id)
  );

drop policy if exists "Autor o admin borra nota de historial" on public.map_place_notes;
create policy "Autor o admin borra nota de historial"
  on public.map_place_notes for delete
  to authenticated
  using (
    (auth.uid() = user_id and not public.current_user_is_banned())
    or public.current_user_is_admin()
  );

-- MAP_PLACE_REPORTS
drop policy if exists "Admin o autor lee reportes de lugares" on public.map_place_reports;
create policy "Admin o autor lee reportes de lugares"
  on public.map_place_reports for select
  to authenticated
  using (
    public.current_user_is_admin()
    or auth.uid() = reporter_id
  );

drop policy if exists "Usuarios habilitados reportan lugares o notas" on public.map_place_reports;
create policy "Usuarios habilitados reportan lugares o notas"
  on public.map_place_reports for insert
  to authenticated
  with check (
    auth.uid() = reporter_id
    and not public.current_user_is_banned()
    and public.current_user_is_cadete()
    and (
      (
        note_id is null
        and exists (
          select 1 from public.map_places p
          where p.id = place_id
            and p.place_type in ('gomeria', 'negocio', 'cliente')
        )
      )
      or (
        note_id is not null
        and exists (
          select 1 from public.map_place_notes n
          where n.id = note_id
            and n.place_id = place_id
        )
      )
    )
  );

drop policy if exists "Solo admin actualiza reportes de lugares" on public.map_place_reports;
create policy "Solo admin actualiza reportes de lugares"
  on public.map_place_reports for update
  to authenticated
  using (public.current_user_is_admin())
  with check (public.current_user_is_admin());

drop policy if exists "Solo admin borra reportes de lugares" on public.map_place_reports;
create policy "Solo admin borra reportes de lugares"
  on public.map_place_reports for delete
  to authenticated
  using (public.current_user_is_admin());

-- CONTROL_PRESETS & CONTROL_IMPORT_LOGS
drop policy if exists "Admin lee presets de controles" on public.control_presets;
create policy "Admin lee presets de controles"
  on public.control_presets for select
  to authenticated
  using (public.current_user_is_admin() and not public.current_user_is_banned());

drop policy if exists "Admin crea presets de controles" on public.control_presets;
create policy "Admin crea presets de controles"
  on public.control_presets for insert
  to authenticated
  with check (public.current_user_is_admin() and not public.current_user_is_banned());

drop policy if exists "Admin edita presets de controles" on public.control_presets;
create policy "Admin edita presets de controles"
  on public.control_presets for update
  to authenticated
  using (public.current_user_is_admin() and not public.current_user_is_banned())
  with check (public.current_user_is_admin() and not public.current_user_is_banned());

drop policy if exists "Admin borra presets de controles" on public.control_presets;
create policy "Admin borra presets de controles"
  on public.control_presets for delete
  to authenticated
  using (public.current_user_is_admin() and not public.current_user_is_banned());

drop policy if exists "Admin lee logs de importacion de controles" on public.control_import_logs;
create policy "Admin lee logs de importacion de controles"
  on public.control_import_logs for select
  to authenticated
  using (public.current_user_is_admin() and not public.current_user_is_banned());

-- PUSH_TOKENS & NOTIFICATION_PREFERENCES
drop policy if exists "Usuario ve sus propios tokens push" on public.push_tokens;
create policy "Usuario ve sus propios tokens push"
  on public.push_tokens for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Usuario borra sus propios tokens push" on public.push_tokens;
create policy "Usuario borra sus propios tokens push"
  on public.push_tokens for delete
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Usuario ve sus preferencias de notificaciones" on public.notification_preferences;
create policy "Usuario ve sus preferencias de notificaciones"
  on public.notification_preferences for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Usuario crea sus preferencias de notificaciones" on public.notification_preferences;
create policy "Usuario crea sus preferencias de notificaciones"
  on public.notification_preferences for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and not public.current_user_is_banned()
  );

drop policy if exists "Usuario actualiza sus preferencias de notificaciones" on public.notification_preferences;
create policy "Usuario actualiza sus preferencias de notificaciones"
  on public.notification_preferences for update
  to authenticated
  using (
    auth.uid() = user_id
    and not public.current_user_is_banned()
  )
  with check (
    auth.uid() = user_id
    and not public.current_user_is_banned()
  );

create or replace function public.register_push_token(
  p_token text,
  p_version_code integer default 1
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_token text := trim(coalesce(p_token, ''));
  v_version_code integer := greatest(1, coalesce(p_version_code, 1));
begin
  if v_user_id is null or public.current_user_is_banned() then
    raise exception 'No tenés permiso para registrar notificaciones push.';
  end if;

  if char_length(v_token) not between 20 and 512 then
    raise exception 'Token FCM inválido.';
  end if;

  insert into public.push_tokens (
    user_id,
    fcm_token,
    platform,
    app_version_code,
    is_active,
    last_seen_at,
    created_at,
    updated_at
  )
  values (
    v_user_id,
    v_token,
    'android',
    v_version_code,
    true,
    now(),
    now(),
    now()
  )
  on conflict (fcm_token) do update
    set user_id = auth.uid(),
        app_version_code = excluded.app_version_code,
        is_active = true,
        last_seen_at = now(),
        updated_at = now();
end;
$$;

revoke all on function public.register_push_token(text, integer) from public;
grant execute on function public.register_push_token(text, integer) to authenticated;

create or replace function public.unregister_push_token(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_token text := trim(coalesce(p_token, ''));
begin
  if v_user_id is null or char_length(v_token) = 0 then
    return;
  end if;

  delete from public.push_tokens
  where fcm_token = v_token
    and user_id = v_user_id;
end;
$$;

revoke all on function public.unregister_push_token(text) from public;
grant execute on function public.unregister_push_token(text) to authenticated;

-- ============================================================================
-- 9. TRIGGERS DE INTEGRIDAD Y ANTI-ESCALADA DE PRIVILEGIOS
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_founder boolean := lower(coalesce(new.email, '')) = 'mfdiony@gmail.com';
  raw_whatsapp text := left(nullif(trim(coalesce(new.raw_user_meta_data->>'whatsapp', '')), ''), 32);
begin
  insert into public.profiles (
    id,
    email,
    full_name,
    role,
    verification_status,
    whatsapp,
    vehicle,
    zone,
    score,
    is_banned
  )
  values (
    new.id,
    new.email,
    left(coalesce(
      nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
      nullif(trim(new.raw_user_meta_data->>'name'), ''),
      split_part(coalesce(new.email, ''), '@', 1),
      'Vecino Jujuy'
    ), 80),
    case when is_founder then 'admin' else 'ciudadano' end,
    case when is_founder then 'approved' else 'none' end,
    raw_whatsapp,
    case when (new.raw_user_meta_data->>'vehicle') in ('Moto', 'Bici') then (new.raw_user_meta_data->>'vehicle') else 'Moto' end,
    left(coalesce(nullif(trim(new.raw_user_meta_data->>'zone'), ''), 'Centro'), 60),
    case when is_founder then 100 else 98 end,
    false
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create or replace function public.enforce_profile_security()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_is_admin boolean;
  actor_is_super boolean;
  target_is_founder boolean;
begin
  -- Permite mantenimiento desde SQL Editor y altas internas de Supabase Auth (supabase_auth_admin)
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    return new;
  end if;

  actor_is_admin := public.current_user_is_admin();
  actor_is_super := public.current_user_is_super_admin();

  if tg_op = 'INSERT' then
    if auth.uid() is null or new.id <> auth.uid() then
      raise exception 'Solo podés crear tu propio perfil.';
    end if;

    target_is_founder := lower(coalesce(new.email, '')) = 'mfdiony@gmail.com';
    if target_is_founder then
      new.role := 'admin';
      new.score := 100;
      new.verification_status := 'approved';
      new.is_banned := false;
    else
      new.role := 'ciudadano';
      new.score := 98;
      new.is_banned := false;
      if new.verification_status not in ('none', 'pending') then
        new.verification_status := 'none';
      end if;
    end if;
    return new;
  end if;

  -- UPDATE
  target_is_founder := lower(coalesce(old.email, '')) = 'mfdiony@gmail.com' or old.score = 100;

  -- Edición sobre la propia fila
  if old.id = auth.uid() then
    if lower(coalesce(old.email, '')) = 'mfdiony@gmail.com' then
      new.role := 'admin';
      new.score := 100;
      new.verification_status := 'approved';
      new.is_banned := false;
      new.email := old.email;
      return new;
    end if;

    if old.is_banned then
      raise exception 'Cuenta suspendida.';
    end if;

    if new.email is distinct from old.email then
      raise exception 'No podés modificar tu email de perfil.';
    end if;

    if not actor_is_super then
      if new.role is distinct from old.role
        or new.score is distinct from old.score
        or new.is_banned is distinct from old.is_banned then
        raise exception 'No tenés permiso para cambiar rol, puntaje o estado de suspensión.';
      end if;
    end if;

    if new.verification_status is distinct from old.verification_status then
      if old.role = 'admin' and new.verification_status = 'approved' then
        null;
      elsif new.verification_status <> 'pending' then
        raise exception 'Solo podés enviar tu verificación a estado pendiente.';
      end if;
    end if;

    return new;
  end if;

  -- Edición por otro usuario (requiere Admin o Super Admin)
  if not actor_is_admin then
    raise exception 'No tenés permiso para modificar perfiles ajenos.';
  end if;

  new.email := old.email;

  if target_is_founder then
    raise exception 'La cuenta Super Admin está protegida.';
  end if;

  if not actor_is_super then
    if old.role = 'admin' or new.role = 'admin' or new.score = 100 or new.score is distinct from old.score then
      raise exception 'Solo el Super Admin puede nombrar o modificar Administradores.';
    end if;
  else
    if new.role = 'admin' then
      new.score := 98;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_profile_security on public.profiles;
create trigger trg_enforce_profile_security
  before insert or update on public.profiles
  for each row execute procedure public.enforce_profile_security();

create or replace function public.enforce_alert_update_security()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null and session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if public.current_user_is_admin() then
    return new;
  end if;

  if coalesce(old.badge, '') in ('🚩 Reporte Feria', '📢 Aviso Admin') then
    raise exception 'Solo administradores pueden editar avisos o reportes.';
  end if;

  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.author_name is distinct from old.author_name
    or new.vehicle is distinct from old.vehicle
    or new.type is distinct from old.type
    or new.category is distinct from old.category
    or new.badge is distinct from old.badge
    or new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.zone is distinct from old.zone
    or new.lat is distinct from old.lat
    or new.lng is distinct from old.lng
    or new.verified is distinct from old.verified
    or new.created_at is distinct from old.created_at then
    raise exception 'Solo podés confirmar vigencia o sumar notas/ayuda en una alerta.';
  end if;

  if new.confirm_count < old.confirm_count or new.confirm_count > old.confirm_count + 1 then
    raise exception 'Incremento de confirm_count inválido.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_alert_update_security on public.alerts;
create trigger trg_enforce_alert_update_security
  before update on public.alerts
  for each row execute procedure public.enforce_alert_update_security();

create or replace function public.enforce_alert_insert_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_is_cadete boolean;
  recent_count integer := 0;
  max_allowed integer := 3;
begin
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    return new;
  end if;

  if public.current_user_is_banned() then
    raise exception 'Tu cuenta se encuentra suspendida por moderación.';
  end if;

  new.created_at := now();

  if public.current_user_is_admin() then
    return new;
  end if;

  actor_is_cadete := public.current_user_is_cadete();
  max_allowed := case when actor_is_cadete then 10 else 3 end;

  select count(*) into recent_count
  from public.alerts a
  where a.user_id = auth.uid()
    and a.created_at >= now() - interval '10 minutes';

  if recent_count >= max_allowed then
    if actor_is_cadete then
      raise exception 'Alcanzaste el límite de 10 alertas cada 10 minutos. Esperá un momento.';
    end if;
    raise exception 'Alcanzaste el límite de 3 controles cada 10 minutos. Esperá un momento.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_alert_insert_rate_limit on public.alerts;
create trigger trg_enforce_alert_insert_rate_limit
  before insert on public.alerts
  for each row execute procedure public.enforce_alert_insert_rate_limit();

create or replace function public.enforce_shift_insert_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer := 0;
begin
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    return new;
  end if;

  if public.current_user_is_banned() then
    raise exception 'Tu cuenta se encuentra suspendida por moderación.';
  end if;

  new.created_at := now();

  if public.current_user_is_admin() then
    return new;
  end if;

  select count(*) into recent_count
  from public.shifts s
  where s.user_id = auth.uid()
    and s.created_at >= now() - interval '1 hour';

  if recent_count >= 10 then
    raise exception 'Alcanzaste el límite de 10 turnos publicados por hora. Probá más tarde.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_shift_insert_rate_limit on public.shifts;
create trigger trg_enforce_shift_insert_rate_limit
  before insert on public.shifts
  for each row execute procedure public.enforce_shift_insert_rate_limit();

create or replace function public.enforce_directory_insert_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer := 0;
begin
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    return new;
  end if;

  if public.current_user_is_banned() then
    raise exception 'Tu cuenta se encuentra suspendida por moderación.';
  end if;

  new.created_at := now();

  if public.current_user_is_admin() then
    return new;
  end if;

  select count(*) into recent_count
  from public.directory_items d
  where d.user_id = auth.uid()
    and d.created_at >= now() - interval '1 hour';

  if recent_count >= 10 then
    raise exception 'Alcanzaste el límite de 10 publicaciones por hora en Feria. Probá más tarde.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_directory_insert_rate_limit on public.directory_items;
create trigger trg_enforce_directory_insert_rate_limit
  before insert on public.directory_items
  for each row execute procedure public.enforce_directory_insert_rate_limit();

create or replace function public.enforce_map_place_insert_security()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_is_admin boolean;
  actor_is_cadete boolean;
  recent_count integer := 0;
  profile_name text;
begin
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    return new;
  end if;

  actor_is_admin := public.current_user_is_admin();
  actor_is_cadete := public.current_user_is_cadete();

  if not actor_is_admin and not actor_is_cadete then
    raise exception 'Solo cadetes verificados pueden registrar lugares permanentes en el mapa.';
  end if;

  select p.full_name into profile_name
  from public.profiles p
  where p.id = auth.uid()
  limit 1;

  new.created_at := now();
  new.updated_at := now();
  new.reports_count := 1;
  new.legacy_alert_id := null;
  new.author_name := left(coalesce(nullif(trim(profile_name), ''), 'Cadete Verificado'), 100);

  if actor_is_admin then
    new.verified := true;
    new.verified_by_admin := true;
  else
    new.verified := false;
    new.verified_by_admin := false;
  end if;

  if new.place_type = 'cliente' then
    if new.image_url is not null or nullif(trim(coalesce(new.phone, '')), '') is not null then
      raise exception 'Por privacidad, no se permite cargar teléfono ni fotos en registros de clientes.';
    end if;
    new.phone := null;
    new.image_url := null;
  elsif new.image_url is not null then
    if new.image_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/map-place-photos/[0-9a-f-]+/[0-9a-f-]+\.(jpg|jpeg|webp)$' then
      raise exception 'La imagen debe cargarse en el almacenamiento oficial de lugares.';
    end if;
  end if;

  if not actor_is_admin then
    select count(*) into recent_count
    from public.map_places mp
    where mp.user_id = auth.uid()
      and mp.created_at >= now() - interval '1 hour';

    if recent_count >= 5 then
      raise exception 'Alcanzaste el límite de 5 lugares nuevos por hora. Probá más tarde.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_map_place_insert_security on public.map_places;
create trigger trg_enforce_map_place_insert_security
  before insert on public.map_places
  for each row execute procedure public.enforce_map_place_insert_security();

create or replace function public.enforce_map_place_update_security()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    new.updated_at := now();
    return new;
  end if;

  if current_setting('app.map_places_sync', true) = '1' and pg_trigger_depth() > 1 then
    if new.id is distinct from old.id
      or new.user_id is distinct from old.user_id
      or new.author_name is distinct from old.author_name
      or new.place_type is distinct from old.place_type
      or new.title is distinct from old.title
      or new.description is distinct from old.description
      or new.tag is distinct from old.tag
      or new.phone is distinct from old.phone
      or new.hours is distinct from old.hours
      or new.address is distinct from old.address
      or new.image_url is distinct from old.image_url
      or new.zone is distinct from old.zone
      or new.lat is distinct from old.lat
      or new.lng is distinct from old.lng
      or new.legacy_alert_id is distinct from old.legacy_alert_id
      or new.created_at is distinct from old.created_at then
      raise exception 'Sincronización interna inválida sobre map_places.';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if public.current_user_is_admin() then
    if new.place_type = 'cliente' then
      if new.image_url is not null or nullif(trim(coalesce(new.phone, '')), '') is not null then
        raise exception 'Por privacidad, no se permite teléfono ni fotos en registros de clientes.';
      end if;
      new.phone := null;
      new.image_url := null;
    elsif new.image_url is distinct from old.image_url and new.image_url is not null then
      if new.image_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/map-place-photos/[0-9a-f-]+/[0-9a-f-]+\.(jpg|jpeg|webp)$' then
        raise exception 'La imagen debe cargarse en el almacenamiento oficial de lugares.';
      end if;
    end if;

    if new.verified is distinct from old.verified then
      new.verified_by_admin := new.verified;
    end if;

    new.updated_at := now();
    return new;
  end if;

  if auth.uid() is distinct from old.user_id
    or public.current_user_is_banned()
    or not public.current_user_is_cadete()
    or old.created_at < now() - interval '15 minutes'
    or public.map_place_has_third_party_notes(old.id, old.user_id) then
    raise exception 'La ventana de 15 minutos sin notas ajenas expiró. Solo un administrador puede modificar este lugar.';
  end if;

  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.author_name is distinct from old.author_name
    or new.place_type is distinct from old.place_type
    or new.reports_count is distinct from old.reports_count
    or new.verified is distinct from old.verified
    or new.verified_by_admin is distinct from old.verified_by_admin
    or new.legacy_alert_id is distinct from old.legacy_alert_id
    or new.created_at is distinct from old.created_at then
    raise exception 'No tenés permiso para modificar campos del sistema en este lugar.';
  end if;

  if old.place_type = 'cliente' then
    if new.image_url is not null or nullif(trim(coalesce(new.phone, '')), '') is not null then
      raise exception 'Por privacidad, no se permite cargar teléfono ni fotos en registros de clientes.';
    end if;
    new.phone := null;
    new.image_url := null;
  elsif new.image_url is distinct from old.image_url and new.image_url is not null then
    if new.image_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/map-place-photos/[0-9a-f-]+/[0-9a-f-]+\.(jpg|jpeg|webp)$' then
      raise exception 'La imagen debe cargarse en el almacenamiento oficial de lugares.';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_map_place_update_security on public.map_places;
create trigger trg_enforce_map_place_update_security
  before update on public.map_places
  for each row execute procedure public.enforce_map_place_update_security();

create or replace function public.enforce_map_place_note_insert_security()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_is_admin boolean;
  hourly_count integer := 0;
  recent_same_place boolean := false;
  profile_name text;
begin
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    return new;
  end if;

  actor_is_admin := public.current_user_is_admin();

  select p.full_name into profile_name
  from public.profiles p
  where p.id = auth.uid()
  limit 1;

  new.created_at := now();
  new.author_name := left(coalesce(nullif(trim(profile_name), ''), 'Cadete Verificado'), 100);

  if not actor_is_admin then
    select exists (
      select 1
      from public.map_place_notes n
      where n.user_id = auth.uid()
        and n.place_id = new.place_id
        and n.created_at >= now() - interval '30 seconds'
    ) into recent_same_place;

    if recent_same_place then
      raise exception 'Esperá 30 segundos antes de agregar otra nota en este mismo lugar.';
    end if;

    select count(*) into hourly_count
    from public.map_place_notes n
    where n.user_id = auth.uid()
      and n.created_at >= now() - interval '1 hour';

    if hourly_count >= 15 then
      raise exception 'Alcanzaste el límite de 15 notas por hora. Probá más tarde.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_map_place_note_insert_security on public.map_place_notes;
create trigger trg_enforce_map_place_note_insert_security
  before insert on public.map_place_notes
  for each row execute procedure public.enforce_map_place_note_insert_security();

create or replace function public.recalculate_map_place_stats(target_place_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  place_row public.map_places%rowtype;
  distinct_others integer := 0;
  next_count integer := 1;
  next_verified boolean := false;
begin
  select * into place_row
  from public.map_places
  where id = target_place_id;

  if not found then
    return;
  end if;

  select count(distinct n.user_id)::integer
  into distinct_others
  from public.map_place_notes n
  where n.place_id = target_place_id
    and n.user_id is not null
    and n.user_id is distinct from place_row.user_id;

  next_count := 1 + coalesce(distinct_others, 0);
  next_verified := coalesce(place_row.verified, false)
    or coalesce(place_row.verified_by_admin, false)
    or (next_count >= 3);

  perform set_config('app.map_places_sync', '1', true);

  update public.map_places
  set reports_count = next_count,
      verified = next_verified,
      updated_at = now()
  where id = target_place_id;
end;
$$;

create or replace function public.sync_map_place_on_note_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.recalculate_map_place_stats(new.place_id);
  return new;
end;
$$;

drop trigger if exists trg_sync_map_place_on_note_insert on public.map_place_notes;
create trigger trg_sync_map_place_on_note_insert
  after insert on public.map_place_notes
  for each row execute procedure public.sync_map_place_on_note_insert();

create or replace function public.sync_map_place_on_note_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.recalculate_map_place_stats(old.place_id);
  return old;
end;
$$;

drop trigger if exists trg_sync_map_place_on_note_delete on public.map_place_notes;
create trigger trg_sync_map_place_on_note_delete
  after delete on public.map_place_notes
  for each row execute procedure public.sync_map_place_on_note_delete();

create or replace function public.enforce_map_place_report_insert_security()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_is_admin boolean;
  hourly_count integer := 0;
  profile_name text;
begin
  if auth.uid() is null and (
    session_user in ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role')
    or current_setting('request.jwt.claim.role', true) = 'service_role'
  ) then
    return new;
  end if;

  actor_is_admin := public.current_user_is_admin();

  select p.full_name into profile_name
  from public.profiles p
  where p.id = auth.uid()
  limit 1;

  new.created_at := now();
  new.status := 'open';
  new.resolved_by := null;
  new.resolved_at := null;
  new.reporter_name := left(coalesce(nullif(trim(profile_name), ''), 'Usuario'), 100);

  if not actor_is_admin then
    select count(*) into hourly_count
    from public.map_place_reports r
    where r.reporter_id = auth.uid()
      and r.created_at >= now() - interval '1 hour';

    if hourly_count >= 10 then
      raise exception 'Alcanzaste el límite de 10 reportes por hora. Probá más tarde.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_map_place_report_insert_security on public.map_place_reports;
create trigger trg_enforce_map_place_report_insert_security
  before insert on public.map_place_reports
  for each row execute procedure public.enforce_map_place_report_insert_security();

-- ============================================================================
-- 10. CONSTRAINTS DE LONGITUD, FORMATO E ÍNDICES
-- ============================================================================
do $$
begin
  alter table public.profiles add constraint chk_profiles_full_name_len check (char_length(full_name) <= 80) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.profiles add constraint chk_profiles_email_len check (email is null or char_length(email) <= 160) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.profiles add constraint chk_profiles_whatsapp_len check (whatsapp is null or char_length(whatsapp) <= 32) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.profiles add constraint chk_profiles_zone_len check (char_length(zone) <= 60) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.profiles add constraint chk_profiles_avatar_safe check (
    avatar_url is null
    or (
      char_length(avatar_url) <= 220000
      and (
        avatar_url like 'https://%'
        or avatar_url like 'data:image/jpeg;base64,%'
        or avatar_url like 'data:image/webp;base64,%'
      )
    )
  ) not valid;
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.alerts add constraint chk_alerts_title_len check (char_length(trim(title)) between 1 and 160) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.alerts add constraint chk_alerts_desc_len check (char_length(description) <= 1200) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.alerts add constraint chk_alerts_author_len check (char_length(author_name) <= 100) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.alerts add constraint chk_alerts_badge_len check (char_length(badge) <= 80) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.alerts add constraint chk_alerts_zone_len check (char_length(zone) <= 120) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.alerts add constraint chk_alerts_extra_len check (extra is null or char_length(extra) <= 12000) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.alerts add constraint chk_alerts_jujuy_coords check (
    lat is null or lng is null or (lat between -24.6 and -23.8 and lng between -65.7 and -64.8)
  ) not valid;
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.shifts add constraint chk_shifts_cadete_len check (char_length(trim(cadete_name)) between 1 and 80) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.shifts add constraint chk_shifts_time_len check (char_length(trim(time_range)) between 3 and 40) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.shifts add constraint chk_shifts_day_len check (char_length(day_id) <= 20) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.shifts add constraint chk_shifts_zone_len check (char_length(zone) <= 60) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.shifts add constraint chk_shifts_period_len check (char_length(period) <= 160) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.shifts add constraint chk_shifts_detail_len check (char_length(detail) <= 1500) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.shifts add constraint chk_shifts_avatar_len check (avatar_url is null or char_length(avatar_url) <= 220000) not valid;
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.directory_items add constraint chk_dir_title_len check (char_length(trim(title)) between 1 and 120) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.directory_items add constraint chk_dir_subtitle_len check (subtitle is null or char_length(subtitle) <= 300) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.directory_items add constraint chk_dir_price_len check (price is null or char_length(price) <= 30) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.directory_items add constraint chk_dir_phone_len check (phone is null or char_length(phone) <= 32) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.directory_items add constraint chk_dir_seller_len check (seller_name is null or char_length(seller_name) <= 80) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.directory_items add constraint chk_dir_zone_len check (char_length(zone) <= 60) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.directory_items add constraint chk_dir_image_safe check (
    image_url is null
    or (
      char_length(image_url) <= 220000
      and (
        image_url like 'https://%'
        or image_url like 'data:image/jpeg;base64,%'
        or image_url like 'data:image/webp;base64,%'
      )
    )
  ) not valid;
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.announcements add constraint chk_ann_title_len check (char_length(trim(title)) between 1 and 140) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.announcements add constraint chk_ann_body_len check (char_length(trim(body)) between 1 and 1000) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.announcements add constraint chk_ann_author_len check (char_length(author_name) <= 80) not valid;
exception when duplicate_object then null; end $$;

create index if not exists idx_alerts_created_at on public.alerts (created_at desc);
create index if not exists idx_alerts_category_created_at on public.alerts (category, created_at desc);
create index if not exists idx_alerts_user_created_at on public.alerts (user_id, created_at desc);
create index if not exists idx_shifts_day_created_at on public.shifts (day_id, created_at desc);
create index if not exists idx_shifts_user_id on public.shifts (user_id);
create index if not exists idx_shifts_user_created_at on public.shifts (user_id, created_at desc);
create index if not exists idx_directory_items_section_created on public.directory_items (section, created_at desc);
create index if not exists idx_directory_items_user_created on public.directory_items (user_id, created_at desc);
create index if not exists idx_profiles_verification_status on public.profiles (verification_status);
create index if not exists idx_announcements_created_at on public.announcements (created_at desc);
create index if not exists idx_client_error_logs_created_at on public.client_error_logs (created_at desc);

do $$
begin
  alter table public.map_places add constraint chk_map_places_title_len check (char_length(trim(title)) between 1 and 160) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_desc_len check (char_length(description) <= 1200) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_author_len check (char_length(author_name) <= 100) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_phone_len check (phone is null or char_length(phone) <= 32) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_hours_len check (hours is null or char_length(hours) <= 80) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_address_len check (address is null or char_length(address) <= 200) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_tag_len check (tag is null or char_length(tag) <= 80) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_zone_len check (char_length(zone) <= 120) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_reports_min check (reports_count >= 1) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places add constraint chk_map_places_jujuy_coords check (
    lat between -24.6 and -23.8 and lng between -65.7 and -64.8
  ) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_places drop constraint if exists chk_map_places_image_safe;
  alter table public.map_places add constraint chk_map_places_image_safe check (
    image_url is null
    or (
      char_length(image_url) <= 220000
      and (
        image_url like 'https://%.supabase.co/storage/v1/object/public/map-place-photos/%'
        or image_url like 'data:image/jpeg;base64,%'
        or image_url like 'data:image/webp;base64,%'
      )
    )
  ) not valid;
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.map_place_notes add constraint chk_map_place_notes_note_len check (char_length(trim(note)) between 1 and 400) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_place_notes add constraint chk_map_place_notes_author_len check (char_length(author_name) <= 100) not valid;
exception when duplicate_object then null; end $$;

create index if not exists idx_map_places_type_created on public.map_places (place_type, created_at desc);
create index if not exists idx_map_places_zone on public.map_places (zone);
create index if not exists idx_map_places_coords on public.map_places (lat, lng);
create index if not exists idx_map_places_user_created on public.map_places (user_id, created_at desc);
create index if not exists idx_map_place_notes_place_created on public.map_place_notes (place_id, created_at asc);
create index if not exists idx_map_place_notes_user on public.map_place_notes (user_id);
create index if not exists idx_map_place_notes_user_created on public.map_place_notes (user_id, created_at desc);
create unique index if not exists uq_map_place_reports_open_place on public.map_place_reports (reporter_id, place_id) where status = 'open' and note_id is null;
create unique index if not exists uq_map_place_reports_open_note on public.map_place_reports (reporter_id, note_id) where status = 'open' and note_id is not null;
create index if not exists idx_map_place_reports_status_created on public.map_place_reports (status, created_at desc);
create index if not exists idx_map_place_reports_reporter_created on public.map_place_reports (reporter_id, created_at desc);

do $$
begin
  alter publication supabase_realtime add table public.map_places;
exception when duplicate_object then null; end $$;
do $$
begin
  alter publication supabase_realtime add table public.map_place_notes;
exception when duplicate_object then null; end $$;

-- Storage bucket map-place-photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('map-place-photos', 'map-place-photos', true, 524288, array['image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Fotos de lugares visibles publicamente" on storage.objects;
create policy "Fotos de lugares visibles publicamente"
  on storage.objects for select
  using (bucket_id = 'map-place-photos');

drop policy if exists "Usuarios suben fotos en su carpeta de lugares" on storage.objects;
create policy "Usuarios suben fotos en su carpeta de lugares"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'map-place-photos'
    and not public.current_user_is_banned()
    and public.current_user_is_cadete()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Autor o admin actualiza fotos de lugares" on storage.objects;
create policy "Autor o admin actualiza fotos de lugares"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'map-place-photos'
    and (
      ((storage.foldername(name))[1] = auth.uid()::text and not public.current_user_is_banned() and public.current_user_is_cadete())
      or public.current_user_is_admin()
    )
  )
  with check (
    bucket_id = 'map-place-photos'
    and (
      ((storage.foldername(name))[1] = auth.uid()::text and not public.current_user_is_banned() and public.current_user_is_cadete())
      or public.current_user_is_admin()
    )
  );

drop policy if exists "Autor o admin borra fotos de lugares" on storage.objects;
create policy "Autor o admin borra fotos de lugares"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'map-place-photos'
    and (
      ((storage.foldername(name))[1] = auth.uid()::text and not public.current_user_is_banned() and public.current_user_is_cadete())
      or public.current_user_is_admin()
    )
  );

-- ============================================================================
-- 11. RPC ATÓMICA DE CARGA RÁPIDA Y LIMPIEZA DE REGISTROS EXPIRADOS
-- ============================================================================
create or replace function public.publish_control_batch(
  p_items jsonb,
  p_text_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
  v_admin_name text := 'Moderación';
  v_admin_vehicle text := 'Moto';
  v_batch_id uuid := gen_random_uuid();
  v_now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  v_new_expires_ms bigint := v_now_ms + 9000000;
  v_item jsonb;
  v_action text;
  v_title text;
  v_note text;
  v_zone text;
  v_lat double precision;
  v_lng double precision;
  v_preset_id uuid;
  v_target_alert_id uuid;
  v_save_as_preset boolean;
  v_aliases text[];
  v_existing_id uuid;
  v_row_cnt integer := 0;
  v_created integer := 0;
  v_confirmed integer := 0;
  v_deduped integer := 0;
  v_cleared integer := 0;
  v_presets_saved integer := 0;
  v_clean_hash text := null;
begin
  if v_admin_id is null or not public.current_user_is_admin() or public.current_user_is_banned() then
    raise exception 'Solo administradores activos pueden publicar lotes de controles.';
  end if;

  perform pg_advisory_xact_lock(hashtext('comuna_rider:publish_control_batch'));

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 15 then
    raise exception 'El lote debe contener entre 1 y 15 controles.';
  end if;

  select
    coalesce(nullif(trim(p.full_name), ''), 'Moderación'),
    case when p.vehicle in ('Moto', 'Bici') then p.vehicle else 'Moto' end
  into v_admin_name, v_admin_vehicle
  from public.profiles p
  where p.id = v_admin_id
  limit 1;

  v_admin_name := coalesce(nullif(trim(v_admin_name), ''), 'Moderación');
  v_admin_vehicle := coalesce(nullif(trim(v_admin_vehicle), ''), 'Moto');

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_action := lower(trim(coalesce(v_item->>'action', '')));
    v_preset_id := null;
    v_target_alert_id := null;

    if coalesce(v_item->>'presetId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_preset_id := (v_item->>'presetId')::uuid;
    end if;

    if coalesce(v_item->>'targetAlertId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_target_alert_id := (v_item->>'targetAlertId')::uuid;
    end if;

    if v_action = 'create' then
      v_title := left(trim(coalesce(v_item->>'title', '')), 90);
      if char_length(v_title) < 3 then
        raise exception 'Cada control nuevo requiere un título de al menos 3 caracteres.';
      end if;

      if jsonb_typeof(v_item->'lat') <> 'number' or jsonb_typeof(v_item->'lng') <> 'number' then
        raise exception 'Cada control nuevo requiere coordenadas válidas en Jujuy.';
      end if;

      v_lat := (v_item->>'lat')::double precision;
      v_lng := (v_item->>'lng')::double precision;
      if v_lat not between -24.6 and -23.8 or v_lng not between -65.7 and -64.8 then
        raise exception 'Coordenadas fuera del área operativa de Jujuy.';
      end if;

      v_note := left(
        coalesce(nullif(trim(coalesce(v_item->>'note', '')), ''), 'Control policial reportado por Moderación.'),
        1200
      );
      v_zone := left(
        coalesce(nullif(trim(coalesce(v_item->>'zone', '')), ''), 'Centro y Barrios'),
        60
      );

      v_existing_id := null;
      select a.id
      into v_existing_id
      from public.alerts a
      where a.category = 'gruas'
        and a.created_at > now() - interval '12 hours'
        and coalesce(a.badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
        and coalesce(public.try_parse_jsonb(a.extra)->>'subType', 'control') = 'control'
        and coalesce(
          case
            when coalesce(public.try_parse_jsonb(a.extra)->>'dismissVotes', '') ~ '^-?\d+$'
              then (public.try_parse_jsonb(a.extra)->>'dismissVotes')::int
            else 0
          end,
          0
        ) < 2
        and coalesce(
          case
            when coalesce(public.try_parse_jsonb(a.extra)->>'expiresAt', '') ~ '^\d+$'
              then (public.try_parse_jsonb(a.extra)->>'expiresAt')::bigint
            else (extract(epoch from a.created_at) * 1000)::bigint + 9000000
          end,
          (extract(epoch from a.created_at) * 1000)::bigint + 9000000
        ) > v_now_ms
        and a.lat is not null
        and a.lng is not null
        and (
          6371000.0 * acos(
            least(1.0, greatest(-1.0,
              cos(radians(v_lat)) * cos(radians(a.lat)) * cos(radians(a.lng) - radians(v_lng))
              + sin(radians(v_lat)) * sin(radians(a.lat))
            ))
          )
        ) <= 120.0
      order by a.created_at desc
      limit 1;

      if v_existing_id is not null then
        update public.alerts
        set confirm_count = confirm_count + 1,
            extra = (
              public.try_parse_jsonb(extra)
              || jsonb_build_object('expiresAt', v_new_expires_ms, 'dismissVotes', 0)
            )::text
        where id = v_existing_id;
        v_deduped := v_deduped + 1;
      else
        insert into public.alerts (
          user_id,
          author_name,
          vehicle,
          type,
          category,
          badge,
          title,
          description,
          zone,
          lat,
          lng,
          confirm_count,
          verified,
          extra
        )
        values (
          v_admin_id,
          left(v_admin_name || ' (' || v_admin_vehicle || ')', 100),
          v_admin_vehicle,
          'critical',
          'gruas',
          '🚓 Control Policial • 2h 30m',
          v_title,
          v_note,
          v_zone,
          v_lat,
          v_lng,
          1,
          true,
          jsonb_build_object(
            'subType', 'control',
            'expiresAt', v_new_expires_ms,
            'dismissVotes', 0,
            'batchId', v_batch_id,
            'presetId', v_preset_id
          )::text
        );
        v_created := v_created + 1;

        if v_preset_id is not null then
          update public.control_presets
          set usage_count = usage_count + 1
          where id = v_preset_id;
        end if;
      end if;

      v_save_as_preset := lower(coalesce(v_item->>'saveAsPreset', 'false')) = 'true';
      if v_save_as_preset and v_preset_id is null then
        if jsonb_typeof(v_item->'presetAliases') = 'array' then
          select coalesce(array_agg(left(trim(elem), 60)), '{}')
          into v_aliases
          from (
            select elem
            from jsonb_array_elements_text(v_item->'presetAliases') as elem
            where char_length(trim(elem)) >= 2
            limit 15
          ) sub;
        else
          v_aliases := array[lower(v_title)];
        end if;

        insert into public.control_presets (name, aliases, zone, lat, lng, usage_count, created_by)
        values (v_title, coalesce(v_aliases, '{}'), v_zone, v_lat, v_lng, 1, v_admin_id)
        on conflict (name) do nothing;

        get diagnostics v_row_cnt = row_count;
        if v_row_cnt > 0 then
          v_presets_saved := v_presets_saved + 1;
        end if;
      end if;

    elsif v_action = 'confirm' then
      if v_target_alert_id is not null then
        update public.alerts
        set confirm_count = confirm_count + 1,
            extra = (
              public.try_parse_jsonb(extra)
              || jsonb_build_object('expiresAt', v_new_expires_ms, 'dismissVotes', 0)
            )::text
        where id = v_target_alert_id
          and category = 'gruas'
          and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
          and coalesce(public.try_parse_jsonb(extra)->>'subType', 'control') = 'control';

        get diagnostics v_row_cnt = row_count;
        if v_row_cnt > 0 then
          v_confirmed := v_confirmed + 1;
          if v_preset_id is not null then
            update public.control_presets
            set usage_count = usage_count + 1
            where id = v_preset_id;
          end if;
        end if;
      end if;

    elsif v_action = 'clear' then
      if v_target_alert_id is not null then
        delete from public.alerts
        where id = v_target_alert_id
          and category = 'gruas'
          and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
          and coalesce(public.try_parse_jsonb(extra)->>'subType', 'control') = 'control';

        get diagnostics v_row_cnt = row_count;
        if v_row_cnt > 0 then
          v_cleared := v_cleared + 1;
        end if;
      end if;
    end if;
  end loop;

  if p_text_hash is not null and lower(trim(p_text_hash)) ~ '^[0-9a-f]{64}$' then
    v_clean_hash := lower(trim(p_text_hash));
    insert into public.control_import_logs (
      admin_id,
      admin_name,
      text_hash,
      batch_id,
      created_count,
      confirmed_count,
      cleared_count
    )
    values (
      v_admin_id,
      left(v_admin_name, 100),
      v_clean_hash,
      v_batch_id,
      v_created,
      v_confirmed + v_deduped,
      v_cleared
    );
  end if;

  return jsonb_build_object(
    'batchId', v_batch_id,
    'created', v_created,
    'confirmed', v_confirmed,
    'deduped', v_deduped,
    'cleared', v_cleared,
    'presetsSaved', v_presets_saved
  );
end;
$$;

revoke all on function public.publish_control_batch(jsonb, text) from public;
grant execute on function public.publish_control_batch(jsonb, text) to authenticated;

create or replace function public.cleanup_expired_records()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  del_alerts integer := 0;
  del_shifts integer := 0;
  del_announcements integer := 0;
  del_logs integer := 0;
  del_control_import_logs integer := 0;
  del_push_logs integer := 0;
begin
  if not (
    (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))
    or public.current_user_is_super_admin()
  ) then
    raise exception 'Solo el Super Admin puede ejecutar la limpieza.';
  end if;

  delete from public.alerts
  where category in ('gruas', 'lluvia', 'sos')
    and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
    and created_at < now() - interval '32 days';
  get diagnostics del_alerts = row_count;

  delete from public.shifts
  where day_id ~ '^\d{4}-\d{2}-\d{2}$'
    and day_id < to_char((now() at time zone 'America/Argentina/Jujuy')::date - 14, 'YYYY-MM-DD');
  get diagnostics del_shifts = row_count;

  delete from public.announcements
  where expires_at is not null
    and expires_at < now() - interval '7 days';
  get diagnostics del_announcements = row_count;

  delete from public.client_error_logs
  where created_at < now() - interval '30 days';
  get diagnostics del_logs = row_count;

  delete from public.control_import_logs
  where created_at < now() - interval '30 days';
  get diagnostics del_control_import_logs = row_count;

  delete from public.push_dispatch_log
  where created_at < now() - interval '14 days';
  get diagnostics del_push_logs = row_count;

  return jsonb_build_object(
    'deleted_alerts', del_alerts,
    'deleted_shifts', del_shifts,
    'deleted_announcements', del_announcements,
    'deleted_logs', del_logs,
    'deleted_control_import_logs', del_control_import_logs,
    'deleted_push_dispatch_logs', del_push_logs
  );
end;
$$;

grant execute on function public.cleanup_expired_records() to authenticated;
