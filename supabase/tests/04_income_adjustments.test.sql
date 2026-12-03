-- Prueba de la migracion 0700: income_adjustments (RLS, FKs compuestas, unicidad de 'reemplazar'),
-- ingreso efectivo por miembro y mes, totales con ingreso efectivo y todo en cero sin divisiones por cero.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/04_income_adjustments.test.sql
-- Requiere migraciones 0100..0700 aplicadas y esquema auth de Supabase. Transaccion con ROLLBACK final.
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

do $$
declare
  a uuid := '00000000-0000-4000-8000-0000000001a1';  -- pareja 1, creador (ingreso base 1000)
  b uuid := '00000000-0000-4000-8000-0000000001a2';  -- pareja 1, invitado (ingreso base 500)
  c uuid := '00000000-0000-4000-8000-0000000001c1';  -- pareja 2 (todo en cero)
  d uuid := '00000000-0000-4000-8000-0000000001d1';  -- sin pareja
  couple1 uuid; couple2 uuid; v_code text;
  m0 date := date_trunc('month', current_date)::date;                              -- mes actual
  m1 date := (date_trunc('month', current_date) - interval '1 month')::date;
  m2 date := (date_trunc('month', current_date) - interval '2 months')::date;
  m3 date := (date_trunc('month', current_date) - interval '3 months')::date;
  m4 date := (date_trunc('month', current_date) - interval '4 months')::date;
  m5 date := (date_trunc('month', current_date) - interval '5 months')::date;
  adj_a uuid; adj_b uuid; cat_c uuid;
  ok boolean; n int; v numeric; t text; p text;
