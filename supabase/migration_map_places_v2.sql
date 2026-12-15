-- ============================================================================
-- COMUNA RIDER JUJUY — MIGRACIÓN INCREMENTAL V2: map_places, Storage y Reportes
-- Ejecutar una vez en Supabase SQL Editor (sobre BD ya migrada con V1).
-- Script 100% idempotente.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. AJUSTES DE ESQUEMA, PRIVACIDAD RETROACTIVA Y LIMPIEZA DE LEGADO
-- ============================================================================

-- 1.1 Permitir user_id nullable con ON DELETE SET NULL para preservar lugares y notas comunitarias
do $$
declare
  fk_name text;
begin
  alter table public.map_places alter column user_id drop not null;
  for fk_name in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.map_places'::regclass
      and c.contype = 'f'
      and a.attname = 'user_id'
  loop
    execute format('alter table public.map_places drop constraint if exists %I', fk_name);
  end loop;
  alter table public.map_places
    add constraint map_places_user_id_fkey
    foreign key (user_id) references public.profiles(id) on delete set null;
exception when duplicate_object then null;
end $$;

do $$
declare
  fk_name text;
begin
  alter table public.map_place_notes alter column user_id drop not null;
  for fk_name in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.map_place_notes'::regclass
      and c.contype = 'f'
      and a.attname = 'user_id'
  loop
    execute format('alter table public.map_place_notes drop constraint if exists %I', fk_name);
  end loop;
  alter table public.map_place_notes
    add constraint map_place_notes_user_id_fkey
    foreign key (user_id) references public.profiles(id) on delete set null;
exception when duplicate_object then null;
end $$;

-- 1.2 Nuevo default de verified = false para altas futuras + bandera de verificación admin
alter table public.map_places add column if not exists verified_by_admin boolean not null default false;
alter table public.map_places alter column verified set default false;

-- 1.3 Privacidad retroactiva en clientes existentes (sin teléfono ni foto)
update public.map_places
set phone = null,
    image_url = null,
    updated_at = now()
where place_type = 'cliente'
  and (phone is not null or image_url is not null);

-- 1.4 Backfill residual idempotente de alerts (si hubiera filas sin migrar) y limpieza de ya migradas
do $$
declare
  r record;
  j jsonb;
  mapped_type text;
  safe_lat double precision;
  safe_lng double precision;
  safe_reports integer;
  new_place_id uuid;
  c jsonb;
  note_text text;
  note_author text;
