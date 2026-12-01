-- ============================================================================
-- COMUNA RIDER JUJUY — ROLLBACK DE ENDURECIMIENTO (SOLO EMERGENCIA)
-- Ejecutar únicamente si necesitás revertir triggers o políticas nuevas
-- sin perder las tablas ni los datos existentes.
-- ============================================================================

drop trigger if exists trg_enforce_profile_security on public.profiles;
drop trigger if exists trg_enforce_alert_update_security on public.alerts;
drop function if exists public.enforce_profile_security();
drop function if exists public.enforce_alert_update_security();

drop policy if exists "Usuario o admin ve perfiles" on public.profiles;
create policy "Perfiles visibles para todos"
  on public.profiles for select
  using (true);

drop policy if exists "Mapa público visible para visitantes y ciudadanos" on public.alerts;
drop policy if exists "Alertas Nivel 2+ visibles para cadetes" on public.alerts;
drop policy if exists "Reportes y alertas visibles para admin" on public.alerts;
create policy "Alertas visibles para todos (incluyendo visitantes)"
  on public.alerts for select
  using (true);

drop policy if exists "Cadetes verificados ven turnos" on public.shifts;
create policy "Turnos visibles para todos"
  on public.shifts for select
  using (true);

drop policy if exists "Cadetes verificados ven feria" on public.directory_items;
create policy "Directorio y mercado visible para todos"
  on public.directory_items for select
  using (true);
