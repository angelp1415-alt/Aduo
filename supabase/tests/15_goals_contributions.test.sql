-- Prueba de la migracion 2000 (metas y aportes). Requiere 0100..2000 y el esquema auth de Supabase.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/15_goals_contributions.test.sql   (transaccion con ROLLBACK)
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
  ua uuid := '00000000-0000-4000-8000-000020000001';
  uc uuid := '00000000-0000-4000-8000-000020000002';
  c1 uuid; c2 uuid; g1 uuid; k1 uuid; x text; n int;
begin
  insert into auth.users (id, email) values (ua, 'goal-a@example.test'), (uc, 'goal-c@example.test');
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  c1 := public.create_couple('Pareja A', 'Ana', 0);
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  c2 := public.create_couple('Pareja C', 'Carla', 0);
  reset role;

  assert not has_column_privilege('authenticated', 'public.goals', 'accumulated', 'UPDATE'), 'accumulated ya no es modificable';
  assert has_column_privilege('authenticated', 'public.goals', 'target_date', 'UPDATE')
     and has_column_privilege('authenticated', 'public.goals', 'is_paused', 'UPDATE'), 'fecha y pausa modificables';
  assert not has_column_privilege('authenticated', 'public.goal_contributions', 'goal_id', 'UPDATE')
     and not has_column_privilege('authenticated', 'public.goal_contributions', 'contributed_by', 'UPDATE')
     and has_column_privilege('authenticated', 'public.goal_contributions', 'amount', 'UPDATE'), 'GRANT de columnas del aporte';
  assert (select relrowsecurity from pg_class where oid = 'public.goal_contributions'::regclass), 'RLS activo';
  assert not has_table_privilege('anon', 'public.goal_contributions', 'SELECT'), 'anon sin acceso';

  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.goals (couple_id, name, target_total, monthly_contribution, target_date)
  values (c1, 'Viaje', 50000, 5000, '2027-06-30') returning id into g1;

  insert into public.goal_contributions (couple_id, goal_id, amount, contributed_on, note)
  values (c1, g1, 7500, '2026-12-10', 'Primer aporte') returning id into k1;
  assert (select contributed_by from public.goal_contributions where id = k1) = ua, 'aportante = quien inserta';
  assert (select sum(amount) from public.goal_contributions where goal_id = g1) = 7500, 'suma de aportes';

  x := pg_temp.try_sql(format($q$insert into public.goal_contributions (couple_id, goal_id, amount, contributed_on) values (%L, %L, 0, '2026-12-10')$q$, c1, g1));
  assert x like '23514%', 'monto > 0: ' || x;
  x := pg_temp.try_sql(format($q$insert into public.goal_contributions (couple_id, goal_id, amount, contributed_on) values (%L, %L, 'NaN', '2026-12-10')$q$, c1, g1));
  assert x like '23514%', 'sin NaN: ' || x;
  x := pg_temp.try_sql(format($q$insert into public.goal_contributions (couple_id, goal_id, amount, contributed_on, contributed_by) values (%L, %L, 10, '2026-12-10', %L)$q$, c1, g1, uc));
  assert x like '42501%' or x like '23503%', 'no se puede aportar a nombre de otro: ' || x;
  x := pg_temp.try_sql(format($q$update public.goal_contributions set goal_id = gen_random_uuid() where id = %L$q$, k1));
  assert x like '42501%', 'goal_id inmutable: ' || x;
  update public.goal_contributions set amount = 8000, note = 'Corregido' where id = k1;
  assert (select amount from public.goal_contributions where id = k1) = 8000, 'se puede corregir el monto';

  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  select count(*) into n from public.goal_contributions;
  assert n = 0, 'C no ve los aportes de A';
  select count(*) into n from public.goals;
  assert n = 0, 'C no ve las metas de A';
  x := pg_temp.try_sql(format($q$insert into public.goal_contributions (couple_id, goal_id, amount, contributed_on) values (%L, %L, 10, '2026-12-10')$q$, c1, g1));
  assert x like '42501%', 'C no puede aportar a la meta de A: ' || x;
  delete from public.goal_contributions where id = k1;
  reset role;
  assert (select count(*) from public.goal_contributions where id = k1) = 1, 'C no pudo borrar el aporte de A';

  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.goals where id = g1;
  reset role;
  assert (select count(*) from public.goal_contributions where goal_id = g1) = 0, 'al borrar la meta se borran sus aportes';

  set local role anon;
  x := pg_temp.try_sql($q$select * from public.goal_contributions$q$);
  assert x like '42501%', 'anon sin permiso: ' || x;
  reset role;
end $$;

rollback;
select 'OK 15_goals_contributions' as resultado;
