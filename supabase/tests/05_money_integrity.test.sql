-- Prueba de la migracion 0800: CHECK "no NaN" en columnas de dinero y vistas de ingreso sin overflow.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/05_money_integrity.test.sql
-- Requiere migraciones 0100..0800 aplicadas y esquema auth de Supabase. Transaccion con ROLLBACK final.
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

do $$
declare
  a uuid := '00000000-0000-4000-8000-0000000005a1';  -- pareja 1, creador
  b uuid := '00000000-0000-4000-8000-0000000005a2';  -- pareja 1, invitado
  couple1 uuid; v_code text; cat uuid;
  m0 date := date_trunc('month', current_date)::date;
  ok boolean; n int;
  v_max constant numeric := 9999999999.99;
begin
  insert into auth.users (id, email) values (a, 'mi-a@example.test'), (b, 'mi-b@example.test');

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  couple1 := public.create_couple('P1', 'A', 1000);
  select i.code into v_code from public.create_invitation(24) i;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = couple1, 'B debe unirse a P1';

  ---------------------------------------------------------------- 1) NaN rechazado (como lo enviaria PostgREST: string 'NaN')
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  -- sanity: NaN cumple los CHECK viejos (>= 0 / > 0); por eso hace falta el nuevo
  assert 'NaN'::numeric(12,2) >= 0 and 'NaN'::numeric(12,2) > 0, 'premisa: NaN pasa >= 0 y > 0';

  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'sumar', 'NaN', 'nan'); exception when check_violation then ok := true; end;
  assert ok, 'ajuste con amount NaN debe fallar';

  ok := false;
  begin update public.couple_members set monthly_income = 'NaN' where user_id = a;
  exception when check_violation then ok := true; end;
  assert ok, 'ingreso base NaN debe fallar';

  select id into cat from public.categories where couple_id = couple1 and name = 'Luz';
  ok := false;
  begin update public.categories set planned_amount = 'NaN' where id = cat;
  exception when check_violation then ok := true; end;
  assert ok, 'planned_amount NaN debe fallar';

  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat, a, 'NaN');
  exception when check_violation then ok := true; end;
  assert ok, 'gasto NaN debe fallar';

  -- mes fuera de 2000-01..2100-12 rechazado (alineado con validation.ts monthFirstField)
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, date '1999-12-01', 'sumar', 1, 'viejo'); exception when check_violation then ok := true; end;
  assert ok, 'mes < 2000-01 debe fallar';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, date '2101-01-01', 'sumar', 1, 'futuro'); exception when check_violation then ok := true; end;
  assert ok, 'mes > 2100-12 debe fallar';
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, date '2100-12-01', 'sumar', 1, 'limite');
  delete from public.income_adjustments where couple_id = couple1 and label = 'limite';

  ---------------------------------------------------------------- 2) sin overflow en ingreso efectivo ni totales
  update public.couple_members set monthly_income = v_max where user_id = a;
  get diagnostics n = row_count; assert n = 1, 'A fija ingreso maximo';
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m0, 'sumar', v_max, 'Bono enorme'),
           (couple1, a, m0, 'sumar', v_max, 'Otro bono enorme');

  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  update public.couple_members set monthly_income = v_max where user_id = b;

  -- B (la pareja, que no puede borrar los ajustes de A) sigue pudiendo leer las vistas
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = v_max, 'effective_income acotado al maximo';
  assert (select added from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = v_max, 'added acotado al maximo';
  assert (select count(*) from public.v_member_monthly_income where couple_id = couple1) >= 2, 'vista completa legible';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m0) = v_max,
         'total_income acotado (2 miembros al maximo)';
  assert (select count(*) from public.v_monthly_totals where couple_id = couple1) >= 1, 'totales legibles';

  -- NaN tampoco entra por UPDATE de un ajuste existente
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  ok := false;
  begin update public.income_adjustments set amount = 'NaN' where couple_id = couple1 and label = 'Bono enorme';
  exception when check_violation then ok := true; end;
  assert ok, 'update de ajuste a NaN debe fallar';

  -- restar enorme: el efectivo sigue en [0, max]
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m0, 'restar', v_max, 'r1'), (couple1, a, m0, 'restar', v_max, 'r2'),
           (couple1, a, m0, 'restar', v_max, 'r3'), (couple1, a, m0, 'restar', v_max, 'r4');
  assert (select subtracted from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = v_max, 'subtracted acotado';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = 0, 'negativo => 0';

  ---------------------------------------------------------------- 3) catalogo: constraints, vistas y grants
  reset role;
  assert (select count(*) from pg_constraint where conname in (
            'ck_couple_members_income_not_nan', 'ck_income_adjustments_amount_not_nan', 'ck_categories_planned_not_nan',
            'ck_expenses_amount_not_nan', 'ck_goals_amounts_not_nan', 'ck_monthly_snapshots_amounts_not_nan',
            'ck_income_adjustments_month_range')
            and contype = 'c' and convalidated) = 7, '6 CHECK no-NaN + rango de mes validados';
  assert (select reloptions @> array['security_invoker=true'] from pg_class
           where oid = 'public.v_member_monthly_income'::regclass), 'v_member_monthly_income sigue security_invoker';
  assert (select reloptions @> array['security_invoker=true'] from pg_class
           where oid = 'public.v_monthly_totals'::regclass), 'v_monthly_totals sigue security_invoker';
  assert has_table_privilege('authenticated', 'public.v_member_monthly_income', 'SELECT'), 'authenticated lee la vista';
  assert not has_table_privilege('anon', 'public.v_member_monthly_income', 'SELECT'), 'anon no lee la vista';
  assert not has_table_privilege('authenticated', 'public.v_monthly_totals', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
         'v_monthly_totals solo SELECT';

  raise notice 'OK 05_money_integrity';
end $$;

rollback;
