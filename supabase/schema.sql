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
-- 6b. TABLAS PERMANENTES: map_places y map_place_notes (Gomerías, Negocios, Clientes)
-- ============================================================================
create table if not exists public.map_places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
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
  verified boolean not null default true,
  legacy_alert_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.map_place_notes (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.map_places(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null default 'Cadete Verificado',
  note text not null,
  created_at timestamptz not null default now()
);

alter table public.map_places enable row level security;
alter table public.map_place_notes enable row level security;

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

grant execute on function public.current_user_role() to anon, authenticated;
grant execute on function public.current_user_is_banned() to anon, authenticated;
grant execute on function public.current_user_is_admin() to anon, authenticated;
grant execute on function public.current_user_is_super_admin() to anon, authenticated;
grant execute on function public.current_user_is_cadete() to anon, authenticated;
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
            (category in ('sos', 'cuponeros') or type = 'sos' or coalesce(badge, '') = '🚩 Reporte Feria')
            and public.current_user_is_cadete()
          )
          or (
            category in ('gruas', 'lluvia', 'gomeria')
            and type <> 'sos'
            and coalesce(badge, '') <> '🚩 Reporte Feria'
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
      category not in ('sos', 'cuponeros')
      or public.current_user_is_cadete()
    )
  )
  with check (
    not public.current_user_is_banned()
    and (
      category not in ('sos', 'cuponeros')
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
    and (
      place_type = 'gomeria'
      or (place_type in ('negocio', 'cliente') and public.current_user_is_cadete())
    )
  );

drop policy if exists "Cadetes completan teléfono o autor y admin editan" on public.map_places;
drop policy if exists "Autor edita dentro de 15 min o admin edita" on public.map_places;
create policy "Autor edita dentro de 15 min o admin edita"
  on public.map_places for update
  to authenticated
  using (
    public.current_user_is_admin()
    or (
      auth.uid() = user_id
      and not public.current_user_is_banned()
      and place_type = 'negocio'
      and created_at >= now() - interval '15 minutes'
    )
  )
  with check (
    public.current_user_is_admin()
    or (
      auth.uid() = user_id
      and not public.current_user_is_banned()
      and place_type = 'negocio'
      and created_at >= now() - interval '15 minutes'
    )
  );

drop policy if exists "Solo admin borra lugares permanentes" on public.map_places;
drop policy if exists "Autor borra negocio en 15 min o admin borra" on public.map_places;
create policy "Autor borra negocio en 15 min o admin borra"
  on public.map_places for delete
  to authenticated
  using (
    public.current_user_is_admin()
    or (
      auth.uid() = user_id
      and not public.current_user_is_banned()
      and place_type = 'negocio'
      and created_at >= now() - interval '15 minutes'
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

create or replace function public.enforce_map_place_update_security()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (auth.uid() is null and session_user in ('postgres', 'supabase_admin')) or public.current_user_is_admin() then
    new.updated_at := now();
    return new;
  end if;

  if auth.uid() is distinct from old.user_id
    or old.place_type <> 'negocio'
    or old.created_at < now() - interval '15 minutes' then
    raise exception 'La ventana de 15 minutos para editar este negocio expiró. Solo un administrador puede modificarlo.';
  end if;

  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.author_name is distinct from old.author_name
    or new.place_type is distinct from old.place_type
    or new.zone is distinct from old.zone
    or new.lat is distinct from old.lat
    or new.lng is distinct from old.lng
    or new.reports_count is distinct from old.reports_count
    or new.verified is distinct from old.verified
    or new.legacy_alert_id is distinct from old.legacy_alert_id
    or new.created_at is distinct from old.created_at then
    raise exception 'Solo podés editar título, descripción, teléfono o foto de tu negocio dentro de los 15 minutos.';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_map_place_update_security on public.map_places;
create trigger trg_enforce_map_place_update_security
  before update on public.map_places
  for each row execute procedure public.enforce_map_place_update_security();

create or replace function public.sync_map_place_on_note_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.map_places
  set reports_count = greatest(1, reports_count) + 1,
      updated_at = now()
  where id = new.place_id;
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
  update public.map_places
  set reports_count = greatest(1, reports_count - 1),
      updated_at = now()
  where id = old.place_id;
  return old;
end;
$$;

drop trigger if exists trg_sync_map_place_on_note_delete on public.map_place_notes;
create trigger trg_sync_map_place_on_note_delete
  after delete on public.map_place_notes
  for each row execute procedure public.sync_map_place_on_note_delete();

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
create index if not exists idx_shifts_day_created_at on public.shifts (day_id, created_at desc);
create index if not exists idx_shifts_user_id on public.shifts (user_id);
create index if not exists idx_directory_items_section_created on public.directory_items (section, created_at desc);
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
  alter table public.map_places add constraint chk_map_places_image_safe check (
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
  alter table public.map_place_notes add constraint chk_map_place_notes_note_len check (char_length(trim(note)) between 1 and 400) not valid;
exception when duplicate_object then null; end $$;
do $$
begin
  alter table public.map_place_notes add constraint chk_map_place_notes_author_len check (char_length(author_name) <= 100) not valid;
exception when duplicate_object then null; end $$;

create index if not exists idx_map_places_type_created on public.map_places (place_type, created_at desc);
create index if not exists idx_map_places_zone on public.map_places (zone);
create index if not exists idx_map_places_coords on public.map_places (lat, lng);
create index if not exists idx_map_place_notes_place_created on public.map_place_notes (place_id, created_at asc);
create index if not exists idx_map_place_notes_user on public.map_place_notes (user_id);

do $$
begin
  alter publication supabase_realtime add table public.map_places;
exception when duplicate_object then null; end $$;
do $$
begin
  alter publication supabase_realtime add table public.map_place_notes;
exception when duplicate_object then null; end $$;

-- ============================================================================
-- 11. LIMPIEZA DE REGISTROS EXPIRADOS (Contingencia / Mantenimiento)
-- ============================================================================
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
begin
  if not ((auth.uid() is null and session_user in ('postgres', 'supabase_admin')) or public.current_user_is_admin()) then
    raise exception 'Solo administradores pueden ejecutar la limpieza.';
  end if;

  delete from public.alerts
  where category in ('gruas', 'lluvia', 'sos')
    and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
    and created_at < now() - interval '12 days';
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

  return jsonb_build_object(
    'deleted_alerts', del_alerts,
    'deleted_shifts', del_shifts,
    'deleted_announcements', del_announcements,
    'deleted_logs', del_logs
  );
end;
$$;

grant execute on function public.cleanup_expired_records() to authenticated;
