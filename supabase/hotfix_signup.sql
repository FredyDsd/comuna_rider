-- ============================================================================
-- HOTFIX REGISTRO DE NUEVOS USUARIOS (SUPABASE AUTH)
-- Pegar y ejecutar en Supabase -> SQL Editor -> New query -> Run.
-- Permite que el trigger interno de Supabase Auth (supabase_auth_admin)
-- cree el perfil inicial del usuario al registrarse por Email o Google.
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

  target_is_founder := lower(coalesce(old.email, '')) = 'mfdiony@gmail.com' or old.score = 100;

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
