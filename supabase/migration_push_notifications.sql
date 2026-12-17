-- ============================================================================
-- COMUNA RIDER JUJUY — MIGRACIÓN INCREMENTAL: PUSH FCM, PREFERENCIAS Y ANTI-SPAM SQL
-- 1. Triggers BEFORE INSERT de rate limiting en alerts, shifts y directory_items
-- 2. Tablas push_tokens, notification_preferences y push_dispatch_log con RLS
-- 3. RPCs SECURITY DEFINER register_push_token y unregister_push_token
-- 4. Actualización de cleanup_expired_records() para purgar push_dispatch_log > 14 días
-- Idempotente y segura para ejecutar sobre la BD de producción existente.
-- ============================================================================

-- 1. Índices y Triggers Anti-Spam BEFORE INSERT
create index if not exists idx_alerts_user_created_at
  on public.alerts (user_id, created_at desc);

create index if not exists idx_shifts_user_created_at
  on public.shifts (user_id, created_at desc);

create index if not exists idx_directory_items_user_created
  on public.directory_items (user_id, created_at desc);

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

-- 2. Tablas de Notificaciones Push (FCM)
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

-- 3. Políticas RLS para push_tokens y notification_preferences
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

-- 4. RPCs SECURITY DEFINER para registro y baja de tokens FCM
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

-- 5. Actualización de cleanup_expired_records() incluyendo push_dispatch_log (> 14 días)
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
