-- ============================================================================
-- COMUNA RIDER JUJUY — MIGRACIÓN PERMANENTE: map_places + map_place_notes
-- Ejecutar una vez en Supabase SQL Editor. Script 100% idempotente.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. TABLAS PERMANENTES PARA LUGARES DEL MAPA Y SU HISTORIAL DE NOTAS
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

alter table public.map_places add column if not exists image_url text;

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
-- 2. CONSTRAINTS E ÍNDICES
-- ============================================================================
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

-- ============================================================================
-- 3. POLÍTICAS RLS ENDURECIDAS
-- ============================================================================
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
-- 4. TRIGGERS DE SEGURIDAD Y SINCRONIZACIÓN DE CONTADOR
-- ============================================================================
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

-- Desactivar trigger de inserción durante el backfill para no duplicar reports_count
drop trigger if exists trg_sync_map_place_on_note_insert on public.map_place_notes;
drop trigger if exists trg_sync_map_place_on_note_delete on public.map_place_notes;

-- ============================================================================
-- 5. BACKFILL IDEMPOTENTE DESDE public.alerts (gomeria / cuponeros)
-- ============================================================================
do $$
declare
  r record;
  j jsonb;
  mapped_type text;
  safe_lat double precision;
  safe_lng double precision;
  new_place_id uuid;
  c jsonb;
  note_text text;
  note_author text;
begin
  for r in
    select *
    from public.alerts
    where category in ('gomeria', 'cuponeros')
      and coalesce(badge, '') not in ('🚩 Reporte Feria', '📢 Aviso Admin')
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

    safe_lat := case
      when r.lat between -24.6 and -23.8 then r.lat
      else -24.1858
    end;
    safe_lng := case
      when r.lng between -65.7 and -64.8 then r.lng
      else -65.2995
    end;

    new_place_id := null;

    insert into public.map_places (
      user_id,
      author_name,
      place_type,
      title,
      description,
      tag,
      phone,
      hours,
      address,
      zone,
      lat,
      lng,
      reports_count,
      verified,
      legacy_alert_id,
      created_at,
      updated_at
    )
    values (
      r.user_id,
      left(coalesce(nullif(trim(r.author_name), ''), 'Cadete Verificado'), 100),
      mapped_type,
      left(coalesce(nullif(trim(r.title), ''), 'Punto registrado'), 160),
      left(coalesce(r.description, ''), 1200),
      nullif(left(coalesce(j->>'tag', ''), 80), ''),
      nullif(left(coalesce(j->>'phone', ''), 32), ''),
      nullif(left(coalesce(j->>'hours', ''), 80), ''),
      nullif(left(coalesce(j->>'address', ''), 200), ''),
      left(coalesce(nullif(trim(r.zone), ''), 'Centro y Barrios'), 120),
      safe_lat,
      safe_lng,
      greatest(1, coalesce((j->>'reportsCount')::integer, r.confirm_count, 1)),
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
          insert into public.map_place_notes (
            place_id,
            user_id,
            author_name,
            note,
            created_at
          )
          values (
            new_place_id,
            r.user_id,
            note_author,
            note_text,
            coalesce(r.created_at, now())
          );
        end if;
      end loop;
    end if;
  end loop;
end $$;

-- Re-activar triggers luego del backfill
create trigger trg_sync_map_place_on_note_insert
  after insert on public.map_place_notes
  for each row execute procedure public.sync_map_place_on_note_insert();

create trigger trg_sync_map_place_on_note_delete
  after delete on public.map_place_notes
  for each row execute procedure public.sync_map_place_on_note_delete();

-- ============================================================================
-- 6. REALTIME PUBLICATION
-- ============================================================================
do $$
begin
  alter publication supabase_realtime add table public.map_places;
exception when duplicate_object then null; end $$;
do $$
begin
  alter publication supabase_realtime add table public.map_place_notes;
exception when duplicate_object then null; end $$;
