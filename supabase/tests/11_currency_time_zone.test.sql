-- Prueba de la migracion 1500: moneda y zona horaria por pareja.
-- Cubre: catalogo (CHECK de moneda y de forma de zona, DEFAULT, trigger, columnas legibles solo por authenticated, una unica sobrecarga
-- de create_couple, ACL), create_couple con monedas/zonas distintas, normalizacion de moneda, invalid_currency / invalid_time_zone
-- (y orden de validaciones), llamada vieja de 3 argumentos (compatibilidad), parejas existentes en DOP / Santo Domingo, clientes sin
-- UPDATE de currency/time_zone, trigger de inmutabilidad para el duenio, CHECK directos, y set_finance_settings con la zona de la pareja.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/11_currency_time_zone.test.sql
-- Requiere 0100..1500 aplicadas (la 1200 es opcional) y esquema auth de Supabase. Transaccion con ROLLBACK final.
-- Solo local/staging/dev (inserta en auth.users; el rol que ejecuta debe poder asumir anon/authenticated: postgres en Supabase).
-- No lee realtime.messages: no depende de las particiones de Realtime.
begin;

-- Helper (solo esta transaccion): ejecuta una sentencia y devuelve 'ok' o 'SQLSTATE:constraint:mensaje'.
create function pg_temp.try_sql(q text) returns text
  language plpgsql
as $$
declare c text;
begin
  execute q;
  return 'ok';
exception when others then
  get stacked diagnostics c = constraint_name;
  return sqlstate || ':' || coalesce(c, '') || ':' || sqlerrm;
end $$;

do $$
declare
  u  uuid[] := array[]::uuid[];
  jw text[] := array[]::text[];
  i int;
  cp uuid[] := array[]::uuid[];
  a_ok boolean; x text; r record; n int;
  ex_id uuid;              -- pareja "existente" (insertada como antes de la 1500, sin moneda ni zona)
  v_exp date; v_k date; v_p date; v_d date;
  k_couple uuid; p_couple uuid; d_couple uuid;
  jn text := json_build_object('role', 'authenticated')::text;
  codes text[] := array['JPY','KRW','CLP','ISK','UGX','VND','PYG','XOF','XAF','XPF','KMF','GNF','RWF','DJF','BIF','VUV',
                        'KWD','BHD','OMR','JOD','TND','IQD','LYD'];
  c text;
