-- 2200 (v0.9.0): "Empezar de cero". ENCIMA de 0100..2100. Idempotente. ASCII.
--
-- public.reset_my_space(): borra TODOS los datos del espacio de quien lo pide y lo deja como uno recien creado (categorias de la
-- plantilla en cero, ingreso en cero). Solo se permite cuando la persona esta SOLA en su espacio (un unico miembro activo):
--   - quien uso Aduo en modo Personal, o
--   - quien se quedo solo porque su pareja salio.
-- Con otra persona activa lanza 'not_alone': nadie puede borrar los datos de una pareja que sigue activa.
--
-- Que se borra (todo del espacio de la sesion): gastos, gastos fijos y sus vencimientos, metas y sus aportes, ajustes de ingreso,
-- cierres mensuales, fondo comun/reparto, categorias y grupos (se vuelven a crear de la plantilla) e invitaciones pendientes.
-- Tambien se retiran las filas de quienes YA salieron (sin gastos que las referencien ya no tienen sentido, y el Inicio dejaria de decir
-- "salio y sus gastos se conservan"). Que se conserva: la cuenta, el perfil (nombre), la moneda y zona (inmutables) y los dispositivos de
-- avisos de la persona. El nombre del espacio vuelve a 'Mis finanzas'.
-- Seguridad: SECURITY DEFINER con search_path vacio; la identidad sale de auth.uid() (nunca de un parametro); solo `authenticated`;
-- bloquea la fila de la pareja para serializar con altas y valida 'solo yo' DESPUES del bloqueo. Todo en UNA transaccion.

create or replace function public.reset_my_space()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_couple  uuid;
  v_active  integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select m.couple_id into v_couple
    from public.couple_members m
   where m.user_id = v_uid and m.left_at is null
   limit 1;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  perform 1 from public.couples c where c.id = v_couple for update;

  select count(*) into v_active
    from public.couple_members m
   where m.couple_id = v_couple and m.left_at is null;
  if v_active <> 1 then
    raise exception 'not_alone' using errcode = 'P0001';
  end if;

  delete from public.invitations          where couple_id = v_couple;
  delete from public.recurring_expenses   where couple_id = v_couple;   -- cascada: vencimientos
  delete from public.goals                where couple_id = v_couple;   -- cascada: aportes
  delete from public.expenses             where couple_id = v_couple;
  delete from public.income_adjustments   where couple_id = v_couple;
  delete from public.monthly_snapshots    where couple_id = v_couple;
  delete from public.couple_finance_settings where couple_id = v_couple;
  delete from public.categories           where couple_id = v_couple;
  delete from public.budget_groups        where couple_id = v_couple;
  delete from public.couple_members       where couple_id = v_couple and left_at is not null;

  perform private.seed_couple_template(v_couple);

  update public.couple_members set monthly_income = 0 where couple_id = v_couple and user_id = v_uid;
  update public.couples set name = 'Mis finanzas' where id = v_couple;
end $$;

revoke all on function public.reset_my_space() from public, anon;
grant execute on function public.reset_my_space() to authenticated;

notify pgrst, 'reload schema';
