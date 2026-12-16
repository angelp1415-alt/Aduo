-- Prueba de la migracion 1800 (registro de comercios). Requiere 0100..1800 y el esquema auth de Supabase.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/13_merchant_registry.test.sql   (transaccion con ROLLBACK)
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
  u_in  uuid := '00000000-0000-4000-8000-000018000001';  -- con pareja
  u_out uuid := '00000000-0000-4000-8000-000018000002';  -- sin pareja
  x text;
  n int;
begin
  insert into auth.users (id, email) values (u_in, 'mr-1@example.test'), (u_out, 'mr-2@example.test');
  perform set_config('request.jwt.claims', json_build_object('sub', u_in, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.create_couple('Pareja test', 'Ana', 0);
  reset role;

  insert into private.merchant_registry (rnc, label, activity) values ('131880681', 'FARMACIA TEST', 'VENTA AL POR MENOR');

  -- estructura: RLS activo, sin acceso directo para clientes
  assert (select relrowsecurity from pg_class where oid = 'private.merchant_registry'::regclass), 'RLS activo';
  assert not has_table_privilege('authenticated', 'private.merchant_registry', 'SELECT,INSERT,UPDATE,DELETE')
         and not has_table_privilege('anon', 'private.merchant_registry', 'SELECT,INSERT,UPDATE,DELETE'), 'clientes sin acceso a la tabla';
  assert not has_function_privilege('anon', 'public.merchant_lookup(text)', 'EXECUTE')
         and has_function_privilege('authenticated', 'public.merchant_lookup(text)', 'EXECUTE'), 'ACL de la funcion';

  -- formato: el CHECK rechaza RNC de 11 digitos (cedulas)
  x := pg_temp.try_sql($q$insert into private.merchant_registry (rnc) values ('00112345678')$q$);
  assert x like '23514%', 'rechaza cedulas: ' || x;

  -- miembro de una pareja: encuentra el comercio
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_in, 'role', 'authenticated')::text, true);
  select count(*) into n from public.merchant_lookup('131880681');
  assert n = 1, 'miembro encuentra el comercio';
  select count(*) into n from public.merchant_lookup('999999999');
  assert n = 0, 'RNC desconocido: sin filas';
  select count(*) into n from public.merchant_lookup('13188068; drop');
  assert n = 0, 'formato invalido: sin filas';
  x := pg_temp.try_sql($q$select * from private.merchant_registry$q$);
  assert x like '42501%' or x like '42P01%', 'sin lectura directa: ' || x;

  -- usuario sin pareja: no obtiene nada
  perform set_config('request.jwt.claims', json_build_object('sub', u_out, 'role', 'authenticated')::text, true);
  select count(*) into n from public.merchant_lookup('131880681');
  assert n = 0, 'sin pareja no obtiene datos';

  -- anon: sin EXECUTE
  reset role;
  set local role anon;
  x := pg_temp.try_sql($q$select * from public.merchant_lookup('131880681')$q$);
  assert x like '42501%', 'anon sin permiso: ' || x;
  reset role;
end $$;

rollback;
select 'OK 13_merchant_registry' as resultado;
