-- ============================================================================
-- COMUNA RIDER JUJUY — MIGRACIÓN INCREMENTAL: CIUDADANO SOLO CONTROLES
-- Ejecutar en Supabase SQL Editor una vez. Idempotente y segura.
-- Restringe a cuentas Nivel 1 (ciudadano) a ver Calles/Gomerías en solo lectura
-- y publicar/interactuar únicamente en Controles de Policía (alerts.category = 'gruas').
-- ============================================================================

-- 1. ALERTS: Nivel 1 solo inserta, confirma/vota y borra sus propios controles ('gruas')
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

-- 2. MAP_PLACES: solo cadetes verificados (N2+) o admin crean, editan o borran lugares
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

-- 3. MAP_PLACE_REPORTS: solo cadetes verificados (N2+) reportan lugares o notas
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

-- 4. STORAGE (map-place-photos): solo cadetes verificados (N2+) o admin escriben fotos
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
