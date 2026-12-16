-- Prueba de la migracion 2100 (avisos push). Requiere 0100..2100 y el esquema auth de Supabase.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/16_push_notifications.test.sql   (transaccion con ROLLBACK)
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
  ua uuid := '00000000-0000-4000-8000-000021000001';
  ub uuid := '00000000-0000-4000-8000-000021000002';
  uc uuid := '00000000-0000-4000-8000-000021000003';
  c1 uuid; c2 uuid; v_code text; x text; n int;
  ep_a text := 'https://push.example.test/send/AAAAAAAAAAAAAAAAAAAA';
  ep_b text := 'https://push.example.test/send/BBBBBBBBBBBBBBBBBBBB';
  ep_c text := 'https://push.example.test/send/CCCCCCCCCCCCCCCCCCCC';
  k1 text := 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
  k2 text := 'tBHItJI5svbpez7KI4CCXg';
begin
  insert into auth.users (id, email) values (ua, 'push-a@example.test'), (ub, 'push-b@example.test'), (uc, 'push-c@example.test');

  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  c1 := public.create_couple('Pareja A', 'Ana', 0);
  select i.code into v_code from public.create_invitation(24) i;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = c1, 'B se une a la pareja de A';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  c2 := public.create_couple('Pareja C', 'Carla', 0);
  reset role;

  -- estructura
  assert (select relrowsecurity from pg_class where oid = 'public.push_subscriptions'::regclass)
     and (select relrowsecurity from pg_class where oid = 'public.notification_prefs'::regclass), 'RLS activo';
  assert not has_table_privilege('authenticated', 'public.push_subscriptions', 'INSERT')
     and not has_table_privilege('authenticated', 'public.push_subscriptions', 'UPDATE'), 'las suscripciones solo se crean por RPC';
  assert not has_table_privilege('anon', 'public.push_subscriptions', 'SELECT')
     and not has_function_privilege('anon', 'public.partner_push_targets(text,numeric)', 'EXECUTE')
     and not has_function_privilege('anon', 'public.save_push_subscription(text,text,text,text)', 'EXECUTE'), 'anon sin acceso';
  assert not has_column_privilege('authenticated', 'public.notification_prefs', 'user_id', 'UPDATE'), 'user_id de prefs inmutable';

  -- A y B registran un dispositivo; C (otra pareja) tambien
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.save_push_subscription(ep_a, k1, k2, 'Chrome A');
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  perform public.save_push_subscription(ep_b, k1, k2, 'Chrome B');
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  perform public.save_push_subscription(ep_c, k1, k2, 'Chrome C');

  -- formato invalido
  x := pg_temp.try_sql(format($q$select public.save_push_subscription('http://inseguro.test/x', %L, %L)$q$, k1, k2));
  assert x like '23514%', 'solo endpoints https: ' || x;
  x := pg_temp.try_sql($q$select public.save_push_subscription('https://push.example.test/ok', 'corta', 'corta')$q$);
  assert x like '23514%', 'claves con largo valido: ' || x;

  -- cada quien ve solo lo suyo
  select count(*) into n from public.push_subscriptions;
  assert n = 1, 'C solo ve su dispositivo';

  -- A recibe como destino SOLO el dispositivo de B (su pareja), nunca el propio ni el de C
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  select count(*) into n from public.partner_push_targets('expense', 100);
  assert n = 1, 'A tiene 1 destino';
  assert (select endpoint from public.partner_push_targets('expense', 100)) = ep_b, 'el destino es el dispositivo de B';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  select count(*) into n from public.partner_push_targets('expense', 100);
  assert n = 0, 'C no tiene pareja con dispositivos';

  -- preferencias de B: sin avisos de metas, monto minimo 500, ocultar montos
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  insert into public.notification_prefs (on_goal, min_amount, show_amounts) values (false, 500, false);
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  select count(*) into n from public.partner_push_targets('goal', 1000);
  assert n = 0, 'B apago los avisos de metas';
  select count(*) into n from public.partner_push_targets('expense', 100);
  assert n = 0, 'monto menor al minimo de B: sin aviso';
  select count(*) into n from public.partner_push_targets('expense', 800);
  assert n = 1, 'monto sobre el minimo: avisa';
  assert (select show_amounts from public.partner_push_targets('expense', 800)) = false, 'respeta ocultar montos';
  x := pg_temp.try_sql($q$select * from public.partner_push_targets('otro', 1)$q$);
  assert x like '22023%', 'evento invalido: ' || x;

  -- equipo compartido: si C inicia sesion en el navegador de A, el dispositivo pasa a C
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  perform public.save_push_subscription(ep_a, k1, k2, 'Chrome compartido');
  reset role;
  assert (select user_id from public.push_subscriptions where endpoint = ep_a) = uc, 'el dispositivo ahora es de C';

  -- limpieza: A puede retirar el dispositivo caducado de B (su pareja) pero NO el de C
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.prune_push_subscription(ep_c);
  reset role;
  assert (select count(*) from public.push_subscriptions where endpoint = ep_c) = 1, 'A no puede borrar el dispositivo de otra pareja';
  set local role authenticated;
  perform public.prune_push_subscription(ep_b);
  reset role;
  assert (select count(*) from public.push_subscriptions where endpoint = ep_b) = 0, 'A retira el dispositivo caducado de su pareja';

  -- quien salio de la pareja deja de ser destino
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.save_push_subscription(ep_b, k1, k2, 'Chrome B');
  perform public.leave_couple();
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  select count(*) into n from public.partner_push_targets('expense', 9999);
  assert n = 0, 'B ya salio: no recibe avisos de la pareja';

  -- anon: sin permiso
  reset role;
  set local role anon;
  x := pg_temp.try_sql($q$select * from public.partner_push_targets('expense', 1)$q$);
  assert x like '42501%', 'anon sin permiso: ' || x;
  reset role;
end $$;

rollback;
select 'OK 16_push_notifications' as resultado;