begin
  for r in
    select *
    from public.alerts a
    where a.category in ('gomeria', 'cuponeros')
      and coalesce(a.badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
      and not exists (
        select 1 from public.map_places mp where mp.legacy_alert_id = a.id
      )
  loop
    begin
      if r.extra is not null and left(trim(r.extra), 1) = '{' then
        j := r.extra::jsonb;
      else
        j := '{}'::jsonb;
      end if;
    exception when others then
      j := '{}'::jsonb;
    end;

    if r.category = 'gomeria' then
      mapped_type := 'gomeria';
    elsif coalesce(j->>'subType', '') = 'negocio_local' then
      mapped_type := 'negocio';
    else
      mapped_type := 'cliente';
    end if;

    safe_lat := case when r.lat between -24.6 and -23.8 then r.lat else -24.1858 end;
    safe_lng := case when r.lng between -65.7 and -64.8 then r.lng else -65.2995 end;

    begin
      safe_reports := greatest(1, coalesce((j->>'reportsCount')::integer, r.confirm_count, 1));
    exception when others then
      safe_reports := greatest(1, coalesce(r.confirm_count, 1));
    end;

    new_place_id := null;

    insert into public.map_places (
      user_id, author_name, place_type, title, description, tag,
      phone, hours, address, zone, lat, lng, reports_count,
      verified, verified_by_admin, legacy_alert_id, created_at, updated_at
    )
    values (
      r.user_id,
      left(coalesce(nullif(trim(r.author_name), ''), 'Cadete Verificado'), 100),
      mapped_type,
      left(coalesce(nullif(trim(r.title), ''), 'Punto registrado'), 160),
      left(coalesce(r.description, ''), 1200),
      nullif(left(coalesce(j->>'tag', ''), 80), ''),
      case when mapped_type = 'cliente' then null else nullif(left(coalesce(j->>'phone', ''), 32), '') end,
      nullif(left(coalesce(j->>'hours', ''), 80), ''),
      nullif(left(coalesce(j->>'address', ''), 200), ''),
      left(coalesce(nullif(trim(r.zone), ''), 'Centro y Barrios'), 120),
      safe_lat,
      safe_lng,
      safe_reports,
      coalesce(r.verified, true),
      coalesce(r.verified, true),
      r.id,
      coalesce(r.created_at, now()),
      coalesce(r.created_at, now())
    )
    on conflict (legacy_alert_id) do nothing
    returning id into new_place_id;

    if new_place_id is not null and jsonb_typeof(j->'comments') = 'array' then
      for c in select * from jsonb_array_elements(j->'comments') loop
        note_text := left(trim(coalesce(c->>'text', '')), 400);
        if char_length(note_text) > 0 then
          note_author := left(coalesce(nullif(trim(c->>'author'), ''), 'Cadete Verificado'), 100);
          insert into public.map_place_notes (place_id, user_id, author_name, note, created_at)
          values (new_place_id, r.user_id, note_author, note_text, coalesce(r.created_at, now()));
        end if;
      end loop;
    end if;
  end loop;
end $$;

-- Eliminar de public.alerts las filas gomeria/cuponeros ya migradas a map_places
delete from public.alerts a
where a.category in ('gomeria', 'cuponeros')
  and coalesce(a.badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
  and exists (
    select 1 from public.map_places mp where mp.legacy_alert_id = a.id
  );

-- 1.5 Recalcular reports_count por autores únicos en lugares existentes (conservando verified = true)
update public.map_places p
set reports_count = 1 + coalesce((
      select count(distinct n.user_id)::integer
      from public.map_place_notes n
      where n.place_id = p.id
        and n.user_id is not null
        and n.user_id is distinct from p.user_id
    ), 0),
    verified_by_admin = coalesce(p.verified_by_admin, false) or coalesce(p.verified, false);

-- 1.6 Actualizar constraint de imagen (Storage del proyecto o base64 legado existente)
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

-- ============================================================================
-- 2. ÍNDICES DE RENDIMIENTO Y RATE LIMIT
-- ============================================================================
create index if not exists idx_map_places_user_created on public.map_places (user_id, created_at desc);
create index if not exists idx_map_place_notes_user_created on public.map_place_notes (user_id, created_at desc);

-- ============================================================================
-- 3. TABLA DE REPORTES COMUNITARIOS: map_place_reports
-- ============================================================================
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

alter table public.map_place_reports enable row level security;

create unique index if not exists uq_map_place_reports_open_place
  on public.map_place_reports (reporter_id, place_id)
  where status = 'open' and note_id is null;

create unique index if not exists uq_map_place_reports_open_note
  on public.map_place_reports (reporter_id, note_id)
  where status = 'open' and note_id is not null;

create index if not exists idx_map_place_reports_status_created
  on public.map_place_reports (status, created_at desc);

create index if not exists idx_map_place_reports_reporter_created
  on public.map_place_reports (reporter_id, created_at desc);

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

-- ============================================================================
-- 4. FUNCIONES AUXILIARES Y TRIGGERS ENDURECIDOS
-- ============================================================================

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

grant execute on function public.map_place_has_third_party_notes(uuid, uuid) to authenticated;

-- Políticas RLS actualizadas en map_places (15 min para los 3 tipos si no hay notas ajenas)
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

-- 4.1 Trigger BEFORE INSERT en map_places (anti-spoofing, privacidad cliente, Storage y rate limit)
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

-- 4.2 Trigger BEFORE UPDATE en map_places (fix de colisión con notas + 15 min en 3 tipos)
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

  -- Bypass seguro únicamente cuando proviene de sync_map_place_on_note_insert/delete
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

-- 4.3 Trigger BEFORE INSERT en map_place_notes (anti-spoofing y rate limit + cooldown)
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

-- 4.4 Recalcular reports_count por autores únicos + auto-verificación (3 usuarios distintos)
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

drop trigger if exists trg_sync_map_place_on_note_insert on public.map_place_notes;
create trigger trg_sync_map_place_on_note_insert
  after insert on public.map_place_notes
  for each row execute procedure public.sync_map_place_on_note_insert();

drop trigger if exists trg_sync_map_place_on_note_delete on public.map_place_notes;
create trigger trg_sync_map_place_on_note_delete
  after delete on public.map_place_notes
  for each row execute procedure public.sync_map_place_on_note_delete();

-- 4.5 Trigger BEFORE INSERT en map_place_reports (anti-spoofing y rate limit)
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
-- 5. SUPABASE STORAGE: BUCKET map-place-photos Y POLÍTICAS RLS
-- ============================================================================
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
