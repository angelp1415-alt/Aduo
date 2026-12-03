-- Prueba de la migracion 1100: salir de la pareja (soft-leave, caso A). Cubre: corte de acceso (RLS y topic de realtime), lo que
-- conserva quien se queda, historial/nombre del que se fue, identidad solo por auth.uid(), doble llamada, pareja huerfana,
-- invitaciones pendientes, crear/unirse a otra pareja, reingreso a la misma, indice unico parcial, limite de 2 ACTIVOS, contrato de
-- accept_invitation, vistas (ingreso del que salio solo en meses anteriores), privilegios (sin UPDATE sobre left_at) y evento member_left.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/07_leave_couple.test.sql
-- Requiere 0100..0700 + 0800 + 0900 + 1000 + 1100 aplicadas y esquema auth/realtime de Supabase. Transaccion con ROLLBACK final.
-- Solo local/staging (inserta en auth.users y lee realtime.messages; el rol que ejecuta debe poder leer realtime.messages sin politicas).
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

-- Helper (solo esta transaccion): claves de un jsonb, ordenadas, separadas por coma.
create function pg_temp.jkeys(j jsonb) returns text
language sql immutable as $$
  select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(j) k where k <> 'id'  -- Supabase realtime.send agrega `id` (uuid) a los payloads objeto
$$;

do $$
declare
  u_a uuid := '00000000-0000-4000-8000-000011000a01';  -- pareja 1, creador (se queda)
  u_b uuid := '00000000-0000-4000-8000-000011000a02';  -- pareja 1, entra por codigo, sale, crea otra, reingresa
  u_c uuid := '00000000-0000-4000-8000-000011000c01';  -- pareja 2, creador
  u_k uuid := '00000000-0000-4000-8000-000011000c02';  -- entra a pareja 2 SIN completar perfil, sale, se une a pareja 4
  u_d uuid := '00000000-0000-4000-8000-000011000c03';  -- entra a pareja 2 cuando k ya salio
  u_f uuid := '00000000-0000-4000-8000-000011000c04';  -- intenta entrar a pareja 2 llena
  u_m uuid := '00000000-0000-4000-8000-000011000d01';  -- pareja 4, creador
  u_e uuid := '00000000-0000-4000-8000-000011000e01';  -- pareja 3: unico miembro, sale (huerfana)
  u_x uuid := '00000000-0000-4000-8000-000011000f01';  -- sin pareja
  u_y uuid := '00000000-0000-4000-8000-000011000f02';  -- sin pareja (fuerza bruta)
  couple1 uuid; couple2 uuid; couple3 uuid; couple3b uuid; couple4 uuid; couple_b uuid;
  cat1 uuid; ea uuid; eb uuid;
  v_code text; v_code3 text; v_code_c1 text; v_code_c2 text; v_code_e text; v_code_m text;
  t1 text; t2 text; t3 text; n int; ok boolean; p text; r record;
  n_cat int; n_grp int; n_exp int; n_goal int; n_adj int;
  m0     date := date_trunc('month', current_date)::date;
  m_prev date := (date_trunc('month', current_date) - interval '3 months')::date;
  m_mid  date := (date_trunc('month', current_date) - interval '1 month')::date;
  m_next date := (date_trunc('month', current_date) + interval '1 month')::date;
