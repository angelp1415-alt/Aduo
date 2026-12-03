-- Prueba de la migracion 0900: tiempo real privado por pareja (Broadcast desde la BD) y perfil pendiente (profile_completed).
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/05b_realtime_and_profile.test.sql
-- Requiere migraciones 0100..0700 + 0900 aplicadas (la 0800 es independiente) y esquema auth/realtime de Supabase.
-- Transaccion con ROLLBACK final. Solo local/staging (inserta en auth.users y lee realtime.messages).
-- Supuesto: el rol que ejecuta (postgres en Supabase) tiene BYPASSRLS para leer realtime.messages sin politicas.
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

-- Helper (solo esta transaccion): claves de un jsonb, ordenadas, separadas por coma.
-- jkeys IGNORA `id`: realtime.send de Supabase agrega un `id` (uuid) a los payloads objeto que no lo traen.
-- jkeys_all NO ignora nada: se usa en expense / income_adjustment, cuyo payload trae `id` propio (el del trigger).
create function pg_temp.jkeys(j jsonb) returns text
language sql immutable as $$
  select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(j) k where k <> 'id'
$$;
create function pg_temp.jkeys_all(j jsonb) returns text
language sql immutable as $$
  select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(j) k
$$;

do $$
declare
  a uuid := '00000000-0000-4000-8000-0000000009a1';  -- pareja 1, creador
  b uuid := '00000000-0000-4000-8000-0000000009a2';  -- pareja 1, entra por codigo
  c uuid := '00000000-0000-4000-8000-0000000009c1';  -- pareja 2, creador
  d uuid := '00000000-0000-4000-8000-0000000009d1';  -- sin pareja
  x uuid := '00000000-0000-4000-8000-0000000009e1';  -- sin pareja (fuerza bruta)
  couple1 uuid; couple2 uuid; cat1 uuid; cat2 uuid; e1 uuid; e2 uuid; adj1 uuid;
  v_code text; v_code2 text; t1 text; t2 text; n int; ok boolean;
  m0 date := date_trunc('month', current_date)::date;
  r record; p text;