begin
  insert into auth.users (id, email) values
    (a, 'g-a@example.test'), (b, 'g-b@example.test'), (c, 'g-c@example.test'), (d, 'g-d@example.test');

  ---------------------------------------------------------------- preparacion: parejas e ingresos base
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  couple1 := public.create_couple('P1', 'A', 1000);
  select i.code into v_code from public.create_invitation(24) i;

  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = couple1, 'B debe unirse a P1';
  update public.couple_members set monthly_income = 500 where user_id = b;
  get diagnostics n = row_count; assert n = 1, 'B fija su ingreso base';

  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  couple2 := public.create_couple('P2', 'C', 0);   -- todo en cero

  ---------------------------------------------------------------- 0) create_couple: sin nombres inventados
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.create_couple('   ', 'D', 0); exception when others then ok := sqlerrm = 'invalid_name'; end;
  assert ok, 'nombre de pareja vacio => invalid_name';
  ok := false;
  begin perform public.create_couple('P', '', 0); exception when others then ok := sqlerrm = 'invalid_name'; end;
  assert ok, 'nombre propio vacio => invalid_name';
  ok := false;
  begin perform public.create_couple(null, null, 0); exception when others then ok := sqlerrm = 'invalid_name'; end;
  assert ok, 'nombres nulos => invalid_name';
  reset role;
  assert not exists (select 1 from public.couple_members where user_id = d), 'D sigue sin pareja tras los rechazos';
  set local role authenticated;

  ---------------------------------------------------------------- 1) ajustes propios (A) y casos de ingreso efectivo
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);

  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m1, 'sumar', 200, 'Bono') returning id into adj_a;
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label, note)
    values (couple1, a, m1, 'sumar', 50, 'Extra', 'horas extra');
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m2, 'restar', 300, 'Prestamo');
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label) values
    (couple1, a, m3, 'reemplazar', 400, 'Sueldo menor'),
    (couple1, a, m3, 'sumar',      100, 'Extra');
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m4, 'restar', 5000, 'Descuento enorme');
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m5, 'reemplazar', 0, 'Sin sueldo');   -- reemplazar con 0 es valido y NO cae al base

  -- casos: sin ajustes / sumar / restar / reemplazar+sumar / negativo -> 0 / reemplazar 0
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = 1000.00, 'sin ajustes: ingreso base';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m1) = 1250.00, 'sumar 200 + 50 sobre 1000';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m2) = 700.00, 'restar 300 sobre 1000';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m3) = 500.00, 'reemplazar 400 + sumar 100';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m4) = 0.00, 'negativo => 0 (greatest)';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m5) = 0.00, 'reemplazar 0 => 0, no el base';
  -- columnas auxiliares coherentes
  assert (select base_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m3) = 1000.00, 'base_income intacto en la fila';
  assert (select replace_amount from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m3) = 400.00, 'replace_amount';
  assert (select replace_amount from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m1) is null, 'sin reemplazo => NULL';
  assert (select added from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m1) = 250.00, 'added = 250';
  -- una sola fila por (miembro, mes)
  assert (select count(*) from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m1) = 1, 'una fila por miembro y mes';

  -- A edita un ajuste propio de un mes pasado (permitido) y lo recalcula
  update public.income_adjustments set amount = 300 where id = adj_a;
  get diagnostics n = row_count; assert n = 1, 'A edita su ajuste de un mes pasado';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m1) = 1350.00, 'recalculo tras editar';
  update public.income_adjustments set amount = 200 where id = adj_a;

  ---------------------------------------------------------------- 2) B: ajustes propios si, ajenos no
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);

  -- B ve los ajustes de A (la pareja lee todo)
  assert (select count(*) from public.income_adjustments where couple_id = couple1 and member_id = a) = 7, 'B ve ajustes de A';

  -- B no inserta para A
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'sumar', 10, 'x');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B no puede insertar ajustes a nombre de A';
  -- ni suplantando created_by
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label, created_by)
        values (couple1, b, m0, 'sumar', 10, 'x', a);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'created_by suplantado debe fallar';
  -- B no edita ni borra ajustes de A (0 filas)
  update public.income_adjustments set amount = 999999 where id = adj_a;
  get diagnostics n = row_count; assert n = 0, 'B no edita ajuste de A';
  delete from public.income_adjustments where id = adj_a;
  get diagnostics n = row_count; assert n = 0, 'B no borra ajuste de A';

  -- B si inserta los suyos (incluido un reemplazar en el mismo mes que A: unicidad es por miembro)
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, b, m1, 'sumar', 100, 'Venta') returning id into adj_b;
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, b, m3, 'reemplazar', 300, 'Medio tiempo');
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = b and month = m1) = 600.00, 'B: 500 + 100';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = b and month = m3) = 300.00, 'B: reemplazar 300';

  -- couple_id, member_id y created_by inmutables (privilegio de columna)
  ok := false;
  begin update public.income_adjustments set couple_id = couple2 where id = adj_b;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'couple_id no debe ser actualizable';
  ok := false;
  begin update public.income_adjustments set member_id = a where id = adj_b;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'member_id no debe ser actualizable';
  ok := false;
  begin update public.income_adjustments set created_by = a where id = adj_b;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'created_by no debe ser actualizable';

  ---------------------------------------------------------------- 3) totales de la pareja con ingreso efectivo
  -- m0: A 1000 + B 500; m1: A 1250 + B 600; m3: A 500 + B 300; todo plan = 0
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m0) = 1500.00, 'total m0';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m1) = 1850.00, 'total m1';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m3) = 800.00, 'total m3 (reemplazos)';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m4) = 500.00, 'm4: A 0 (negativo->0) + B 500';
  assert (select total_planned from public.v_monthly_totals where couple_id = couple1 and month = m1) = 0.00, 'plan en cero';
  assert (select surplus_planned from public.v_monthly_totals where couple_id = couple1 and month = m1) = 1850.00, 'sobrante = ingreso - 0';
  assert (select surplus_real from public.v_monthly_totals where couple_id = couple1 and month = m1) = 1850.00, 'sobrante real = ingreso - 0';
  -- una fila por mes en totales (el join con ingreso no duplica filas)
  assert (select count(*) from public.v_monthly_totals where couple_id = couple1 and month = m1) = 1, 'v_monthly_totals: 1 fila/mes';

  ---------------------------------------------------------------- 4) reemplazar unico por miembro y mes
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m3, 'reemplazar', 1, 'otro');
  exception when unique_violation then ok := true; end;
  assert ok, 'segundo reemplazar del mismo miembro y mes debe fallar';
  -- convertir un 'sumar' en 'reemplazar' en un mes que ya tiene uno tambien falla
  ok := false;
  begin update public.income_adjustments set kind = 'reemplazar'
         where couple_id = couple1 and member_id = a and month = m3 and kind = 'sumar';
  exception when unique_violation then ok := true; end;
  assert ok, 'update a reemplazar duplicado debe fallar';
  -- otro mes, o varios sumar/restar en el mismo mes: permitido
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m0, 'reemplazar', 900, 'Este mes');
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
    values (couple1, a, m3, 'restar', 10, 'Otro descuento');
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = 900.00, 'reemplazar en el mes actual';
  -- borrar el reemplazo vuelve al base
  delete from public.income_adjustments
   where couple_id = couple1 and member_id = a and month = m0 and kind = 'reemplazar';
  get diagnostics n = row_count; assert n = 1, 'A borra su ajuste';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = 1000.00, 'sin reemplazo: vuelve al base';

  ---------------------------------------------------------------- 5) CHECKs y NOT NULL
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'sumar', -1, 'neg'); exception when check_violation then ok := true; end;
  assert ok, 'amount negativo debe fallar';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'multiplicar', 1, 'k'); exception when check_violation then ok := true; end;
  assert ok, 'kind invalido debe fallar';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0 + 1, 'sumar', 1, 'dia 2'); exception when check_violation then ok := true; end;
  assert ok, 'month debe ser primer dia del mes';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'sumar', 1, '   '); exception when check_violation then ok := true; end;
  assert ok, 'label vacio debe fallar';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'sumar', 1, repeat('x', 81)); exception when check_violation then ok := true; end;
  assert ok, 'label > 80 debe fallar';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label, note)
        values (couple1, a, m0, 'sumar', 1, 'n', repeat('x', 501)); exception when check_violation then ok := true; end;
  assert ok, 'note > 500 debe fallar';
  -- amount SIN default: omitirlo es error
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, label)
        values (couple1, a, m0, 'sumar', 'sin monto'); exception when not_null_violation then ok := true; end;
  assert ok, 'amount no tiene default: omitirlo debe fallar';

  ---------------------------------------------------------------- 6) aislamiento entre parejas
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.income_adjustments where couple_id = couple1) = 0, 'C no ve ajustes de P1';
  assert (select count(*) from public.v_member_monthly_income where couple_id = couple1) = 0, 'C no ve ingreso efectivo de P1';
  assert (select count(*) from public.v_monthly_totals where couple_id = couple1) = 0, 'C no ve totales de P1';
  assert (select count(*) from public.v_monthly_group_totals where couple_id = couple1) = 0, 'C no ve grupos de P1';

  update public.income_adjustments set amount = 1 where id = adj_a;
  get diagnostics n = row_count; assert n = 0, 'C no edita ajuste de P1';
  delete from public.income_adjustments where id = adj_a;
  get diagnostics n = row_count; assert n = 0, 'C no borra ajuste de P1';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'sumar', 1, 'x'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'C no inserta en P1 (miembro ajeno)';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, c, m0, 'sumar', 1, 'x'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'C no inserta en P1 ni a su nombre';

  -- FKs compuestas rechazan referencias cruzadas incluso saltando RLS (rol duenio)
  reset role;
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label, created_by)
        values (couple2, a, m0, 'sumar', 1, 'x', a); exception when foreign_key_violation then ok := true; end;
  assert ok, 'FK compuesta: miembro de otra pareja (couple2, A) debe fallar';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label, created_by)
        values (couple1, c, m0, 'sumar', 1, 'x', c); exception when foreign_key_violation then ok := true; end;
  assert ok, 'FK compuesta: (couple1, C) debe fallar';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label, created_by)
        values (couple1, d, m0, 'sumar', 1, 'x', d); exception when foreign_key_violation then ok := true; end;
  assert ok, 'FK compuesta: usuario sin pareja debe fallar';

  ---------------------------------------------------------------- 7) anonimo sin acceso
  set local role anon;
  foreach t in array array['income_adjustments', 'v_member_monthly_income', 'v_monthly_totals', 'v_monthly_group_totals'] loop
    ok := false;
    begin execute format('select count(*) from public.%I', t); exception when insufficient_privilege then ok := true; end;
    assert ok, format('anon NO debe leer %s', t);
  end loop;
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label)
        values (couple1, a, m0, 'sumar', 1, 'x'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon no inserta ajustes';
  reset role;

  ---------------------------------------------------------------- 8) todo en cero: sin divisiones por cero (pareja 2)
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.v_monthly_group_totals where couple_id = couple2 and month = m0) = 3, '3 grupos en el mes actual';
  assert (select count(*) from public.v_monthly_group_totals where couple_id = couple2 and planned <> 0) = 0, 'plan en cero';
  assert (select count(*) from public.v_monthly_group_totals where couple_id = couple2 and pct_used is not null) = 0,
         'plan 0 => pct_used NULL (sin division por cero)';
  assert (select total_income from public.v_monthly_totals where couple_id = couple2 and month = m0) = 0, 'ingreso 0';
  assert (select total_planned from public.v_monthly_totals where couple_id = couple2 and month = m0) = 0, 'plan 0';
  assert (select surplus_planned from public.v_monthly_totals where couple_id = couple2 and month = m0) = 0, 'sobrante 0';
  assert (select effective_income from public.v_member_monthly_income where couple_id = couple2 and member_id = c and month = m0) = 0,
         'ingreso efectivo 0';

  -- gasto sin plan: pct_used sigue NULL, remaining negativo, sin error
  select id into cat_c from public.categories where couple_id = couple2 and name = 'Luz';
  insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple2, cat_c, c, 100);
  assert (select pct_used from public.v_monthly_group_totals
           where couple_id = couple2 and month = m0 and kind = 'fijo') is null, 'gasto sin plan: pct_used NULL';
  assert (select remaining from public.v_monthly_group_totals
           where couple_id = couple2 and month = m0 and kind = 'fijo') = -100.00, 'remaining = -gasto';
  assert (select surplus_real from public.v_monthly_totals where couple_id = couple2 and month = m0) = -100.00, 'surplus_real = -100';

  ---------------------------------------------------------------- 9) limitacion documentada: el ingreso base es global
  -- Cambiar el ingreso base de A cambia todos los meses SIN 'reemplazar'; los meses con reemplazo no se mueven.
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.couple_members set monthly_income = 2000 where user_id = a;
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m0) = 2000.00, 'mes actual sigue el base';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m2) = 1700.00, 'LIMITACION: mes pasado sin reemplazo cambia (2000-300)';
  assert (select effective_income from public.v_member_monthly_income
           where couple_id = couple1 and member_id = a and month = m3) = 490.00, 'mes con reemplazar queda congelado (400+100-10)';

  ---------------------------------------------------------------- 10) privilegios y politicas (catalogo)
  reset role;
  foreach t in array array['income_adjustments', 'v_member_monthly_income'] loop
    assert has_table_privilege('authenticated', 'public.' || t, 'SELECT'), format('%s: falta SELECT', t);
    assert not has_table_privilege('anon', 'public.' || t, 'SELECT'), format('%s: anon con SELECT', t);
    foreach p in array array['TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      assert not has_table_privilege('authenticated', 'public.' || t, p), format('%s: sobra %s', t, p);
      assert not has_table_privilege('anon', 'public.' || t, p), format('%s: anon con %s', t, p);
    end loop;
  end loop;
  foreach p in array array['INSERT', 'UPDATE', 'DELETE'] loop
    assert not has_table_privilege('authenticated', 'public.v_member_monthly_income', p), format('vista con %s', p);
  end loop;
  assert has_table_privilege('authenticated', 'public.income_adjustments', 'INSERT'), 'authenticated inserta';
  assert has_table_privilege('authenticated', 'public.income_adjustments', 'DELETE'), 'authenticated borra';
  assert not has_table_privilege('anon', 'public.income_adjustments', 'INSERT'), 'anon no inserta';
  assert not has_column_privilege('authenticated', 'public.income_adjustments', 'couple_id', 'UPDATE'), 'couple_id inmutable';
  assert not has_column_privilege('authenticated', 'public.income_adjustments', 'member_id', 'UPDATE'), 'member_id inmutable';
  assert has_column_privilege('authenticated', 'public.income_adjustments', 'amount', 'UPDATE'), 'amount editable';
  assert (select relrowsecurity from pg_class where oid = 'public.income_adjustments'::regclass), 'RLS activo';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'income_adjustments') = 4, '4 politicas';
  assert (select count(distinct cmd) from pg_policies
           where schemaname = 'public' and tablename = 'income_adjustments') = 4, 'una politica por operacion';
  assert (select bool_and(roles = array['authenticated']::name[]) from pg_policies
           where schemaname = 'public' and tablename = 'income_adjustments'), 'politicas solo authenticated';
  assert (select reloptions @> array['security_invoker=true'] from pg_class
           where oid = 'public.v_member_monthly_income'::regclass), 'vista security_invoker';
  assert not has_function_privilege('anon', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'anon ejecuta create_couple';
  assert has_function_privilege('authenticated', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'authenticated sin create_couple';
  assert not has_function_privilege('anon', 'private.seed_couple_template(uuid)', 'EXECUTE'), 'anon ejecuta seed';
  assert not has_function_privilege('authenticated', 'private.seed_couple_template(uuid)', 'EXECUTE'), 'authenticated ejecuta seed';

  raise notice 'OK 04_income_adjustments';
end $$;

rollback;
