-- Prueba de la migracion 1600 (auditoria-07 M-1 / L-1): catalogo private.time_zone_names para create_couple.
-- NO EJECUTADA todavia (la 1600 no esta aplicada en ningun entorno). Requiere 0100..1600 y esquema auth de Supabase.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/12_time_zone_catalog.test.sql   (transaccion con ROLLBACK)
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
  u uuid := '00000000-0000-4000-8000-000016000001';
  x text; c text;
begin
  insert into auth.users (id, email) values (u, 'tzc-1@example.test');

  -- catalogo: RLS activo, sin privilegios para clientes, sin posix/right/Factory, con las zonas de uso normal
  assert (select relrowsecurity from pg_class where oid = 'private.time_zone_names'::regclass), 'RLS activo en el catalogo';
  assert not has_table_privilege('authenticated', 'private.time_zone_names', 'SELECT,INSERT,UPDATE,DELETE')
         and not has_table_privilege('anon', 'private.time_zone_names', 'SELECT,INSERT,UPDATE,DELETE'), 'clientes sin acceso al catalogo';
  assert not exists (select 1 from private.time_zone_names where name ~ '^(posix|right)/' or name in ('Factory', 'posixrules', 'localtime')),
         'sin posix/, right/, Factory, posixrules ni localtime';
  assert (select count(*) from private.time_zone_names
           where name in ('America/Santo_Domingo', 'America/New_York', 'Europe/Madrid', 'UTC', 'Pacific/Kiritimati')) = 5, 'zonas comunes presentes';
  assert not exists (select 1 from public.couples c where not exists (select 1 from private.time_zone_names z where z.name = c.time_zone)),
         'toda zona guardada en couples esta en el catalogo';
  assert (select p.prosrc like '%private.time_zone_names%' and p.prosrc not like '%pg_timezone_names%'
            from pg_proc p where p.oid = 'public.create_couple(text,text,numeric,text,text)'::regprocedure), 'create_couple usa el catalogo';
  assert not has_function_privilege('anon', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE')
         and has_function_privilege('authenticated', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'ACL intacta';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  foreach c in array array['right/America/New_York', 'posix/UTC', 'Factory', 'posixrules', 'localtime', 'Mars/Phobos'] loop
    x := pg_temp.try_sql(format('select public.create_couple(''P'', ''H'', 0, ''USD'', %L)', c));
    assert x = '22023::invalid_time_zone', 'rechaza [' || c || ']: ' || x;
  end loop;
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, ''USD'', ''America/Bogota'')');
  assert x = 'ok', 'zona valida aceptada: ' || x;
  x := pg_temp.try_sql('select name from private.time_zone_names limit 1');
  assert x like '42501::%', 'authenticated no lee el catalogo: ' || x;
  reset role;

  raise notice 'OK 12_time_zone_catalog';
end $$;

rollback;
