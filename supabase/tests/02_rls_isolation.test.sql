-- Prueba: aislamiento RLS, IDOR, anonimo, invitaciones (un solo uso, expiracion, max 2).
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/02_rls_isolation.test.sql
-- Requiere migraciones aplicadas y esquema auth de Supabase. Transaccion con ROLLBACK final.
begin;

do $$
declare
  a uuid := '00000000-0000-4000-8000-0000000000b1';  -- pareja 1, creador
  b uuid := '00000000-0000-4000-8000-0000000000b2';  -- pareja 1, invitado
  c uuid := '00000000-0000-4000-8000-0000000000c1';  -- pareja 2
  d uuid := '00000000-0000-4000-8000-0000000000d1';  -- sin pareja
  e uuid := '00000000-0000-4000-8000-0000000000e1';  -- sin pareja
  couple1 uuid; couple2 uuid;
  cat1 uuid; cat2 uuid; exp1 uuid; goal1 uuid;
  v_code text; v_code2 text; n int; ok boolean; t text;
begin
  -- Usuarios (como superusuario)
  insert into auth.users (id, email) values
    (a, 'b1@example.test'), (b, 'b2@example.test'), (c, 'c1@example.test'),
    (d, 'd1@example.test'), (e, 'e1@example.test');

  ---------------------------------------------------------------- crear parejas
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  couple1 := public.create_couple('P1', 'A', 40000);

  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  couple2 := public.create_couple('P2', 'C', 30000);

  -- C no puede crear una segunda pareja
  ok := false;
  begin perform public.create_couple('otra'); exception when others then ok := sqlerrm = 'already_in_couple'; end;
  assert ok, 'create_couple doble debe fallar';

  -- Datos de cada pareja
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select id into cat1 from public.categories where couple_id = couple1 and name = 'Luz';
  insert into public.expenses (couple_id, category_id, paid_by, amount, note)
    values (couple1, cat1, a, 1234.50, 'luz') returning id into exp1;
  insert into public.goals (couple_id, name, target_total) values (couple1, 'Viaje', 100000) returning id into goal1;
  insert into public.monthly_snapshots (couple_id, month) values (couple1, date_trunc('month', current_date)::date);

  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  select id into cat2 from public.categories where couple_id = couple2 and name = 'Luz';

  ---------------------------------------------------------------- 1) anonimo sin acceso
  reset role; set local role anon;
  foreach t in array array['couples','couple_members','budget_groups','categories','expenses',
                           'goals','monthly_snapshots','invitations','v_monthly_totals','v_monthly_group_totals']
  loop
    ok := false;
    begin execute format('select count(*) from public.%I', t); exception when insufficient_privilege then ok := true; end;
    assert ok, format('anon NO debe leer %s', t);
  end loop;
  ok := false;
  begin perform public.create_couple('x'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon no ejecuta create_couple';

  ---------------------------------------------------------------- 2) C no ve nada de la pareja 1
  reset role; set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.couples where id = couple1) = 0, 'C ve couples de P1';
  assert (select count(*) from public.couple_members where couple_id = couple1) = 0, 'C ve miembros de P1';
  assert (select count(*) from public.budget_groups where couple_id = couple1) = 0, 'C ve grupos de P1';
  assert (select count(*) from public.categories where couple_id = couple1) = 0, 'C ve categorias de P1';
  assert (select count(*) from public.expenses where couple_id = couple1) = 0, 'C ve gastos de P1';
  assert (select count(*) from public.goals where couple_id = couple1) = 0, 'C ve metas de P1';
  assert (select count(*) from public.monthly_snapshots where couple_id = couple1) = 0, 'C ve snapshots de P1';
  assert (select count(*) from public.v_monthly_totals where couple_id = couple1) = 0, 'C ve vista de P1';
  assert (select count(*) from public.v_monthly_group_totals where couple_id = couple1) = 0, 'C ve vista grupos de P1';

  -- IDOR por id directo: UPDATE/DELETE afectan 0 filas
  update public.expenses set amount = 1 where id = exp1;
  get diagnostics n = row_count; assert n = 0, 'C modifico gasto de P1';
  delete from public.expenses where id = exp1;
  get diagnostics n = row_count; assert n = 0, 'C borro gasto de P1';
  update public.goals set accumulated = 99 where id = goal1;
  get diagnostics n = row_count; assert n = 0, 'C modifico meta de P1';
  update public.couples set name = 'hack' where id = couple1;
  get diagnostics n = row_count; assert n = 0, 'C renombro P1';
  update public.couple_members set monthly_income = 1 where couple_id = couple1;
  get diagnostics n = row_count; assert n = 0, 'C edito ingresos de P1';

  -- INSERT en pareja ajena: bloqueado por RLS
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, a, 5);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'C inserto gasto en P1';
  ok := false;
  begin insert into public.goals (couple_id, name, target_total) values (couple1, 'x', 5);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'C inserto meta en P1';

  -- Referencia cruzada (FK compuesta): gasto de P2 apuntando a categoria de P1 -> falla
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple2, cat1, c, 5);
  exception when foreign_key_violation then ok := true; end;
  assert ok, 'FK compuesta debe impedir categoria ajena';
  -- paid_by de otra pareja
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple2, cat2, a, 5);
  exception when foreign_key_violation then ok := true; end;
  assert ok, 'FK compuesta debe impedir paid_by ajeno';
  -- created_by suplantado
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount, created_by) values (couple2, cat2, c, 5, a);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'created_by suplantado debe fallar';

  -- Mover fila a otra pareja: couple_id no es actualizable (privilegio de columna)
  ok := false;
  begin update public.categories set couple_id = couple1 where id = cat2;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'couple_id no debe ser actualizable';

  -- Sin INSERT directo en couples / couple_members / invitations
  ok := false;
  begin insert into public.couples (name, created_by) values ('x', c); exception when insufficient_privilege then ok := true; end;
  assert ok, 'insert directo en couples debe fallar';
  ok := false;
  begin insert into public.couple_members (couple_id, user_id) values (couple1, c); exception when insufficient_privilege then ok := true; end;
  assert ok, 'insert directo en couple_members debe fallar';
  ok := false;
  begin insert into public.invitations (couple_id, code_hash, created_by, expires_at)
        values (couple1, 'x', c, now() + interval '1 day'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'insert directo en invitations debe fallar';

  -- code_hash no legible
  ok := false;
  begin perform code_hash from public.invitations; exception when insufficient_privilege then ok := true; end;
  assert ok, 'code_hash no debe ser legible';

  -- No-miembro no puede invitar
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.create_invitation(); exception when others then ok := sqlerrm = 'not_in_couple'; end;
  assert ok, 'no miembro no puede crear invitacion';

  ---------------------------------------------------------------- 3) aislamiento positivo (A ve lo suyo)
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.expenses where couple_id = couple1) = 1, 'A debe ver su gasto';
  assert (select count(*) from public.categories where couple_id = couple1) = 14, 'A debe ver 14 categorias';
  assert (select count(*) from public.couples) = 1, 'A solo ve su pareja';

  ---------------------------------------------------------------- 4) invitaciones
  select i.code into v_code from public.create_invitation(24) i;
  assert length(v_code) = 10, 'codigo de 10 chars';
  -- El hash no es el codigo en claro
  reset role;
  assert (select count(*) from public.invitations where code_hash = v_code) = 0, 'no guardar codigo en claro';
  set local role authenticated;

  -- C (ya en pareja) no puede aceptar
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.accept_invitation(v_code); exception when others then ok := sqlerrm = 'already_in_couple'; end;
  assert ok, 'miembro de otra pareja no acepta';

  -- Codigo invalido
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  ok := false;
  -- 0600: fallo uniforme = NULL (el intento se registra para el limite anti fuerza bruta)
  ok := public.accept_invitation('AAAAAAAAAA') is null;
  assert ok, 'codigo invalido debe fallar';

  -- D acepta (acepta minusculas/guiones: normalizacion)
  assert public.accept_invitation(lower(substr(v_code,1,5) || '-' || substr(v_code,6))) = couple1, 'D debe unirse a P1';
  assert (select count(*) from public.couple_members where couple_id = couple1) = 2, 'P1 con 2 miembros';
  assert (select count(*) from public.expenses where couple_id = couple1) = 1, 'D ve gastos compartidos';

  -- Un solo uso: E no puede reusar
  perform set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
  ok := false;
  ok := public.accept_invitation(v_code) is null;
  assert ok, 'codigo usado no se reutiliza';

  -- Pareja llena: no se crean mas invitaciones
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.create_invitation(); exception when others then ok := sqlerrm = 'couple_full'; end;
  assert ok, 'pareja llena no invita';

  -- Maximo 2 miembros incluso saltando la RPC (trigger)
  reset role;
  ok := false;
  begin insert into public.couple_members (couple_id, user_id) values (couple1, e); exception when check_violation then ok := true; end;
  assert ok, 'trigger max 2 miembros';

  -- Expiracion: pareja 2 invita, forzamos vencimiento, E no puede aceptar
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  select i.code into v_code2 from public.create_invitation() i;
  reset role;
  update public.invitations set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'
   where couple_id = couple2;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, true);
  ok := false;
  ok := public.accept_invitation(v_code2) is null;
  assert ok, 'codigo expirado debe fallar';

  ---------------------------------------------------------------- 5) miembros: solo editan su propia fila
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  update public.couple_members set monthly_income = 20000 where user_id = d;
  get diagnostics n = row_count; assert n = 1, 'D edita su ingreso';
  update public.couple_members set monthly_income = 1 where user_id = a;
  get diagnostics n = row_count; assert n = 0, 'D no edita ingreso de A';

  reset role;
  raise notice 'OK 02_rls_isolation';
end $$;

rollback;