begin
  insert into auth.users (id, email) values
    (a, 'rt-a@example.test'), (b, 'rt-b@example.test'), (c, 'rt-c@example.test'),
    (d, 'rt-d@example.test'), (x, 'rt-x@example.test');

  ---------------------------------------------------------------- 0) catalogo: columna, default, grants, backfill
  assert exists (select 1 from pg_attribute a2
                  where a2.attrelid = 'public.couple_members'::regclass and a2.attname = 'profile_completed'
                    and a2.atttypid = 'boolean'::regtype and a2.attnotnull and not a2.attisdropped),
         'profile_completed boolean not null';
  assert (select pg_get_expr(df.adbin, df.adrelid) from pg_attrdef df
           where df.adrelid = 'public.couple_members'::regclass
             and df.adnum = (select a2.attnum from pg_attribute a2
                              where a2.attrelid = df.adrelid and a2.attname = 'profile_completed')) = 'false',
         'DEFAULT false para altas futuras';
  -- Backfill: ADD COLUMN ... DEFAULT true guarda attmissingval = {t}: las filas EXISTENTES se leen como true.
  -- (si la tabla se reescribio despues, atthasmissing = false y no hay nada que comprobar aqui)
  assert (select (not a2.atthasmissing) or a2.attmissingval::text = '{t}' from pg_attribute a2
           where a2.attrelid = 'public.couple_members'::regclass and a2.attname = 'profile_completed'),
         'filas existentes deben quedar en true (attmissingval)';
  -- Mismo mecanismo en vivo (tabla temporal): fila previa => true, fila nueva => false.
  create temp table _bf (id int) on commit drop;
  insert into _bf values (1);
  alter table _bf add column p boolean not null default true;
  alter table _bf alter column p set default false;
  insert into _bf (id) values (2);
  assert (select _bf.p from _bf where _bf.id = 1) is true, 'backfill: fila previa en true';
  assert (select _bf.p from _bf where _bf.id = 2) is false, 'alta nueva en false';

  assert has_column_privilege('authenticated', 'public.couple_members', 'profile_completed', 'UPDATE'), 'falta UPDATE profile_completed';
  assert has_column_privilege('authenticated', 'public.couple_members', 'display_name', 'UPDATE'), 'falta UPDATE display_name';
  assert has_column_privilege('authenticated', 'public.couple_members', 'monthly_income', 'UPDATE'), 'falta UPDATE monthly_income';
  foreach p in array array['couple_id', 'user_id', 'joined_at', 'updated_at'] loop
    assert not has_column_privilege('authenticated', 'public.couple_members', p, 'UPDATE'), format('sobra UPDATE en %s', p);
  end loop;
  assert not has_column_privilege('anon', 'public.couple_members', 'profile_completed', 'UPDATE'), 'anon actualiza profile_completed';
  assert not has_column_privilege('anon', 'public.couple_members', 'profile_completed', 'SELECT'), 'anon lee profile_completed';

  ---------------------------------------------------------------- 1) create_couple => true; accept_invitation => false
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  couple1 := public.create_couple('P1', 'Ana', 40000);
  select id into cat1 from public.categories where couple_id = couple1 and name = 'Luz';
  assert (select profile_completed from public.couple_members where user_id = a) is true, 'creador: profile_completed true';
  select i.code into v_code from public.create_invitation(24) i;

  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  couple2 := public.create_couple('P2', 'Carla', 30000);
  select id into cat2 from public.categories where couple_id = couple2 and name = 'Luz';
  assert (select profile_completed from public.couple_members where user_id = c) is true, 'creador 2: true';
  select i.code into v_code2 from public.create_invitation(24) i;

  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = couple1, 'B se une a P1';
  assert (select profile_completed from public.couple_members where user_id = b) is false, 'quien entra por codigo: false';
  assert (select display_name from public.couple_members where user_id = b) = 'Pareja', 'entra como Pareja';
  assert (select monthly_income from public.couple_members where user_id = b) = 0, 'entra con ingreso 0';

  ---------------------------------------------------------------- 2) contrato de accept_invitation INTACTO
  reset role;
  assert (select pg_get_function_identity_arguments(p2.oid) = 'p_code text' and p2.prorettype = 'uuid'::regtype
                 and p2.pronargs = 1 and p2.prosecdef and p2.proconfig @> array['search_path=""']
            from pg_proc p2 where p2.oid = 'public.accept_invitation(text)'::regprocedure),
         'firma accept_invitation(p_code text) returns uuid, security definer, search_path vacio';
  assert not has_function_privilege('anon', 'public.accept_invitation(text)', 'EXECUTE'), 'anon ejecuta accept_invitation';
  assert has_function_privilege('authenticated', 'public.accept_invitation(text)', 'EXECUTE'), 'authenticated no ejecuta accept_invitation';
  assert (select pg_get_function_identity_arguments(p2.oid) = 'p_name text, p_display_name text, p_monthly_income numeric, p_currency text, p_time_zone text'
                 and p2.pronargdefaults = 5 and p2.prorettype = 'uuid'::regtype
            from pg_proc p2 where p2.oid = 'public.create_couple(text,text,numeric,text,text)'::regprocedure),
         'firma create_couple (1500: 5 parametros, 5 DEFAULT)';
  assert not has_function_privilege('anon', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'anon ejecuta create_couple';

  set local role authenticated;
  -- fallo uniforme = NULL (el codigo ya fue usado por B); ya en pareja => already_in_couple; pareja llena => couple_full
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) is null, 'codigo usado => NULL (uso unico)';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.accept_invitation(v_code2); exception when others then ok := sqlerrm = 'already_in_couple'; end;
  assert ok, 'miembro no acepta otro codigo';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  ok := false;
  begin perform public.create_invitation(); exception when others then ok := sqlerrm = 'couple_full'; end;
  assert ok, 'pareja llena no invita (max 2)';

  -- limite de intentos: 5 fallos (todos NULL) y el 6to, aunque sea valido, lanza too_many_attempts
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  assert public.accept_invitation('ZZZZZZZZZ1') is null, 'fallo 1 => NULL';
  assert public.accept_invitation('ZZZZZZZZZ2') is null, 'fallo 2 => NULL';
  assert public.accept_invitation(null) is null, 'fallo 3 (null) => NULL';
  assert public.accept_invitation('') is null, 'fallo 4 (vacio) => NULL';
  assert public.accept_invitation('ZZZZZZZZZ5') is null, 'fallo 5 => NULL';
  ok := false;
  begin perform public.accept_invitation(v_code2); exception when others then ok := sqlerrm = 'too_many_attempts'; end;
  assert ok, 'tras 5 fallos: too_many_attempts';
  -- Bajo RLS X ve 0 filas de P2 (aislamiento); "no entro" se comprueba como duenio.
  assert (select count(*) from public.couple_members where couple_id = couple2) = 0, 'RLS: X no ve la pareja ajena';
  reset role;
  assert (select count(*) from public.couple_members where couple_id = couple2) = 1, 'X no entro a P2';
  assert not exists (select 1 from public.couple_members where user_id = x), 'X no tiene fila de miembro';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);

  ---------------------------------------------------------------- 3) un miembro no edita a su pareja ni cambia couple_id/user_id
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  update public.couple_members set display_name = 'hack', monthly_income = 1, profile_completed = false where user_id = a;
  get diagnostics n = row_count; assert n = 0, 'B no edita a A';
  ok := false;
  begin update public.couple_members set couple_id = couple2 where user_id = b; exception when insufficient_privilege then ok := true; end;
  assert ok, 'couple_id no actualizable';
  ok := false;
  begin update public.couple_members set user_id = a where user_id = b; exception when insufficient_privilege then ok := true; end;
  assert ok, 'user_id no actualizable';
  ok := false;
  begin update public.couple_members set joined_at = now() where user_id = b; exception when insufficient_privilege then ok := true; end;
  assert ok, 'joined_at no actualizable';

  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.couple_members set profile_completed = true, display_name = 'Beto' where user_id = b;
  get diagnostics n = row_count; assert n = 0, 'A no completa el perfil de B';
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  update public.couple_members set profile_completed = true where couple_id = couple1;
  get diagnostics n = row_count; assert n = 0, 'C no toca miembros de P1';
  reset role;
  assert (select profile_completed from public.couple_members where user_id = b) is false, 'B sigue pendiente';
  assert (select display_name from public.couple_members where user_id = a) = 'Ana', 'A intacta';

  ---------------------------------------------------------------- 4) guard: solo false->true, nombre valido
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  ok := false;
  begin update public.couple_members set profile_completed = true where user_id = b;   -- nombre sigue 'Pareja'
  exception when others then ok := sqlerrm = 'invalid_name'; end;
  assert ok, 'completar con nombre Pareja debe fallar (invalid_name)';
  ok := false;
  begin update public.couple_members set display_name = '  pAReja ', profile_completed = true where user_id = b;
  exception when others then ok := sqlerrm = 'invalid_name'; end;
  assert ok, 'Pareja con espacios/mayusculas debe fallar';
  ok := false;
  begin update public.couple_members set display_name = '   ', profile_completed = true where user_id = b;
  exception when others then ok := sqlerrm = 'invalid_name'; end;
  assert ok, 'nombre vacio debe fallar';
  ok := false;
  begin update public.couple_members set profile_completed = null where user_id = b; exception when others then ok := true; end;
  assert ok, 'profile_completed null debe fallar';
  assert (select profile_completed from public.couple_members where user_id = b) is false, 'sigue false tras los fallos';

  -- Editar nombre/ingreso sin completar: permitido (no emite evento de perfil completado)
  update public.couple_members set monthly_income = 12000 where user_id = b;
  get diagnostics n = row_count; assert n = 1, 'B edita su ingreso';

  update public.couple_members set display_name = 'Beto', monthly_income = 15000, profile_completed = true where user_id = b;
  get diagnostics n = row_count; assert n = 1, 'B completa su perfil (false -> true)';
  assert (select profile_completed from public.couple_members where user_id = b) is true, 'B completo';
  ok := false;
  begin update public.couple_members set profile_completed = false where user_id = b;
  exception when others then ok := sqlerrm = 'invalid_profile_transition'; end;
  assert ok, 'true -> false debe fallar';
  update public.couple_members set monthly_income = 16000 where user_id = b;   -- true -> true (sin cambio): ok
  get diagnostics n = row_count; assert n = 1, 'update normal tras completar';

  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  ok := false;
  begin update public.couple_members set profile_completed = false where user_id = a;
  exception when others then ok := sqlerrm = 'invalid_profile_transition'; end;
  assert ok, 'el creador tampoco puede volver a false';
  reset role;
  ok := false;
  begin update public.couple_members set profile_completed = false where user_id = a;   -- tambien para postgres
  exception when others then ok := sqlerrm = 'invalid_profile_transition'; end;
  assert ok, 'ni siquiera el duenio: el trigger aplica a todos';

  ---------------------------------------------------------------- 5) eventos: generar actividad
  t1 := 'couple:' || couple1::text;
  t2 := 'couple:' || couple2::text;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.expenses (couple_id, category_id, paid_by, amount, note)
    values (couple1, cat1, a, 1234.50, 'secreto-nota') returning id into e1;
  update public.expenses set amount = 2000 where id = e1;
  insert into public.expenses (couple_id, category_id, paid_by, amount, note)
    values (couple1, cat1, a, 10, 'otra-nota') returning id into e2;
  delete from public.expenses where id = e2;
  insert into public.income_adjustments (couple_id, member_id, month, kind, amount, label, note)
    values (couple1, a, m0, 'sumar', 500, 'Bono', 'nota-privada') returning id into adj1;
  update public.income_adjustments set amount = 700 where id = adj1;
  delete from public.income_adjustments where id = adj1;

  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  insert into public.expenses (couple_id, category_id, paid_by, amount, note)
    values (couple2, cat2, c, 99, 'nota-de-P2');
  reset role;

  -- Conteo por evento y operacion (pareja 1)
  select count(*) into n from realtime.messages where topic = t1;
  assert n >= 1, 'no hay mensajes: realtime.send no disponible o fallo (ver WARNING rt_*_changed)';
  assert (select count(*) from realtime.messages where topic = t1 and event = 'expense') = 4, '4 eventos expense (I,U,I,D)';
  assert (select count(*) from realtime.messages where topic = t1 and event = 'expense' and payload->>'op' = 'INSERT') = 2, '2 INSERT';
  assert (select count(*) from realtime.messages where topic = t1 and event = 'expense' and payload->>'op' = 'UPDATE') = 1, '1 UPDATE';
  assert (select count(*) from realtime.messages where topic = t1 and event = 'expense' and payload->>'op' = 'DELETE'
                and (payload->>'id')::uuid = e2) = 1, '1 DELETE del gasto e2';
  assert (select count(*) from realtime.messages where topic = t1 and event = 'income_adjustment') = 3, '3 eventos income_adjustment';
  -- "se unio": solo B (el INSERT del creador no emite); "perfil completado": solo B, una vez
  assert (select count(*) from realtime.messages where topic = t1 and event = 'member_joined') = 1, 'un solo member_joined';
  assert (select (payload->>'user_id')::uuid from realtime.messages where topic = t1 and event = 'member_joined') = b, 'member_joined es B';
  assert (select count(*) from realtime.messages where topic = t1 and event = 'member_profile_completed') = 1, 'un perfil completado';
  assert (select payload->>'display_name' from realtime.messages where topic = t1 and event = 'member_profile_completed') = 'Beto',
         'perfil completado lleva el nombre nuevo';
  -- Pareja 2: solo su gasto
  assert (select count(*) from realtime.messages where topic = t2) = 1, 'P2: un solo mensaje';

  ---------------------------------------------------------------- 6) payload MINIMO (claves exactas) y sin datos extra
  assert (select pg_temp.jkeys_all(payload) from realtime.messages
           where topic = t1 and event = 'expense' and payload->>'op' = 'INSERT' and (payload->>'id')::uuid = e1)
         = 'actor_id,actor_name,amount,category,category_id,couple_id,id,op', 'claves exactas de expense';
  assert (select pg_temp.jkeys_all(payload) from realtime.messages
           where topic = t1 and event = 'expense' and payload->>'op' = 'DELETE')
         = 'actor_id,actor_name,amount,category,category_id,couple_id,id,op', 'claves exactas de expense DELETE';
  assert (select pg_temp.jkeys_all(payload) from realtime.messages where topic = t1 and event = 'income_adjustment' limit 1)
         = 'actor_id,actor_name,amount,couple_id,id,kind,label,member_id,op', 'claves exactas de income_adjustment';
  assert (select pg_temp.jkeys(payload) from realtime.messages where topic = t1 and event = 'member_joined')
         = 'couple_id,display_name,op,user_id', 'claves exactas de member_joined';
  assert (select pg_temp.jkeys(payload) from realtime.messages where topic = t1 and event = 'member_profile_completed')
         = 'couple_id,display_name,op,user_id', 'claves exactas de member_profile_completed';
  -- valores utiles para el aviso
  select m.payload into r from realtime.messages m
   where m.topic = t1 and m.event = 'expense' and m.payload->>'op' = 'INSERT' and (m.payload->>'id')::uuid = e1;
  assert (r.payload->>'amount')::numeric = 1234.50 and r.payload->>'category' = 'Luz'
         and r.payload->>'actor_name' = 'Ana' and (r.payload->>'actor_id')::uuid = a
         and (r.payload->>'couple_id')::uuid = couple1, 'valores del aviso de gasto';
  -- nada sensible en ningun mensaje de las dos parejas
  assert not exists (select 1 from realtime.messages m
                      where m.topic in (t1, t2)
                        and (m.payload::text ~* 'secreto-nota|otra-nota|nota-privada|nota-de-P2|code_hash|created_by|monthly_income|spent_on'
                             or m.payload::text like '%' || v_code || '%' or m.payload::text like '%' || v_code2 || '%')),
         'payload con datos extra (notas, codigo, ingreso, created_by)';
  -- todo mensaje es Broadcast privado y su topic coincide con el couple_id de su payload (sin mezclar parejas)
  assert not exists (select 1 from realtime.messages m
                      where m.topic in (t1, t2)
                        and (m.extension <> 'broadcast' or m.private is not true
                             or m.topic <> 'couple:' || (m.payload->>'couple_id'))),
         'mensaje no privado/broadcast o topic distinto del couple_id';
  assert not exists (select 1 from realtime.messages m where m.topic = t1 and (m.payload->>'couple_id')::uuid = couple2), 'P2 en topic de P1';
  assert not exists (select 1 from realtime.messages m where m.topic = t2 and (m.payload->>'couple_id')::uuid = couple1), 'P1 en topic de P2';
  -- ni la invitacion ni los intentos fallidos emiten nada
  assert not exists (select 1 from realtime.messages m where m.topic in (t1, t2) and m.event not in
                      ('expense', 'income_adjustment', 'member_joined', 'member_profile_completed')), 'eventos no previstos';

  ---------------------------------------------------------------- 7) politica de realtime.messages
  assert (select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass), 'RLS activo en realtime.messages';
  assert (select count(*) from pg_policies where schemaname = 'realtime' and tablename = 'messages'
             and policyname = 'rt_couple_broadcast_select' and cmd = 'SELECT' and roles = array['authenticated']::name[]) = 1,
         'politica rt_couple_broadcast_select (SELECT, authenticated)';
  assert not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages'
                      and cmd in ('INSERT', 'ALL') and (roles && array['authenticated', 'anon', 'public']::name[])),
         'los clientes no deben poder enviar (sin politica INSERT/ALL)';
  assert (select private.couple_topic_id(t1)) = couple1, 'topic valido => uuid';
  assert private.couple_topic_id(upper(t1)) is null, 'topic en mayusculas => NULL';
  assert private.couple_topic_id('couple:xyz') is null, 'topic malformado => NULL';
  assert private.couple_topic_id(t1 || ' ') is null and private.couple_topic_id(t1 || E'\n') is null, 'sufijo => NULL';
  assert private.couple_topic_id('room:' || couple1::text) is null, 'otro prefijo => NULL';
  assert private.couple_topic_id(null) is null, 'NULL => NULL';

  -- Miembros de P1 (A y B) reciben su topic
  set local role authenticated;
  perform set_config('realtime.topic', t1, true);
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages where topic = t1;
  assert n >= 8, 'A (miembro) debe poder recibir el topic de su pareja';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages where topic = t1;
  assert n >= 8, 'B (miembro) debe poder recibir el topic de su pareja';

  -- C (pareja 2) y D (sin pareja) NO pueden suscribirse al topic de P1: ninguna fila visible
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages;
  assert n = 0, 'C no debe recibir nada con el topic de P1';
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages;
  assert n = 0, 'D (sin pareja) no debe recibir el topic de P1';
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages;
  assert n = 0, 'X (sin pareja) no debe recibir el topic de P1';

  -- A tampoco puede usar el topic de P2, ni topics ajenos/malformados/vacios
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  foreach p in array array['couple:' || couple2::text, 'couple:' || gen_random_uuid()::text, 'couple:xyz',
                           'couple:' || upper(couple1::text), couple1::text, 'room:' || couple1::text, ''] loop
    perform set_config('realtime.topic', p, true);
    select count(*) into n from realtime.messages;
    assert n = 0, format('A no debe recibir con el topic %L', p);
  end loop;
  -- ... y C si recibe el suyo
  perform set_config('realtime.topic', t2, true);
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  select count(*) into n from realtime.messages where topic = t2;
  assert n = 1, 'C recibe el topic de P2';

  -- Un cliente no puede emitir/suplantar eventos en el topic de su pareja (sin politica INSERT)
  perform set_config('realtime.topic', t1, true);
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  ok := false;
  begin
    insert into realtime.messages (topic, extension, event, payload, private)
    values (t1, 'broadcast', 'expense', '{"op":"DELETE"}'::jsonb, true);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'authenticated no debe poder insertar en realtime.messages';

  -- anon: sin acceso (permission denied o 0 filas)
  reset role;
  set local role anon;
  perform set_config('realtime.topic', t1, true);
  ok := false;
  begin
    select count(*) into n from realtime.messages;
    ok := n = 0;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon no debe recibir nada';
  reset role;
  perform set_config('realtime.topic', '', true);

  ---------------------------------------------------------------- 8) funciones: sin EXECUTE para clientes y DEFINER con search_path vacio
  foreach p in array array['private.rt_expense_changed()', 'private.rt_income_adjustment_changed()',
                           'private.rt_member_changed()', 'private.guard_member_profile()'] loop
    assert not has_function_privilege('anon', p, 'EXECUTE'), format('anon ejecuta %s', p);
    assert not has_function_privilege('authenticated', p, 'EXECUTE'), format('authenticated ejecuta %s', p);
  end loop;
  assert not has_function_privilege('anon', 'private.couple_topic_id(text)', 'EXECUTE'), 'anon ejecuta couple_topic_id';
  assert has_function_privilege('authenticated', 'private.couple_topic_id(text)', 'EXECUTE'), 'la politica necesita EXECUTE';
  assert (select bool_and(p2.prosecdef and p2.proconfig @> array['search_path=""'])
            from pg_proc p2 where p2.oid in ('private.rt_expense_changed()'::regprocedure,
                 'private.rt_income_adjustment_changed()'::regprocedure, 'private.rt_member_changed()'::regprocedure)),
         'triggers de realtime: SECURITY DEFINER + search_path vacio';
  assert (select count(*) from pg_trigger where not tgisinternal and tgenabled <> 'D' and tgname in
            ('trg_expenses_realtime', 'trg_income_adjustments_realtime', 'trg_couple_members_realtime',
             'trg_couple_members_profile_guard')) = 4, '4 triggers activos';

  raise notice 'OK 05b_realtime_and_profile';
end $$;

rollback;
