-- ============================================================================
-- COMUNA RIDER JUJUY — MIGRACIÓN INCREMENTAL: CARGA RÁPIDA DE CONTROLES
-- Tablas control_presets y control_import_logs, try_parse_jsonb, RLS,
-- RPC atómica publish_control_batch y endurecimiento de cleanup_expired_records.
-- Idempotente y segura para ejecutar sobre la BD de producción existente.
-- ============================================================================

-- 1. Función auxiliar segura para parsear alerts.extra (text) sin romper con texto legacy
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

-- 2. Tabla de Puntos Frecuentes de controles policiales en Jujuy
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

create index if not exists idx_control_presets_active_usage
  on public.control_presets (is_active, usage_count desc);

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

-- 3. Tabla de auditoría y anti-doble-pegado entre Administradores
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

create index if not exists idx_control_import_logs_hash_time
  on public.control_import_logs (text_hash, created_at desc);

-- 4. Políticas RLS exclusivas de Administradores no baneados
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

-- 5. RPC Atómica de publicación/confirmación/limpieza de lotes de controles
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

-- 6. Endurecer cleanup_expired_records() a Super Admin e incluir purga de control_import_logs > 30 días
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

  return jsonb_build_object(
    'deleted_alerts', del_alerts,
    'deleted_shifts', del_shifts,
    'deleted_announcements', del_announcements,
    'deleted_logs', del_logs,
    'deleted_control_import_logs', del_control_import_logs
  );
end;
$$;

grant execute on function public.cleanup_expired_records() to authenticated;

-- 7. Seed inicial de 9 esquinas clásicas de Jujuy (editables desde /moderador)
insert into public.control_presets (name, aliases, zone, lat, lng)
values
  ('Puente Lavalle', array['puente lavalle', 'el puente', 'lavalle'], 'Centro y Barrios', -24.1912, -65.3014),
  ('Rotonda Chango Más', array['chango mas', 'rotonda chango mas', 'coronel arias'], 'Centro y Barrios', -24.1985, -65.2912),
  ('Puente Senador Pérez', array['puente senador perez', 'senador perez'], 'Centro y Barrios', -24.1818, -65.2975),
  ('Puente San Martín', array['puente san martin', 'san martin'], 'Centro y Barrios', -24.1806, -65.3065),
  ('Parque San Martín', array['parque san martin', 'el parque'], 'Centro y Barrios', -24.1868, -65.3125),
  ('Plaza Belgrano / Centro', array['plaza belgrano', 'microcentro', 'casa de gobierno'], 'Centro y Barrios', -24.1858, -65.2995),
  ('Nueva Terminal / Ruta 9', array['nueva terminal', 'terminal', 'ruta 9'], 'Alto Comedero', -24.2145, -65.2755),
  ('Av. Forestal / Alto Comedero', array['av forestal', 'forestal', 'alto comedero'], 'Alto Comedero', -24.2385, -65.2595),
  ('Av. Martijena / Palpalá', array['av martijena', 'martijena', 'palpala', 'rotonda palpala'], 'Palpalá', -24.2565, -65.2115)
on conflict (name) do nothing;
