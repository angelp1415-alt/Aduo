-- Prueba de la migracion 1900 (gastos recurrentes). Requiere 0100..1900 y el esquema auth de Supabase.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/14_recurring_expenses.test.sql   (transaccion con ROLLBACK)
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
  ua uuid := '00000000-0000-4000-8000-000019000001';
  uc uuid := '00000000-0000-4000-8000-000019000002';
  c1 uuid; c2 uuid; cat1 uuid; rec uuid; exp1 uuid; x text; n int;
begin
  insert into auth.users (id, email) values (ua, 'rec-a@example.test'), (uc, 'rec-c@example.test');

  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  c1 := public.create_couple('Pareja A', 'Ana', 0);
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  c2 := public.create_couple('Pareja C', 'Carla', 0);
  reset role;

  select id into cat1 from public.categories where couple_id = c1 limit 1;
  assert cat1 is not null, 'la pareja A tiene categorias';

  -- estructura: RLS activo y columnas inmutables para clientes
  assert (select relrowsecurity from pg_class where oid = 'public.recurring_expenses'::regclass)
     and (select relrowsecurity from pg_class where oid = 'public.recurring_occurrences'::regclass), 'RLS activo';
  assert not has_column_privilege('authenticated', 'public.recurring_expenses', 'couple_id', 'UPDATE')
     and not has_column_privilege('authenticated', 'public.recurring_expenses', 'start_month', 'UPDATE')
     and has_column_privilege('authenticated', 'public.recurring_expenses', 'amount', 'UPDATE'), 'GRANT de columnas';
  assert not has_function_privilege('anon', 'public.confirm_recurring(uuid,date,date,numeric)', 'EXECUTE')
     and has_function_privilege('authenticated', 'public.confirm_recurring(uuid,date,date,numeric)', 'EXECUTE'), 'ACL';

  -- A crea un gasto fijo
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.recurring_expenses (couple_id, category_id, paid_by, amount, day_of_month, note, start_month)
  values (c1, cat1, ua, 25000, 5, 'Renta', '2026-12-01') returning id into rec;

  -- restricciones
  x := pg_temp.try_sql(format($q$insert into public.recurring_expenses (couple_id, category_id, paid_by, amount, day_of_month, start_month) values (%L, %L, %L, 0, 5, '2026-12-01')$q$, c1, cat1, ua));
  assert x like '23514%', 'monto > 0: ' || x;
  x := pg_temp.try_sql(format($q$insert into public.recurring_expenses (couple_id, category_id, paid_by, amount, day_of_month, start_month) values (%L, %L, %L, 10, 32, '2026-12-01')$q$, c1, cat1, ua));
  assert x like '23514%', 'dia 1..31: ' || x;
  x := pg_temp.try_sql(format($q$insert into public.recurring_expenses (couple_id, category_id, paid_by, amount, day_of_month, start_month) values (%L, %L, %L, 10, 5, '2026-12-15')$q$, c1, cat1, ua));
  assert x like '23514%', 'start_month = primer dia: ' || x;

  -- confirmar: crea el gasto y el vencimiento en una transaccion
  exp1 := public.confirm_recurring(rec, '2026-12-01', '2026-12-05');
  assert exp1 is not null, 'devuelve el id del gasto';
  assert (select amount from public.expenses where id = exp1) = 25000, 'monto del fijo';
  assert (select note from public.expenses where id = exp1) = 'Renta', 'nota del fijo';
  assert (select status from public.recurring_occurrences where recurring_id = rec and due_month = '2026-12-01') = 'confirmed', 'vencimiento confirmado';

  -- no se puede confirmar dos veces el mismo mes (y NO queda un gasto huerfano)
  select count(*) into n from public.expenses where couple_id = c1;
  x := pg_temp.try_sql(format($q$select public.confirm_recurring(%L, '2026-12-01', '2026-12-05')$q$, rec));
  assert x like '23505%', 'doble confirmacion: ' || x;
  assert (select count(*) from public.expenses where couple_id = c1) = n, 'sin gasto duplicado';

  -- otro monto, otro mes
  exp1 := public.confirm_recurring(rec, '2027-01-01', '2027-01-05', 26000);
  assert (select amount from public.expenses where id = exp1) = 26000, 'monto cambiado al confirmar';

  -- omitir
  perform public.skip_recurring(rec, '2027-02-01');
  assert (select status from public.recurring_occurrences where recurring_id = rec and due_month = '2027-02-01') = 'skipped', 'omitido';
  x := pg_temp.try_sql(format($q$select public.skip_recurring(%L, '2027-02-01')$q$, rec));
  assert x like '23505%', 'doble omision: ' || x;

  -- validaciones
  x := pg_temp.try_sql(format($q$select public.confirm_recurring(%L, '2027-03-15', '2027-03-05')$q$, rec));
  assert x like '22023%', 'mes debe ser primer dia: ' || x;
  x := pg_temp.try_sql(format($q$select public.confirm_recurring(%L, '2027-03-01', '2027-03-05', 0)$q$, rec));
  assert x like '22023%', 'monto invalido: ' || x;

  -- aislamiento: C no ve ni toca lo de A
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  select count(*) into n from public.recurring_expenses;
  assert n = 0, 'C no ve los fijos de A';
  x := pg_temp.try_sql(format($q$select public.confirm_recurring(%L, '2027-03-01', '2027-03-05')$q$, rec));
  assert x like 'P0002%', 'C no puede confirmar el fijo de A: ' || x;
  x := pg_temp.try_sql(format($q$insert into public.recurring_expenses (couple_id, category_id, paid_by, amount, day_of_month, start_month) values (%L, %L, %L, 10, 5, '2026-12-01')$q$, c1, cat1, uc));
  assert x like '42501%' or x like '23503%', 'C no puede crear fijos en la pareja de A: ' || x;
  x := pg_temp.try_sql(format($q$insert into public.recurring_occurrences (recurring_id, couple_id, due_month, status) values (%L, %L, '2027-04-01', 'skipped')$q$, rec, c1));
  assert x like '42501%', 'C no puede resolver vencimientos de A: ' || x;

  -- anon: sin permiso
  reset role;
  set local role anon;
  x := pg_temp.try_sql(format($q$select public.skip_recurring(%L, '2027-05-01')$q$, rec));
  assert x like '42501%', 'anon sin permiso: ' || x;
  reset role;
end $$;

rollback;
select 'OK 14_recurring_expenses' as resultado;
