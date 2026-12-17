-- Prueba de la migracion 2200 (empezar de cero). Requiere 0100..2200 y el esquema auth de Supabase.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/17_reset_my_space.test.sql   (transaccion con ROLLBACK)
begin;

create function pg_temp.try_sql(q text) returns text
  language plpgsql
as $$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlstate || '::' || sqlerrm;
end $$;

do $$
declare
  ua uuid := '00000000-0000-4000-8000-000022000001';
  ub uuid := '00000000-0000-4000-8000-000022000002';
  uc uuid := '00000000-0000-4000-8000-000022000003';
  c1 uuid; c3 uuid; cat1 uuid; goal1 uuid; v_code text; x text; n int; n_before int;
begin
  insert into auth.users (id, email) values (ua, 'rs-a@example.test'), (ub, 'rs-b@example.test'), (uc, 'rs-c@example.test');

  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  c1 := public.create_couple('Pareja A', 'Ana', 1000);
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  c3 := public.create_couple('Pareja C', 'Carla', 0);
  insert into public.expenses (couple_id, category_id, paid_by, amount, spent_on)
    select c3, id, uc, 99, '2026-12-01' from public.categories where couple_id = c3 limit 1;
  reset role;

  assert not has_function_privilege('anon', 'public.reset_my_space()', 'EXECUTE')
     and has_function_privilege('authenticated', 'public.reset_my_space()', 'EXECUTE'), 'ACL';

  -- A carga datos en su espacio
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select id into cat1 from public.categories where couple_id = c1 order by sort_order limit 1;
  insert into public.expenses (couple_id, category_id, paid_by, amount, spent_on) values (c1, cat1, ua, 1500, '2026-12-02'), (c1, cat1, ua, 300, '2026-12-03');
  insert into public.goals (couple_id, name, target_total) values (c1, 'Viaje', 5000) returning id into goal1;
  insert into public.goal_contributions (couple_id, goal_id, amount, contributed_on) values (c1, goal1, 100, '2026-12-04');
  insert into public.recurring_expenses (couple_id, category_id, paid_by, amount, day_of_month, start_month) values (c1, cat1, ua, 200, 5, '2026-11-01');
  update public.categories set planned_amount = 700 where id = cat1;

  -- con otra persona ACTIVA no se puede reiniciar y no se borra nada
  select i.code into v_code from public.create_invitation(24) i;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = c1, 'B se une';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  x := pg_temp.try_sql($q$select public.reset_my_space()$q$);
  assert x like 'P0001%not_alone%', 'con pareja activa: not_alone: ' || x;
  select count(*) into n from public.expenses where couple_id = c1;
  assert n = 2, 'no se borro nada';

  -- B sale: ahora A esta solo y puede reiniciar
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  perform public.leave_couple();
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  perform public.reset_my_space();
  reset role;

  assert (select count(*) from public.expenses where couple_id = c1) = 0, 'gastos borrados';
  assert (select count(*) from public.goals where couple_id = c1) = 0, 'metas borradas';
  assert (select count(*) from public.goal_contributions where couple_id = c1) = 0, 'aportes borrados';
  assert (select count(*) from public.recurring_expenses where couple_id = c1) = 0, 'fijos borrados';
  assert (select count(*) from public.categories where couple_id = c1) > 0, 'categorias de la plantilla recreadas';
  assert (select count(*) from public.categories where couple_id = c1 and planned_amount <> 0) = 0, 'montos planeados en cero';
  assert (select monthly_income from public.couple_members where couple_id = c1 and user_id = ua) = 0, 'ingreso en cero';
  assert (select name from public.couples where id = c1) = 'Mis finanzas', 'nombre del espacio';
  assert (select count(*) from public.couple_members where couple_id = c1 and user_id = ua and left_at is null and profile_completed) = 1, 'A sigue activa con su perfil';
  assert (select count(*) from public.couple_members where couple_id = c1 and user_id = ub) = 0, 'la fila de quien salio se retira';
  -- moneda inmutable intacta
  assert (select currency from public.couples where id = c1) = 'DOP', 'moneda intacta';

  -- aislamiento: lo de C no se toco
  assert (select count(*) from public.expenses where couple_id = c3) = 1, 'el espacio de C intacto';

  -- se puede reiniciar de nuevo (idempotente) y C (sola) tambien, sin tocar a A
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.reset_my_space();
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  perform public.reset_my_space();
  reset role;
  assert (select count(*) from public.expenses where couple_id = c3) = 0, 'C reinicio lo suyo';
  assert (select count(*) from public.categories where couple_id = c1) = (select count(*) from public.categories where couple_id = c3), 'misma plantilla en ambos';

  -- sin sesion y anon
  set local role anon;
  x := pg_temp.try_sql($q$select public.reset_my_space()$q$);
  assert x like '42501%', 'anon sin permiso: ' || x;
  reset role;
end $$;

rollback;
select 'OK 17_reset_my_space' as resultado;