begin
  -- 14 usuarios de prueba: indices 1..14 (UUID propios, correos @example.test)
  for i in 1..14 loop
    u  := u  || ('00000000-0000-4000-8000-0000150001' || lpad(i::text, 2, '0'))::uuid;
    jw := jw || json_build_object('sub', u[i], 'role', 'authenticated')::text;
    insert into auth.users (id, email) values (u[i], 'ct-' || i || '@example.test');
  end loop;

  ---------------------------------------------------------------- 0) catalogo
  assert exists (select 1 from pg_attribute a where a.attrelid = 'public.couples'::regclass and a.attname = 'time_zone'
                    and not a.attisdropped and a.atttypid = 'text'::regtype and a.attnotnull
                    and pg_get_expr((select d.adbin from pg_attrdef d where d.adrelid = a.attrelid and d.adnum = a.attnum), a.attrelid)
                        = '''America/Santo_Domingo''::text'), 'time_zone text NOT NULL DEFAULT Santo Domingo';
  assert (select pg_get_expr(d.adbin, d.adrelid) = '''DOP''::bpchar'
            from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
           where d.adrelid = 'public.couples'::regclass and a.attname = 'currency'), 'currency conserva DEFAULT DOP';
  assert (select count(*) from pg_constraint where conrelid = 'public.couples'::regclass and conname = 'ck_couples_currency'
             and contype = 'c' and convalidated) = 1,
         'ck_couples_currency validado';
  assert (select pg_get_constraintdef(oid) like '%JPY%' and pg_get_constraintdef(oid) like '%LYD%'
            from pg_constraint where conrelid = 'public.couples'::regclass and conname = 'ck_couples_currency'),
         'ck_couples_currency lista las monedas sin 2 decimales';
  assert exists (select 1 from pg_constraint where conrelid = 'public.couples'::regclass and conname = 'ck_couples_time_zone_shape'
                    and contype = 'c' and convalidated), 'ck_couples_time_zone_shape validado';
  assert not exists (select 1 from pg_catalog.pg_timezone_names z
                      where char_length(z.name) not between 1 and 64 or z.name !~ '^[A-Za-z0-9_+/-]+$'),
         'todo nombre de pg_timezone_names cumple el CHECK de forma (ninguna zona valida seria rechazada por el CHECK)';
  assert exists (select 1 from pg_catalog.pg_timezone_names z where z.name = 'America/Santo_Domingo'), 'la zona por defecto existe';
  -- trigger de inmutabilidad
  assert (select pg_get_triggerdef(t.oid) ilike '%BEFORE UPDATE OF currency, time_zone ON public.couples%FOR EACH ROW%'
            from pg_trigger t where t.tgrelid = 'public.couples'::regclass and t.tgname = 'trg_couples_locale_immutable'
             and not t.tgisinternal and t.tgenabled <> 'D'), 'trigger BEFORE UPDATE OF currency, time_zone activo';
  assert (select not p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                 and p.prosrc like '%currency_immutable%'
                 and not has_function_privilege('anon', p.oid, 'EXECUTE') and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
            from pg_proc p where p.oid = 'private.guard_couple_locale_immutable()'::regprocedure),
         'guard: INVOKER, search_path vacio, sin EXECUTE para clientes';
  -- columnas: legibles por authenticated, no por anon; sin UPDATE para clientes (solo name)
  assert has_column_privilege('authenticated', 'public.couples', 'currency', 'SELECT')
         and has_column_privilege('authenticated', 'public.couples', 'time_zone', 'SELECT'), 'authenticated lee currency y time_zone';
  assert not has_column_privilege('anon', 'public.couples', 'currency', 'SELECT')
         and not has_column_privilege('anon', 'public.couples', 'time_zone', 'SELECT')
         and not has_any_column_privilege('anon', 'public.couples', 'SELECT,INSERT,UPDATE,REFERENCES'), 'anon no lee ni escribe couples';
  assert not has_column_privilege('authenticated', 'public.couples', 'currency', 'UPDATE')
         and not has_column_privilege('authenticated', 'public.couples', 'time_zone', 'UPDATE')
         and not has_column_privilege('authenticated', 'public.couples', 'currency', 'INSERT')
         and not has_column_privilege('authenticated', 'public.couples', 'time_zone', 'INSERT'),
         'authenticated sin UPDATE/INSERT de currency y time_zone';
  assert has_column_privilege('authenticated', 'public.couples', 'name', 'UPDATE'), 'authenticated sigue editando name';
  -- una unica sobrecarga de create_couple (si no, PostgREST la ve ambigua)
  assert (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'create_couple') = 1,
         'una unica sobrecarga de public.create_couple';
  assert to_regprocedure('public.create_couple(text,text,numeric)') is null, 'la firma vieja de 3 argumentos ya no existe';
  assert (select pg_get_function_identity_arguments(p.oid)
                   = 'p_name text, p_display_name text, p_monthly_income numeric, p_currency text, p_time_zone text'
                 and p.pronargdefaults = 5 and p.prorettype = 'uuid'::regtype and p.prosecdef
                 and coalesce(p.proconfig @> array['search_path=""'], false)
                 and p.prosrc like '%invalid_currency%' and p.prosrc like '%invalid_time_zone%' and p.prosrc like '%left_at is null%'
                 and p.prosrc like '%invalid_name%' and p.prosrc like '%profile_completed%'
                 and (p.prosrc like '%pg_catalog.pg_timezone_names%' or p.prosrc like '%private.time_zone_names%')   -- 1600
            from pg_proc p where p.oid = 'public.create_couple(text,text,numeric,text,text)'::regprocedure),
         'create_couple 5 parametros con DEFAULT, DEFINER, search_path vacio, validaciones presentes';
  assert not has_function_privilege('anon', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'anon ejecuta create_couple';
  assert has_function_privilege('authenticated', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'authenticated sin create_couple';
  assert not has_function_privilege('public', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'PUBLIC ejecuta create_couple';
  -- set_finance_settings: misma firma, ahora con la zona de la pareja
  assert (select p.pronargs = 2 and p.prorettype = 'void'::regtype and p.prosecdef
                 and coalesce(p.proconfig @> array['search_path=""'], false)
                 and p.proargnames = array['p_contribution_pct', 'p_split_mode']
                 and p.prosrc like '%time_zone%' and p.prosrc not like '%America/Santo_Domingo%' and p.prosrc like '%for update%'
            from pg_proc p where p.oid = 'public.set_finance_settings(numeric,text)'::regprocedure),
         'set_finance_settings: misma firma, usa time_zone y ya no la zona fija';
  assert not has_function_privilege('anon', 'public.set_finance_settings(numeric,text)', 'EXECUTE')
         and has_function_privilege('authenticated', 'public.set_finance_settings(numeric,text)', 'EXECUTE'), 'ACL de set_finance_settings';

  ---------------------------------------------------------------- 1) parejas "existentes" (como antes de la 1500) y CHECK directos (como duenio)
  insert into public.couples (name, created_by) values ('Existente', u[14]) returning id into ex_id;
  assert (select currency = 'DOP' and time_zone = 'America/Santo_Domingo' from public.couples where id = ex_id),
         'fila sin moneda ni zona explicitas queda en DOP / America/Santo_Domingo';
  foreach c in array codes loop
    x := pg_temp.try_sql(format('insert into public.couples (name, created_by, currency) values (''X'', %L, %L)', u[14], c));
    assert x like '23514:ck_couples_currency:%', 'el CHECK rechaza ' || c || ': ' || x;
  end loop;
  foreach c in array array['US', 'usd', 'US1', '123', 'DO$', 'EURO'] loop
    x := pg_temp.try_sql(format('insert into public.couples (name, created_by, currency) values (''X'', %L, %L)', u[14], c));
    assert x like '2%:%', 'el CHECK/tipo rechaza ' || c || ': ' || x;   -- 23514 (forma) o 22001 (EURO no cabe en char(3))
  end loop;
  foreach c in array array['USD', 'EUR', 'MXN', 'COP', 'DOP', 'ZZZ'] loop
    x := pg_temp.try_sql(format('insert into public.couples (name, created_by, currency) values (''X'', %L, %L)', u[14], c));
    assert x = 'ok', 'el CHECK acepta ' || c || ': ' || x;
  end loop;
  foreach c in array array['', 'a b', 'Mars/Phobos!', 'x;y', repeat('a', 65)] loop
    x := pg_temp.try_sql(format('insert into public.couples (name, created_by, time_zone) values (''X'', %L, %L)', u[14], c));
    assert x like '23514:ck_couples_time_zone_shape:%', 'el CHECK de forma rechaza zona [' || c || ']: ' || x;
  end loop;
  x := pg_temp.try_sql(format('insert into public.couples (name, created_by, time_zone) values (''X'', %L, NULL)', u[14]));
  assert x like '23502:%', 'time_zone NULL rechazado (NOT NULL): ' || x;

  set local role authenticated;

  ---------------------------------------------------------------- 2) create_couple con monedas y zonas distintas
  perform set_config('request.jwt.claims', jw[1], true);
  cp := cp || public.create_couple('P-USD', 'Ana', 1000, 'USD', 'America/New_York');
  perform set_config('request.jwt.claims', jw[2], true);
  cp := cp || public.create_couple('P-EUR', 'Beto', 500, 'EUR', 'Europe/Madrid');
  perform set_config('request.jwt.claims', jw[3], true);
  cp := cp || public.create_couple('P-MXN', 'Cami', 0, 'MXN', 'America/Mexico_City');
  perform set_config('request.jwt.claims', jw[4], true);
  cp := cp || public.create_couple('P-COP', 'Dani', 0, 'COP', 'America/Bogota');
  perform set_config('request.jwt.claims', jw[5], true);
  cp := cp || public.create_couple('P-UTC', 'Eli', 0, 'DOP', 'UTC');                      -- DOP con otra zona
  perform set_config('request.jwt.claims', jw[6], true);
  cp := cp || public.create_couple('P-NZ', 'Fer', 0, 'NZD', 'Pacific/Auckland');
  perform set_config('request.jwt.claims', jw[7], true);
  cp := cp || public.create_couple('P-lower', 'Gus', 0, ' usd ', 'America/Chicago');      -- minusculas y espacios => 'USD'

  perform set_config('request.jwt.claims', jw[1], true);
  assert (select currency = 'USD' and time_zone = 'America/New_York' from public.couples where id = cp[1]), 'pareja USD / New_York';
  assert (select count(*) from public.budget_groups where couple_id = cp[1]) > 0, 'create_couple siembra la plantilla';
  assert (select m.profile_completed and m.display_name = 'Ana' and m.monthly_income = 1000
            from public.couple_members m where m.couple_id = cp[1] and m.user_id = u[1]), 'miembro creador: perfil completo, nombre e ingreso';
  perform set_config('request.jwt.claims', jw[2], true);
  assert (select currency = 'EUR' and time_zone = 'Europe/Madrid' from public.couples where id = cp[2]), 'pareja EUR / Madrid';
  perform set_config('request.jwt.claims', jw[3], true);
  assert (select currency = 'MXN' and time_zone = 'America/Mexico_City' from public.couples where id = cp[3]), 'pareja MXN / Mexico_City';
  perform set_config('request.jwt.claims', jw[4], true);
  assert (select currency = 'COP' and time_zone = 'America/Bogota' from public.couples where id = cp[4]), 'pareja COP / Bogota';
  perform set_config('request.jwt.claims', jw[5], true);
  assert (select currency = 'DOP' and time_zone = 'UTC' from public.couples where id = cp[5]), 'pareja DOP / UTC';
  perform set_config('request.jwt.claims', jw[6], true);
  assert (select currency = 'NZD' and time_zone = 'Pacific/Auckland' from public.couples where id = cp[6]), 'pareja NZD / Auckland';
  perform set_config('request.jwt.claims', jw[7], true);
  assert (select currency = 'USD' and time_zone = 'America/Chicago' from public.couples where id = cp[7]), 'moneda en minusculas y con espacios se normaliza a USD';
  -- aislamiento: la pareja 1 no ve la moneda/zona de la 2
  perform set_config('request.jwt.claims', jw[1], true);
  assert (select count(*) from public.couples where id = cp[2]) = 0, 'no se ve la pareja ajena';

  ---------------------------------------------------------------- 3) validaciones (usuario 8: ningun intento deja pareja)
  perform set_config('request.jwt.claims', jw[8], true);
  foreach c in array array['ZZ', 'JPY', 'KWD', '123', '', '   ', 'US', 'EURO', 'D0P'] loop
    x := pg_temp.try_sql(format('select public.create_couple(''P'', ''H'', 0, %L, ''America/Bogota'')', c));
    assert x = '22023::invalid_currency', 'invalid_currency para [' || c || ']: ' || x;
  end loop;
  foreach c in array codes loop
    x := pg_temp.try_sql(format('select public.create_couple(''P'', ''H'', 0, %L, ''America/Bogota'')', lower(c)));
    assert x = '22023::invalid_currency', 'invalid_currency tambien en minusculas para ' || c || ': ' || x;
  end loop;
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, NULL, ''America/Bogota'')');
  assert x = '22023::invalid_currency', 'moneda NULL explicita => invalid_currency: ' || x;
  foreach c in array array['Mars/Phobos', '', ' ', 'america/bogota ', 'America/Bogota ', 'xx', 'UTC; drop table x'] loop
    x := pg_temp.try_sql(format('select public.create_couple(''P'', ''H'', 0, ''USD'', %L)', c));
    assert x = '22023::invalid_time_zone', 'invalid_time_zone para [' || c || ']: ' || x;
  end loop;
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, ''USD'', NULL)');
  assert x = '22023::invalid_time_zone', 'zona NULL explicita => invalid_time_zone: ' || x;
  -- orden: invalid_name va antes que moneda y zona; moneda antes que zona
  x := pg_temp.try_sql('select public.create_couple(''  '', ''H'', 0, ''ZZ'', ''Mars/Phobos'')');
  assert x = '22023::invalid_name', 'invalid_name primero: ' || x;
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, ''ZZ'', ''Mars/Phobos'')');
  assert x = '22023::invalid_currency', 'invalid_currency antes que invalid_time_zone: ' || x;
  -- already_in_couple sigue antes de todo
  perform set_config('request.jwt.claims', jw[1], true);
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, ''ZZ'', ''Mars/Phobos'')');
  assert x like 'P0001::already_in_couple', 'already_in_couple va primero: ' || x;
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, ''USD'', ''America/Bogota'')');
  assert x like 'P0001::already_in_couple', 'sigue sin permitir una segunda pareja activa: ' || x;
  -- sin sesion
  perform set_config('request.jwt.claims', jn, true);
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, ''USD'', ''America/Bogota'')');
  assert x like '28000::not_authenticated', 'sin sesion => not_authenticated: ' || x;
  -- tras todos los intentos fallidos, el usuario 8 sigue sin pareja
  reset role;
  assert not exists (select 1 from public.couple_members where user_id = u[8]), 'los intentos invalidos no crearon miembro';
  assert (select count(*) from public.couples where created_by = u[8]) = 0, 'los intentos invalidos no crearon pareja';
  set local role authenticated;

  ---------------------------------------------------------------- 4) compatibilidad: la app vieja (3 argumentos / nombrados / sin argumentos)
  perform set_config('request.jwt.claims', jw[9], true);
  cp := cp || public.create_couple('Vieja', 'Hugo', 100);                                  -- cp[8]
  assert (select currency = 'DOP' and time_zone = 'America/Santo_Domingo' from public.couples where id = cp[8]),
         'llamada de 3 argumentos: DOP / Santo Domingo';
  perform set_config('request.jwt.claims', jw[10], true);
  cp := cp || public.create_couple(p_name := 'Nombrada', p_display_name := 'Ines', p_monthly_income := 5);   -- cp[9] (estilo PostgREST)
  assert (select currency = 'DOP' and time_zone = 'America/Santo_Domingo' from public.couples where id = cp[9]),
         'llamada nombrada de 3 argumentos: DOP / Santo Domingo';
  perform set_config('request.jwt.claims', jw[11], true);
  cp := cp || public.create_couple();                                                       -- cp[10]: la validacion de nombres usa los DEFAULT
  assert (select currency = 'DOP' and time_zone = 'America/Santo_Domingo' from public.couples where id = cp[10]), 'sin argumentos: DOP / Santo Domingo';
  -- moneda explicita y zona omitida (y al reves)
  perform set_config('request.jwt.claims', jw[12], true);
  cp := cp || public.create_couple('Mixta', 'Jose', 0, 'EUR');                              -- cp[11]
  assert (select currency = 'EUR' and time_zone = 'America/Santo_Domingo' from public.couples where id = cp[11]), 'moneda sola: zona por defecto';

  ---------------------------------------------------------------- 5) clientes no pueden cambiar moneda ni zona
  perform set_config('request.jwt.claims', jw[1], true);
  x := pg_temp.try_sql(format('update public.couples set currency = ''EUR'' where id = %L', cp[1]));
  assert x like '42501:%', 'UPDATE currency por un cliente: permission denied (' || x || ')';
  x := pg_temp.try_sql(format('update public.couples set time_zone = ''UTC'' where id = %L', cp[1]));
  assert x like '42501:%', 'UPDATE time_zone por un cliente: permission denied (' || x || ')';
  x := pg_temp.try_sql(format('update public.couples set currency = currency where id = %L', cp[1]));
  assert x like '42501:%', 'ni siquiera reasignando el mismo valor (' || x || ')';
  x := pg_temp.try_sql(format('insert into public.couples (name, created_by, currency) values (''Z'', %L, ''USD'')', u[1]));
  assert x like '42501:%', 'INSERT directo en couples: denegado (' || x || ')';
  update public.couples set name = 'P-USD renombrada' where id = cp[1];
  assert (select name = 'P-USD renombrada' and currency = 'USD' and time_zone = 'America/New_York' from public.couples where id = cp[1]),
         'el cliente sigue pudiendo cambiar name y nada mas';
  set local role anon;
  x := pg_temp.try_sql('select currency from public.couples');
  assert x like '42501:%', 'anon no lee couples (' || x || ')';
  x := pg_temp.try_sql('select public.create_couple(''P'', ''H'', 0, ''USD'', ''UTC'')');
  assert x like '42501:%', 'anon no ejecuta create_couple (' || x || ')';
  reset role;

  ---------------------------------------------------------------- 6) el trigger bloquea tambien al duenio (todos los roles)
  x := pg_temp.try_sql(format('update public.couples set currency = ''EUR'' where id = %L', cp[1]));
  assert x like '23514::currency_immutable', 'duenio: cambiar currency => currency_immutable 23514: ' || x;
  x := pg_temp.try_sql(format('update public.couples set time_zone = ''UTC'' where id = %L', cp[1]));
  assert x like '23514::currency_immutable', 'duenio: cambiar time_zone => currency_immutable 23514: ' || x;
  x := pg_temp.try_sql(format('update public.couples set currency = ''EUR'', time_zone = ''UTC'' where id = %L', cp[1]));
  assert x like '23514::currency_immutable', 'duenio: cambiar ambas: ' || x;
  x := pg_temp.try_sql(format('update public.couples set currency = ''USD'', time_zone = ''America/New_York'' where id = %L', cp[1]));
  assert x = 'ok', 'reasignar los mismos valores no cambia nada y pasa: ' || x;
  x := pg_temp.try_sql('update public.couples set currency = ''EUR''');   -- masivo: la primera fila que cambie aborta toda la sentencia
  assert x like '23514::currency_immutable', 'UPDATE masivo tambien bloqueado: ' || x;
  assert (select currency = 'USD' and time_zone = 'America/New_York' from public.couples where id = cp[1]), 'la fila no cambio';
  assert (select currency = 'DOP' and time_zone = 'America/Santo_Domingo' from public.couples where id = ex_id), 'la pareja existente sigue en DOP / Santo Domingo';
  -- otros UPDATE del duenio (sin tocar esas columnas) siguen funcionando
  update public.couples set name = 'Existente 2' where id = ex_id;
  assert (select name = 'Existente 2' from public.couples where id = ex_id), 'UPDATE de otras columnas sin problema';
  -- se puede borrar la pareja (cascade) sin que el trigger estorbe
  delete from public.couples where id = ex_id;
  assert not exists (select 1 from public.couples where id = ex_id), 'DELETE de pareja no depende del trigger';

  ---------------------------------------------------------------- 7) set_finance_settings usa la zona de la pareja
  -- Tres parejas: Kiritimati (UTC+14), Pago_Pago (UTC-11) y la de Santo Domingo (cp[8], creada con la llamada vieja).
  set local role authenticated;
  perform set_config('request.jwt.claims', jw[13], true);
  k_couple := public.create_couple('Kiri', 'Kai', 0, 'USD', 'Pacific/Kiritimati');
  perform set_config('request.jwt.claims', jw[14], true);
  p_couple := public.create_couple('Pago', 'Pia', 0, 'USD', 'Pacific/Pago_Pago');
  v_k := date_trunc('month', now() at time zone 'Pacific/Kiritimati')::date;
  v_p := date_trunc('month', now() at time zone 'Pacific/Pago_Pago')::date;
  v_d := date_trunc('month', now() at time zone 'America/Santo_Domingo')::date;

  perform set_config('request.jwt.claims', jw[13], true);
  perform public.set_finance_settings(30, '50_50');
  assert (select count(*) from public.couple_finance_settings where couple_id = k_couple) = 1, 'una fila para Kiritimati';
  assert (select effective_from from public.couple_finance_settings where couple_id = k_couple) = v_k,
         'Kiritimati: effective_from = primer dia del mes en Pacific/Kiritimati (' || v_k || ')';
  perform set_config('request.jwt.claims', jw[14], true);
  perform public.set_finance_settings(40, 'proporcional');
  assert (select effective_from from public.couple_finance_settings where couple_id = p_couple) = v_p,
         'Pago_Pago: effective_from = primer dia del mes en Pacific/Pago_Pago (' || v_p || ')';
  perform set_config('request.jwt.claims', jw[9], true);
  perform public.set_finance_settings(null, '50_50');
  assert (select effective_from from public.couple_finance_settings where couple_id = cp[8]) = v_d,
         'pareja de Santo Domingo: igual que antes (' || v_d || ')';
  -- una pareja en UTC (cp[5]) y otra en Auckland (cp[6]) con su propia expresion
  perform set_config('request.jwt.claims', jw[5], true);
  perform public.set_finance_settings(10, null);
  assert (select effective_from from public.couple_finance_settings where couple_id = cp[5])
         = date_trunc('month', now() at time zone 'UTC')::date, 'pareja UTC';
  perform set_config('request.jwt.claims', jw[6], true);
  perform public.set_finance_settings(null, 'off');
  assert (select effective_from from public.couple_finance_settings where couple_id = cp[6])
         = date_trunc('month', now() at time zone 'Pacific/Auckland')::date, 'pareja Auckland';
  -- cada pareja solo ve lo suyo y el valor vigente se lee con SU mes
  perform set_config('request.jwt.claims', jw[13], true);
  assert (select count(*) from public.couple_finance_settings) = 1, 'Kiritimati ve solo su fila';
  assert (select contribution_pct from public.couple_finance_settings where effective_from = v_k) = 30.00, 'valor guardado';
  -- repetir el cambio en la misma pareja actualiza la MISMA fila del mes (UPSERT con la clave calculada en su zona)
  perform public.set_finance_settings(35, null);
  assert (select count(*) from public.couple_finance_settings) = 1, 'segundo cambio del mes: misma fila';
  assert (select contribution_pct = 35.00 and split_mode = '50_50' from public.couple_finance_settings where effective_from = v_k),
         'se conserva el otro campo y se actualiza el pct';
  -- contrato de errores intacto
  x := pg_temp.try_sql('select public.set_finance_settings(null, null)');
  assert x like '22023::nothing_to_change', 'nothing_to_change: ' || x;
  x := pg_temp.try_sql('select public.set_finance_settings(101, null)');
  assert x like '22023::invalid_contribution_pct', 'invalid_contribution_pct: ' || x;
  x := pg_temp.try_sql('select public.set_finance_settings(10, ''raro'')');
  assert x like '22023::invalid_split_mode', 'invalid_split_mode: ' || x;
  perform set_config('request.jwt.claims', jn, true);
  x := pg_temp.try_sql('select public.set_finance_settings(10, null)');
  assert x like '28000::not_authenticated', 'not_authenticated: ' || x;
  perform set_config('request.jwt.claims', jw[8], true);   -- usuario 8: sin pareja
  x := pg_temp.try_sql('select public.set_finance_settings(10, null)');
  assert x like 'P0001::not_in_couple', 'not_in_couple: ' || x;
  reset role;

  -- las filas de ajustes fueron las unicas escritas por estas RPC
  assert (select count(*) from public.couple_finance_settings where couple_id in (k_couple, p_couple, cp[8], cp[5], cp[6])) = 5,
         'una fila por pareja que cambio ajustes';

  raise notice 'OK 11_currency_time_zone';
end $$;

rollback;
