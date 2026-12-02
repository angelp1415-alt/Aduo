-- Prueba de la migracion 1200: el pagador de un gasto NUEVO (o un cambio de pagador) debe ser miembro ACTIVO (auditoria-05, G10).
-- Cubre: catalogo (trigger, funcion invoker con search_path vacio, sin EXECUTE para clientes), insert/update con exmiembro como
-- pagador (rechazados), edicion de un gasto viejo del exmiembro sin cambiar el pagador (permitida), reasignar a un activo (permitido),
-- errores previos intactos (pagador de otra pareja => foreign_key_violation; exmiembro escribiendo => insufficient_privilege),
-- y reingreso (vuelve a poder figurar como pagador).
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/08_expense_payer_active.test.sql
-- Requiere 0100..1100 + 1200 aplicadas y esquema auth de Supabase. Transaccion con ROLLBACK final. Solo local/staging.
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

do $$
declare
  u_a uuid := '00000000-0000-4000-8000-000012000a01';  -- pareja 1, se queda
  u_b uuid := '00000000-0000-4000-8000-000012000a02';  -- pareja 1, sale y reingresa
  u_c uuid := '00000000-0000-4000-8000-000012000c01';  -- pareja 2
  couple1 uuid; couple2 uuid; cat1 uuid; cat2 uuid; eb uuid; ea uuid;
  v_code text; v_code2 text; ok boolean; n int;
begin
  insert into auth.users (id, email) values
    (u_a, 'pa-a@example.test'), (u_b, 'pa-b@example.test'), (u_c, 'pa-c@example.test');

  ---------------------------------------------------------------- 0) catalogo
  assert (select pg_get_triggerdef(t.oid) ilike '%BEFORE INSERT OR UPDATE OF paid_by ON public.expenses%'
            from pg_trigger t where t.tgrelid = 'public.expenses'::regclass and t.tgname = 'trg_expenses_payer_active'
                                and not t.tgisinternal and t.tgenabled <> 'D'),
         'trg_expenses_payer_active: before insert or update of paid_by';
  assert (select not p.prosecdef and p.proconfig @> array['search_path=""'] and p.prosrc like '%payer_not_active%'
            from pg_proc p where p.oid = 'private.enforce_expense_payer_active()'::regprocedure),
         'enforce_expense_payer_active: SECURITY INVOKER + search_path vacio';
  assert not has_function_privilege('anon', 'private.enforce_expense_payer_active()', 'EXECUTE'), 'anon ejecuta el trigger';
  assert not has_function_privilege('authenticated', 'private.enforce_expense_payer_active()', 'EXECUTE'), 'authenticated ejecuta el trigger';

  ---------------------------------------------------------------- 1) preparacion: P1 (A + B), P2 (C)
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  couple1 := public.create_couple('P1', 'Ana', 40000);
  select id into cat1 from public.categories where couple_id = couple1 and name = 'Luz';
  select i.code into v_code from public.create_invitation(24) i;

  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = couple1, 'B se une a P1';
  update public.couple_members set display_name = 'Beto', monthly_income = 15000, profile_completed = true where user_id = u_b;
  insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_b, 500) returning id into eb;

  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  -- con B activo, A puede registrar un gasto pagado por B (comportamiento previo intacto)
  insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_b, 7);
  insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_a, 1000) returning id into ea;

  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  couple2 := public.create_couple('P2', 'Carla', 30000);
  select id into cat2 from public.categories where couple_id = couple2 and name = 'Luz';

  ---------------------------------------------------------------- 2) B sale
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  perform public.leave_couple();

  ---------------------------------------------------------------- 3) A (activo) no puede atribuir gastos nuevos a B
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_b, 5);
  exception when check_violation then ok := sqlerrm = 'payer_not_active'; end;
  assert ok, 'INSERT con un exmiembro como pagador => payer_not_active';
  ok := false;
  begin update public.expenses set paid_by = u_b where id = ea;
  exception when check_violation then ok := sqlerrm = 'payer_not_active'; end;
  assert ok, 'cambiar el pagador de un gasto a un exmiembro => payer_not_active';
  assert (select paid_by from public.expenses where id = ea) = u_a, 'el gasto de A conserva su pagador';

  -- editar el gasto viejo de B SIN cambiar el pagador (la app reenvia paid_by igual): permitido
  update public.expenses set amount = 600, paid_by = u_b, note = 'editado' where id = eb;
  get diagnostics n = row_count; assert n = 1, 'editar un gasto del exmiembro conservando el pagador';
  assert (select amount from public.expenses where id = eb) = 600, 'monto editado';
  -- reasignar el gasto viejo de B a un miembro activo: permitido
  update public.expenses set paid_by = u_a where id = eb;
  get diagnostics n = row_count; assert n = 1, 'reasignar el gasto del exmiembro a un activo';
  -- y ya no se puede devolver a B
  ok := false;
  begin update public.expenses set paid_by = u_b where id = eb;
  exception when check_violation then ok := sqlerrm = 'payer_not_active'; end;
  assert ok, 'devolver el gasto al exmiembro => payer_not_active';

  ---------------------------------------------------------------- 4) errores previos intactos
  -- pagador de OTRA pareja: sigue siendo la FK compuesta (no payer_not_active)
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_c, 5);
  exception when foreign_key_violation then ok := true; end;
  assert ok, 'pagador de otra pareja => foreign_key_violation (FK compuesta)';
  -- el exmiembro escribiendo en su pareja anterior: sigue siendo RLS (42501), no payer_not_active
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_b, 5);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'exmiembro no escribe en P1 => insufficient_privilege (RLS)';
  -- un tercero (C) intentando usar a B en P1: RLS (42501)
  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_b, 5);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'otra pareja escribiendo en P1 => insufficient_privilege (RLS)';
  -- C en su propia pareja con su propio pagador: sin cambios
  insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple2, cat2, u_c, 9);

  ---------------------------------------------------------------- 5) reingreso: B vuelve a poder ser pagador
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  select i.code into v_code2 from public.create_invitation(24) i;
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code2) = couple1, 'B reingresa a P1';
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_b, 11);
  get diagnostics n = row_count; assert n = 1, 'tras el reingreso B vuelve a poder figurar como pagador';
  reset role;

  ---------------------------------------------------------------- 6) escritura administrativa (BYPASSRLS) tambien sujeta a la regla
  perform set_config('request.jwt.claims', '', true);
  update public.couple_members set left_at = now() where couple_id = couple1 and user_id = u_b;   -- como duenio (sin RLS)
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount, created_by) values (couple1, cat1, u_b, 5, u_a);
  exception when check_violation then ok := sqlerrm = 'payer_not_active'; end;
  assert ok, 'como duenio: exmiembro como pagador => payer_not_active';

  raise notice 'OK 08_expense_payer_active';
end $$;

rollback;