begin
  insert into auth.users (id, email) values
    (u_a, 'lv-a@example.test'), (u_b, 'lv-b@example.test'), (u_c, 'lv-c@example.test'), (u_k, 'lv-k@example.test'),
    (u_d, 'lv-d@example.test'), (u_f, 'lv-f@example.test'), (u_m, 'lv-m@example.test'), (u_e, 'lv-e@example.test'),
    (u_x, 'lv-x@example.test'), (u_y, 'lv-y@example.test');

  ---------------------------------------------------------------- 0) catalogo: left_at, privilegios, funciones, triggers, indice
  assert exists (select 1 from pg_attribute a2
                  where a2.attrelid = 'public.couple_members'::regclass and a2.attname = 'left_at' and not a2.attisdropped
                    and a2.atttypid = 'timestamptz'::regtype and not a2.attnotnull and not a2.atthasdef),
         'left_at timestamptz NULL sin default';
  assert not has_column_privilege('authenticated', 'public.couple_members', 'left_at', 'UPDATE'), 'authenticated actualiza left_at';
  assert not has_column_privilege('authenticated', 'public.couple_members', 'left_at', 'INSERT'), 'authenticated inserta left_at';
  assert not has_column_privilege('anon', 'public.couple_members', 'left_at', 'UPDATE'), 'anon actualiza left_at';
  assert not has_column_privilege('anon', 'public.couple_members', 'left_at', 'SELECT'), 'anon lee left_at';
  assert has_column_privilege('authenticated', 'public.couple_members', 'left_at', 'SELECT'), 'authenticated debe leer left_at (nombres/estado)';
  -- indice unico PARCIAL en lugar del unique global; pk (couple_id, user_id) intacto
  assert exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'couple_members'
                    and indexname = 'uq_couple_members_active_user'
                    and indexdef ilike '%unique%' and indexdef ilike '%(user_id)%' and indexdef ilike '%left_at is null%'),
         'falta el indice unico parcial uq_couple_members_active_user';
  assert not exists (select 1 from pg_constraint where conrelid = 'public.couple_members'::regclass and conname = 'uq_couple_members_user'),
         'el unique global uq_couple_members_user debe haberse soltado';
  assert exists (select 1 from pg_constraint where conrelid = 'public.couple_members'::regclass and conname = 'pk_couple_members'
                    and contype = 'p' and array_length(conkey, 1) = 2),
         'pk_couple_members (couple_id, user_id) intacta (destino de las FK compuestas)';
  -- trigger de max 2: insert + update of left_at, cuenta activos
  assert (select pg_get_triggerdef(t.oid) ilike '%INSERT%' and pg_get_triggerdef(t.oid) ilike '%UPDATE OF left_at%'
            from pg_trigger t where t.tgrelid = 'public.couple_members'::regclass and t.tgname = 'trg_couple_members_max2'
                                and not t.tgisinternal and t.tgenabled <> 'D'),
         'trg_couple_members_max2: before insert or update of left_at';
  assert (select p2.prosrc like '%left_at is null%' from pg_proc p2 where p2.oid = 'private.enforce_max_two_members()'::regprocedure),
         'el limite de 2 debe contar solo activos';
  assert (select p2.prosrc like '%left_at is null%' from pg_proc p2 where p2.oid = 'private.is_couple_member(uuid)'::regprocedure),
         'is_couple_member debe mirar solo activos';
  -- leave_couple: firma sin parametros, void, DEFINER, search_path vacio, solo authenticated
  assert (select p2.pronargs = 0 and p2.prorettype = 'void'::regtype and p2.prosecdef and p2.proconfig @> array['search_path=""']
            from pg_proc p2 where p2.oid = 'public.leave_couple()'::regprocedure),
         'leave_couple(): sin parametros, void, SECURITY DEFINER, search_path vacio';
  assert not has_function_privilege('anon', 'public.leave_couple()', 'EXECUTE'), 'anon ejecuta leave_couple';
  assert has_function_privilege('authenticated', 'public.leave_couple()', 'EXECUTE'), 'authenticated no ejecuta leave_couple';
  assert not exists (select 1 from pg_proc p2 where p2.oid = 'public.leave_couple()'::regprocedure
                        and exists (select 1 from aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) x where x.grantee = 0)),
         'leave_couple con EXECUTE para PUBLIC';
  -- evento member_left: trigger DEFINER sin EXECUTE para clientes
  assert not has_function_privilege('anon', 'private.rt_member_presence_changed()', 'EXECUTE'), 'anon ejecuta rt_member_presence_changed';
  assert not has_function_privilege('authenticated', 'private.rt_member_presence_changed()', 'EXECUTE'), 'authenticated ejecuta rt_member_presence_changed';
  assert (select p2.prosecdef and p2.proconfig @> array['search_path=""']
            from pg_proc p2 where p2.oid = 'private.rt_member_presence_changed()'::regprocedure),
         'rt_member_presence_changed: SECURITY DEFINER + search_path vacio';
  assert (select pg_get_triggerdef(t.oid) ilike '%AFTER UPDATE OF left_at%'
            from pg_trigger t where t.tgrelid = 'public.couple_members'::regclass and t.tgname = 'trg_couple_members_left_realtime'
                                and not t.tgisinternal and t.tgenabled <> 'D'),
         'trg_couple_members_left_realtime: after update of left_at';
  -- contrato de accept_invitation / create_couple / create_invitation intacto (firma, ACL)
  assert (select pg_get_function_identity_arguments(p2.oid) = 'p_code text' and p2.prorettype = 'uuid'::regtype
                 and p2.pronargs = 1 and p2.prosecdef and p2.proconfig @> array['search_path=""']
            from pg_proc p2 where p2.oid = 'public.accept_invitation(text)'::regprocedure),
         'firma accept_invitation(p_code text) returns uuid, security definer, search_path vacio';
  assert (select pg_get_function_identity_arguments(p2.oid) = 'p_name text, p_display_name text, p_monthly_income numeric, p_currency text, p_time_zone text'
                 and p2.pronargdefaults = 5 and p2.prorettype = 'uuid'::regtype
            from pg_proc p2 where p2.oid = 'public.create_couple(text,text,numeric,text,text)'::regprocedure),
         'firma create_couple (1500: 5 parametros, 5 DEFAULT)';
  assert (select pg_get_function_identity_arguments(p2.oid) = 'p_ttl_hours integer' and p2.pronargdefaults = 1
            from pg_proc p2 where p2.oid = 'public.create_invitation(integer)'::regprocedure),
         'firma create_invitation(p_ttl_hours integer) con 1 DEFAULT intacta';
  assert not has_function_privilege('anon', 'public.accept_invitation(text)', 'EXECUTE'), 'anon ejecuta accept_invitation';
  assert not has_function_privilege('anon', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'anon ejecuta create_couple';
  assert not has_function_privilege('anon', 'public.create_invitation(integer)', 'EXECUTE'), 'anon ejecuta create_invitation';
  assert has_function_privilege('authenticated', 'public.accept_invitation(text)', 'EXECUTE'), 'authenticated no ejecuta accept_invitation';
  assert has_function_privilege('authenticated', 'public.create_invitation(integer)', 'EXECUTE'), 'authenticated no ejecuta create_invitation';
  assert (select p2.prosrc like '%too_many_attempts%' and p2.prosrc like '%left_at%'
            from pg_proc p2 where p2.oid = 'public.accept_invitation(text)'::regprocedure),
         'accept_invitation conserva too_many_attempts y mira left_at';
  -- anon no puede llamar leave_couple
  set local role anon;
  ok := false;
  begin perform public.leave_couple(); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon no debe poder ejecutar leave_couple';
  reset role;

  ---------------------------------------------------------------- 1) preparacion: pareja 1 (a + b), datos de ambos
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  couple1 := public.create_couple('P1', 'Ana', 40000);
  select id into cat1 from public.categories where couple_id = couple1 and name = 'Luz';
  select i.code into v_code from public.create_invitation(24) i;

  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = couple1, 'B se une a P1';
  update public.couple_members set display_name = 'Beto', monthly_income = 15000, profile_completed = true where user_id = u_b;
  get diagnostics n = row_count; assert n = 1, 'B completa su perfil';
  insert into public.expenses (couple_id, category_id, paid_by, amount, note) values (couple1, cat1, u_b, 500, 'gasto de B') returning id into eb;
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label) values
    (couple1, u_b, m_prev, 'sumar', 100, 'Bono viejo'),
    (couple1, u_b, m_mid,  'sumar',  50, 'Extra mes pasado'),
    (couple1, u_b, m_next, 'sumar', 200, 'Extra futuro');

  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  insert into public.expenses (couple_id, category_id, paid_by, amount, note) values (couple1, cat1, u_a, 1000, 'gasto de A') returning id into ea;
  insert into public.goals (couple_id, name, target_total) values (couple1, 'Viaje', 100000);
  -- A ve a los dos y los totales con ambos ingresos
  assert (select count(*) from public.couple_members where couple_id = couple1 and left_at is null) = 2, 'P1: 2 activos';
  assert (select effective_income from public.v_member_monthly_income where couple_id = couple1 and member_id = u_b and month = m_next) = 15200,
         'antes de salir: B cuenta en el mes futuro (15000 + 200)';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m_next) = 55200, 'total mes futuro 40000 + 15200';
  select count(*) into n_cat from public.categories where couple_id = couple1;
  select count(*) into n_grp from public.budget_groups where couple_id = couple1;
  select count(*) into n_exp from public.expenses where couple_id = couple1;
  select count(*) into n_goal from public.goals where couple_id = couple1;
  select count(*) into n_adj from public.income_adjustments where couple_id = couple1;
  assert n_exp = 2 and n_goal = 1 and n_adj = 3 and n_cat > 0 and n_grp = 3, 'conteos previos de P1';

  -- invitacion PENDIENTE inyectada (como duenio) para comprobar que salir caduca las pendientes (P1 llena: ningun cliente la crearia)
  reset role;
  insert into public.invitations (couple_id, code_hash, created_by, expires_at)
    values (couple1, encode(extensions.digest('QQQQQQQQQQ', 'sha256'), 'hex'), u_a, now() + interval '1 day');
  assert (select count(*) from public.invitations where couple_id = couple1 and used_at is null) = 1, 'invitacion pendiente inyectada';
  t1 := 'couple:' || couple1::text;

  ---------------------------------------------------------------- 2) B sale de P1
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  perform public.leave_couple();
  reset role;
  assert (select left_at from public.couple_members where couple_id = couple1 and user_id = u_b) is not null, 'left_at fijado';
  assert (select count(*) from public.couple_members where couple_id = couple1 and user_id = u_b) = 1, 'la fila NO se borra';
  assert (select count(*) from public.couple_members where couple_id = couple1 and left_at is null) = 1, 'P1: queda 1 activo';
  assert (select count(*) from public.expenses where couple_id = couple1 and paid_by = u_b) = 1, 'el gasto pagado por B se conserva';
  assert (select count(*) from public.invitations where couple_id = couple1 and used_at is null) = 0,
         'salir caduca las invitaciones pendientes de la pareja';
  assert (select count(*) from public.income_adjustments where couple_id = couple1 and member_id = u_b) = 3, 'ajustes de B conservados';

  -- B ya no tiene acceso a NADA de P1 (ni a su propia fila antigua)
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  foreach p in array array['couples', 'couple_members', 'budget_groups', 'categories', 'expenses', 'goals', 'income_adjustments',
                           'invitations', 'v_monthly_totals', 'v_monthly_group_totals', 'v_member_monthly_income'] loop
    execute format('select count(*) from public.%I', p) into n;
    assert n = 0, format('ex-miembro B todavia ve %s', p);
  end loop;
  ok := false;
  begin insert into public.expenses (couple_id, category_id, paid_by, amount) values (couple1, cat1, u_b, 5);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B no puede insertar gastos en P1';
  ok := false;
  begin insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label) values (couple1, u_b, m0, 'sumar', 1, 'x');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B no puede insertar ajustes en P1';
  update public.couple_members set display_name = 'hack' where user_id = u_b;
  get diagnostics n = row_count; assert n = 0, 'B no edita su fila antigua';
  ok := false;
  begin perform public.create_invitation(); exception when others then ok := sqlerrm = 'not_in_couple'; end;
  assert ok, 'quien salio no puede invitar (not_in_couple)';
  -- doble llamada: la segunda da not_in_couple y no cambia nada
  ok := false;
  begin perform public.leave_couple(); exception when others then ok := sqlerrm = 'not_in_couple'; end;
  assert ok, 'salir dos veces => not_in_couple';
  reset role;
  assert (select count(*) from public.couple_members where couple_id = couple1 and user_id = u_b) = 1, 'doble llamada: sin efectos extra';

  -- Tiempo real: el topic de P1 ya no se recibe para B pero si para A
  assert (select count(*) from realtime.messages where topic = t1) >= 1, 'hay mensajes en el topic de P1 (realtime.send disponible)';
  set local role authenticated;
  perform set_config('realtime.topic', t1, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages;
  assert n = 0, 'B (salio) no debe recibir el topic de P1';
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages where topic = t1;
  assert n >= 1, 'A (activo) sigue recibiendo el topic de P1';
  reset role;
  perform set_config('realtime.topic', '', true);

  -- Evento member_left: payload minimo y exacto
  assert (select count(*) from realtime.messages where topic = t1 and event = 'member_left') = 1, 'un member_left en P1';
  assert (select pg_temp.jkeys(payload) from realtime.messages where topic = t1 and event = 'member_left')
         = 'couple_id,display_name,op,user_id', 'claves exactas de member_left';
  select m2.payload into r from realtime.messages m2 where m2.topic = t1 and m2.event = 'member_left';
  assert r.payload->>'op' = 'UPDATE' and (r.payload->>'couple_id')::uuid = couple1
         and (r.payload->>'user_id')::uuid = u_b and r.payload->>'display_name' = 'Beto', 'valores de member_left';
  assert not exists (select 1 from realtime.messages m2 where m2.topic = t1 and m2.event = 'member_left'
                        and m2.payload::text ~* 'monthly_income|left_at|code_hash|note'), 'member_left sin datos extra';
  assert (select m2.private and m2.extension = 'broadcast' from realtime.messages m2 where m2.topic = t1 and m2.event = 'member_left'),
         'member_left es Broadcast privado';

  ---------------------------------------------------------------- 3) A conserva todo y lee el nombre del que se fue
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.categories where couple_id = couple1) = n_cat, 'A conserva categorias';
  assert (select count(*) from public.budget_groups where couple_id = couple1) = n_grp, 'A conserva grupos';
  assert (select count(*) from public.expenses where couple_id = couple1) = n_exp, 'A conserva gastos (incluye el de B)';
  assert (select count(*) from public.goals where couple_id = couple1) = n_goal, 'A conserva metas';
  assert (select count(*) from public.income_adjustments where couple_id = couple1) = n_adj, 'A ve los ajustes historicos';
  assert (select count(*) from public.couples where id = couple1) = 1, 'A ve su pareja';
  assert (select display_name from public.couple_members where couple_id = couple1 and user_id = u_b) = 'Beto', 'A lee el nombre de B';
  assert (select left_at is not null from public.couple_members where couple_id = couple1 and user_id = u_b), 'A ve que B salio (left_at)';
  assert (select m.display_name from public.expenses e
            join public.couple_members m on m.couple_id = e.couple_id and m.user_id = e.paid_by
           where e.id = eb) = 'Beto', 'el gasto de B sigue mostrando su nombre (FK compuesta intacta)';
  update public.couple_members set display_name = 'hack' where user_id = u_b;
  get diagnostics n = row_count; assert n = 0, 'A no edita la fila de B';
  -- Vistas: B cuenta en meses ANTERIORES al de su salida (mes actual) y no en el actual ni posteriores
  assert (select effective_income from public.v_member_monthly_income where couple_id = couple1 and member_id = u_b and month = m_prev) = 15100,
         'B cuenta en un mes anterior a su salida (15000 + 100)';
  assert (select effective_income from public.v_member_monthly_income where couple_id = couple1 and member_id = u_b and month = m_mid) = 15050,
         'B cuenta en el mes pasado (15000 + 50)';
  assert not exists (select 1 from public.v_member_monthly_income where couple_id = couple1 and member_id = u_b and month >= m0),
         'B no aparece (ni su base_income) del mes de su salida en adelante';
  assert (select effective_income from public.v_member_monthly_income where couple_id = couple1 and member_id = u_a and month = m_next) = 40000,
         'A sigue contando en el mes futuro';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m_prev) = 55100, 'total anterior = A + B';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m_mid) = 55050, 'total mes pasado = A + B';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m0) = 40000, 'total mes de salida = solo A';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m_next) = 40000, 'total futuro = solo A';
  assert (select total_spent from public.v_monthly_totals where couple_id = couple1 and month = m0) = 1500, 'gastos de ambos se conservan en el total';
  -- A ya puede invitar (la pareja deja de estar llena)
  select i.code into v_code3 from public.create_invitation(24) i;
  assert v_code3 is not null and length(v_code3) = 10, 'A genera un codigo nuevo tras la salida';
  assert (select count(*) from public.invitations where couple_id = couple1 and used_at is null) = 1, 'una sola pendiente';

  -- Borde de la regla: si la salida fue en un mes anterior (left_at retroactivo), ese mes y los posteriores ya no cuentan a B
  reset role;
  update public.couple_members set left_at = ((m_mid + 10)::timestamp)::timestamptz where couple_id = couple1 and user_id = u_b;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  assert (select effective_income from public.v_member_monthly_income where couple_id = couple1 and member_id = u_b and month = m_prev) = 15100,
         'salida retroactiva: el mes anterior al de salida sigue contando';
  assert not exists (select 1 from public.v_member_monthly_income where couple_id = couple1 and member_id = u_b and month >= m_mid),
         'salida retroactiva: el mes de salida y siguientes no cuentan';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m_mid) = 40000, 'total del mes de salida = solo A';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m_prev) = 55100, 'total anterior sin cambios';

  ---------------------------------------------------------------- 4) quien salio queda libre: crear otra pareja y no ver la anterior
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  couple_b := public.create_couple('Pb', 'Beto', 1000);
  assert couple_b <> couple1, 'B crea una pareja nueva';
  assert (select count(*) from public.expenses where couple_id = couple1) = 0, 'B sigue sin ver P1';
  assert (select count(*) from public.couple_members where user_id = u_b) = 1, 'B solo ve su fila activa (la de P1 queda oculta)';
  -- B (activo en otra pareja) no puede aceptar el codigo de P1
  ok := false;
  begin perform public.accept_invitation(v_code3); exception when others then ok := sqlerrm = 'already_in_couple'; end;
  assert ok, 'activo en otra pareja => already_in_couple';
  reset role;
  assert (select count(*) from public.couple_members where user_id = u_b) = 2, 'B: fila antigua (salio) + fila activa';
  assert (select count(*) from public.couple_members where user_id = u_b and left_at is null) = 1, 'B: una sola activa';
  assert (select used_at from public.invitations where couple_id = couple1 and code_hash = encode(extensions.digest(v_code3, 'sha256'), 'hex')) is null,
         'el fallo already_in_couple no consume el codigo';

  -- C no ve nada de B ni de P1 (sin fugas entre parejas)
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  couple2 := public.create_couple('P2', 'Carla', 30000);
  assert (select count(*) from public.couple_members where user_id in (u_a, u_b)) = 0, 'C no ve filas de A/B (ni las que salieron)';
  assert (select count(*) from public.v_member_monthly_income where couple_id in (couple1, couple_b)) = 0, 'C no ve vistas de P1/Pb';

  ---------------------------------------------------------------- 5) reingreso a la MISMA pareja con codigo nuevo
  -- B sale de su pareja nueva (queda huerfana) y acepta el codigo de A
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  perform public.leave_couple();
  assert public.accept_invitation(v_code3) = couple1, 'B reingresa a P1 con el codigo nuevo';
  reset role;
  assert (select count(*) from public.couple_members where couple_id = couple1 and user_id = u_b) = 1, 'reingreso: misma fila (sin duplicar (couple_id,user_id))';
  assert (select left_at is null and profile_completed = false and display_name = 'Beto' and monthly_income = 15000
            from public.couple_members where couple_id = couple1 and user_id = u_b),
         'reactivada: left_at NULL, profile_completed false, nombre e ingreso conservados';
  assert (select count(*) from public.couple_members where user_id = u_b) = 2, 'B: P1 (activa) + Pb (salio)';
  assert (select used_by from public.invitations where code_hash = encode(extensions.digest(v_code3, 'sha256'), 'hex')) = u_b, 'codigo usado por B';
  -- evento de reingreso (member_joined con op UPDATE) y el INSERT original
  assert (select count(*) from realtime.messages where topic = t1 and event = 'member_joined') = 2, 'member_joined: alta (INSERT) + reingreso (UPDATE)';
  assert (select pg_temp.jkeys(payload) from realtime.messages
           where topic = t1 and event = 'member_joined' and payload->>'op' = 'UPDATE') = 'couple_id,display_name,op,user_id',
         'claves exactas del member_joined de reingreso';
  -- B vuelve a ver P1 y a contar en todos los meses
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_b, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.expenses where couple_id = couple1) = n_exp, 'B vuelve a ver los gastos de P1';
  assert (select effective_income from public.v_member_monthly_income where couple_id = couple1 and member_id = u_b and month = m_next) = 15200,
         'reactivada: vuelve a contar en meses posteriores';
  assert (select total_income from public.v_monthly_totals where couple_id = couple1 and month = m_next) = 55200, 'total futuro de nuevo A + B';
  -- debe repetir el perfil (guard intacto): completar y no volver a false por cliente
  assert (select profile_completed from public.couple_members where user_id = u_b and left_at is null) is false, 'perfil pendiente tras reingresar';
  update public.couple_members set profile_completed = true where user_id = u_b and left_at is null;
  get diagnostics n = row_count; assert n = 1, 'B completa el perfil otra vez (nombre valido)';
  ok := false;
  begin update public.couple_members set profile_completed = false where user_id = u_b and left_at is null;
  exception when others then ok := sqlerrm = 'invalid_profile_transition'; end;
  assert ok, 'un cliente sigue sin poder volver a false';
  -- P1 vuelve a estar llena
  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.create_invitation(); exception when others then ok := sqlerrm = 'couple_full'; end;
  assert ok, 'P1 con 2 activos: couple_full';
  -- codigo usado (y fallos uniformes) => NULL; el limite de 5 fallos sigue vigente
  perform set_config('request.jwt.claims', json_build_object('sub', u_x, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code3) is null, 'codigo ya usado => NULL';
  assert public.accept_invitation('QQQQQQQQQQ') is null, 'invitacion caducada al salir => NULL';
  assert public.accept_invitation(null) is null, 'NULL => NULL';
  reset role;
  -- invitacion vencida (expires_at pasado) => NULL
  insert into public.invitations (couple_id, code_hash, created_by, created_at, expires_at)
    values (couple2, encode(extensions.digest('XXXXXXXXXX', 'sha256'), 'hex'), u_c, now() - interval '2 hours', now() - interval '1 hour');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_x, 'role', 'authenticated')::text, true);
  assert public.accept_invitation('XXXXXXXXXX') is null, 'invitacion vencida => NULL';
  perform set_config('request.jwt.claims', json_build_object('sub', u_y, 'role', 'authenticated')::text, true);
  assert public.accept_invitation('ZZZZZZZZZ1') is null, 'fallo 1 => NULL';
  assert public.accept_invitation('ZZZZZZZZZ2') is null, 'fallo 2 => NULL';
  assert public.accept_invitation('') is null, 'fallo 3 (vacio) => NULL';
  assert public.accept_invitation(null) is null, 'fallo 4 (null) => NULL';
  assert public.accept_invitation('ZZZZZZZZZ5') is null, 'fallo 5 => NULL';
  ok := false;
  begin perform public.accept_invitation('ZZZZZZZZZ6'); exception when others then ok := sqlerrm = 'too_many_attempts'; end;
  assert ok, 'tras 5 fallos: too_many_attempts';

  ---------------------------------------------------------------- 6) pareja 2: salida sin perfil completo, otro entra (limite de 2 ACTIVOS)
  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  select i.code into v_code_c1 from public.create_invitation(24) i;
  perform set_config('request.jwt.claims', json_build_object('sub', u_k, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code_c1) = couple2, 'K se une a P2';
  assert (select profile_completed from public.couple_members where user_id = u_k) is false, 'K pendiente';
  perform public.leave_couple();   -- permitido con profile_completed = false
  reset role;
  assert (select left_at is not null and profile_completed = false and display_name = 'Pareja'
            from public.couple_members where couple_id = couple2 and user_id = u_k), 'K salio sin completar el perfil';
  t2 := 'couple:' || couple2::text;
  assert (select payload->>'display_name' from realtime.messages where topic = t2 and event = 'member_left') = 'Pareja', 'member_left de K (nombre provisional)';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  select i.code into v_code_c2 from public.create_invitation(24) i;   -- 1 solo activo: puede invitar
  perform set_config('request.jwt.claims', json_build_object('sub', u_d, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code_c2) = couple2, 'D se une a P2 aunque ya hay 3 filas (K salio)';
  reset role;
  assert (select count(*) from public.couple_members where couple_id = couple2) = 3, 'P2: 3 filas';
  assert (select count(*) from public.couple_members where couple_id = couple2 and left_at is null) = 2, 'P2: 2 activos';
  -- ahora si esta llena: C no puede invitar y un tercero no entra (trigger)
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_c, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.create_invitation(); exception when others then ok := sqlerrm = 'couple_full'; end;
  assert ok, 'P2 con 2 activos: couple_full al invitar';
  reset role;
  insert into public.invitations (couple_id, code_hash, created_by, expires_at) values
    (couple2, encode(extensions.digest('EEEEEEEEEE', 'sha256'), 'hex'), u_c, now() + interval '1 day'),
    (couple2, encode(extensions.digest('FFFFFFFFFF', 'sha256'), 'hex'), u_c, now() + interval '1 day');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_f, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.accept_invitation('EEEEEEEEEE'); exception when others then ok := sqlerrm = 'couple_full'; end;
  assert ok, 'tercero en P2 llena => couple_full (trigger, solo activos)';
  reset role;
  assert (select used_at from public.invitations where code_hash = encode(extensions.digest('EEEEEEEEEE', 'sha256'), 'hex')) is null,
         'couple_full revierte el consumo de la invitacion';
  assert not exists (select 1 from public.couple_members where user_id = u_f), 'F no entro';

  -- K (salio de P2) se une a OTRA pareja (P4): fila nueva, la de P2 queda como historial
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_m, 'role', 'authenticated')::text, true);
  couple4 := public.create_couple('P4', 'Mia', 20000);
  select i.code into v_code_m from public.create_invitation(24) i;
  perform set_config('request.jwt.claims', json_build_object('sub', u_k, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code_m) = couple4, 'K (salio de P2) se une a P4';
  ok := false;
  begin perform public.accept_invitation('FFFFFFFFFF'); exception when others then ok := sqlerrm = 'already_in_couple'; end;
  assert ok, 'K activo en P4 no acepta otro codigo';
  reset role;
  assert (select count(*) from public.couple_members where user_id = u_k) = 2 and
         (select count(*) from public.couple_members where user_id = u_k and left_at is null) = 1, 'K: historial (P2) + activa (P4)';
  -- K sale de P4 y trata de reingresar a P2 LLENA (reactivacion): el trigger de activos lo impide
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_k, 'role', 'authenticated')::text, true);
  perform public.leave_couple();
  ok := false;
  begin perform public.accept_invitation('FFFFFFFFFF'); exception when others then ok := sqlerrm = 'couple_full'; end;
  assert ok, 'reingreso a una pareja llena => couple_full';
  reset role;
  assert (select left_at is not null from public.couple_members where couple_id = couple2 and user_id = u_k), 'K sigue fuera de P2';
  assert (select used_at from public.invitations where code_hash = encode(extensions.digest('FFFFFFFFFF', 'sha256'), 'hex')) is null,
         'reingreso fallido revierte el consumo';
  assert (select count(*) from public.couple_members where couple_id = couple4 and left_at is null) = 1, 'P4: queda M (K salio)';

  ---------------------------------------------------------------- 7) identidad solo por auth.uid(): nadie sale por otro
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_d, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.leave_couple(u_c); exception when undefined_function then ok := true; end;
  assert ok, 'leave_couple no admite un user_id (firma sin parametros)';
  ok := false;
  begin update public.couple_members set left_at = now() where user_id = u_c; exception when insufficient_privilege then ok := true; end;
  assert ok, 'UPDATE directo de left_at (ajeno) denegado por privilegio de columna';
  ok := false;
  begin update public.couple_members set left_at = now() where user_id = u_d; exception when insufficient_privilege then ok := true; end;
  assert ok, 'UPDATE directo de left_at (propio) denegado: solo por RPC';
  ok := false;
  begin update public.couple_members set left_at = null where user_id = u_d; exception when insufficient_privilege then ok := true; end;
  assert ok, 'tampoco se puede "reactivar" por cliente';
  ok := false;
  begin delete from public.couple_members where user_id = u_c; exception when insufficient_privilege then ok := true; end;
  assert ok, 'no hay DELETE directo en couple_members (no se puede quitar a nadie)';
  -- un usuario libre que llama leave_couple no afecta a nadie
  perform set_config('request.jwt.claims', json_build_object('sub', u_x, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.leave_couple(); exception when others then ok := sqlerrm = 'not_in_couple'; end;
  assert ok, 'sin pareja => not_in_couple';
  reset role;
  assert (select count(*) from public.couple_members where couple_id = couple2 and left_at is null) = 2, 'P2 intacta tras los intentos ajenos';
  assert (select count(*) from public.couple_members where couple_id = couple1 and left_at is null) = 2, 'P1 intacta tras los intentos ajenos';

  ---------------------------------------------------------------- 8) unico miembro sale: pareja HUERFANA
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_e, 'role', 'authenticated')::text, true);
  couple3 := public.create_couple('P3', 'Eva', 5000);
  select i.code into v_code_e from public.create_invitation(24) i;
  perform public.leave_couple();     -- el unico miembro puede salir
  ok := false;
  begin perform public.leave_couple(); exception when others then ok := sqlerrm = 'not_in_couple'; end;
  assert ok, 'doble llamada del unico miembro => not_in_couple';
  assert (select count(*) from public.couples where id = couple3) = 0, 'huerfana: nadie la ve';
  assert (select count(*) from public.categories where couple_id = couple3) = 0, 'huerfana: ni sus categorias';
  reset role;
  t3 := 'couple:' || couple3::text;
  assert (select count(*) from public.couple_members where couple_id = couple3 and left_at is null) = 0, 'huerfana: 0 activos';
  assert (select count(*) from public.couple_members where couple_id = couple3) = 1, 'huerfana: la fila se conserva';
  assert (select count(*) from public.categories where couple_id = couple3) > 0, 'huerfana: datos intactos';
  assert (select count(*) from public.invitations where couple_id = couple3 and used_at is null) = 0, 'huerfana: invitaciones caducadas';
  assert (select count(*) from realtime.messages where topic = t3 and event = 'member_left') = 1, 'member_left tambien en huerfana';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_x, 'role', 'authenticated')::text, true);
  -- X ya acumulo 4 fallos (usado, caducada al salir, null, vencida); este es el 5to (aun permitido): el codigo de la huerfana ya no existe
  assert public.accept_invitation(v_code_e) is null, 'el codigo de una pareja huerfana ya no une a nadie';
  reset role;
  assert not exists (select 1 from public.couple_members where user_id = u_x), 'X no entro a la huerfana';
  -- E queda libre: crea otra pareja
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_e, 'role', 'authenticated')::text, true);
  couple3b := public.create_couple('P3b', 'Eva', 5000);
  assert couple3b <> couple3, 'E crea otra pareja tras dejar la huerfana';
  reset role;

  ---------------------------------------------------------------- 9) indice unico parcial: comportamiento
  ok := false;
  begin insert into public.couple_members (couple_id, user_id, display_name) values (couple4, u_d, 'dup');   -- D ya esta activo en P2
  exception when unique_violation then ok := true; end;
  assert ok, 'dos filas ACTIVAS del mismo usuario => unique_violation';
  ok := false;
  begin insert into public.couple_members (couple_id, user_id, display_name) values (couple2, u_c, 'dup');   -- (couple_id, user_id) repetido
  exception when unique_violation then ok := true; end;
  assert ok, 'la unicidad (couple_id, user_id) se conserva (pk)';
  insert into public.couple_members (couple_id, user_id, display_name, left_at) values (couple4, u_d, 'historial', now());
  assert (select count(*) from public.couple_members where user_id = u_d) = 2, 'una fila inactiva extra no choca con el indice parcial';
  assert (select count(*) from public.couple_members where couple_id = couple4 and left_at is null) = 1, 'la fila inactiva no ocupa lugar';

  ---------------------------------------------------------------- 10) RLS de las demas parejas intacta
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_d, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.couple_members where couple_id in (couple1, couple3, couple4)) = 0, 'D no ve P1/P3/P4';
  assert (select count(*) from public.couple_members where couple_id = couple2) = 3, 'D (activo) ve las 3 filas de P2, con la de K marcada';
  assert (select count(*) from public.couple_members where couple_id = couple2 and left_at is not null) = 1, 'solo K figura como salido en P2';
  perform set_config('request.jwt.claims', json_build_object('sub', u_k, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.couple_members where couple_id in (couple2, couple4)) = 0, 'K (libre) no ve P2 ni P4';
  reset role;

  raise notice 'OK 07_leave_couple';
end $$;

rollback;
