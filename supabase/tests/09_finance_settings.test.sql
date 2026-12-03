-- Prueba de la migracion 1300: fondo comun (aporte %), modo de reparto, categories.is_shared, v_monthly_shared_paid y evento settings_changed.
-- Cubre: catalogo (tabla, RLS, grants, RPC, vista, trigger), aislamiento entre parejas, sin escritura directa, set_finance_settings
-- (crea/actualiza la fila del mes actual, validaciones, conservar el otro campo, perfil incompleto, no autenticado, sin pareja),
-- valores efectivos por mes con historial (el pasado no cambia), is_shared sin tocar otras columnas, vista de compartidos (suma, RLS,
-- overflow, efecto de quien salio), ex-miembro sin acceso, anon sin EXECUTE y evento realtime con payload exacto.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/09_finance_settings.test.sql
-- Requiere 0100..1100 + 1300 aplicadas (la 1200 es opcional) y esquema auth/realtime de Supabase. Transaccion con ROLLBACK final.
-- Solo local/staging (inserta en auth.users y lee realtime.messages; el rol que ejecuta debe poder asumir anon/authenticated y leer
-- realtime.messages sin politicas: postgres en Supabase). Las fechas de gastos son explicitas (dia 11 del mes) para no depender de la
-- zona horaria de current_date.
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

-- Helper (solo esta transaccion; se usa siempre como el rol que ejecuta): claves de un jsonb, ordenadas, separadas por coma.
create function pg_temp.jkeys(j jsonb) returns text
  language sql immutable
as $$ select string_agg(k, ',' order by k) from jsonb_object_keys(j) k where k <> 'id' $$;  -- realtime.send agrega `id`

do $$
declare
  a uuid := '00000000-0000-4000-8000-000013000a01';  -- pareja 1 (creador, activo)
  b uuid := '00000000-0000-4000-8000-000013000a02';  -- pareja 1 (entra por codigo, luego sale)
  c uuid := '00000000-0000-4000-8000-000013000c01';  -- pareja 2
  e uuid := '00000000-0000-4000-8000-000013000e01';  -- sin pareja
  ja text := json_build_object('sub', a, 'role', 'authenticated')::text;
  jb text := json_build_object('sub', b, 'role', 'authenticated')::text;
  jc text := json_build_object('sub', c, 'role', 'authenticated')::text;
  je text := json_build_object('sub', e, 'role', 'authenticated')::text;
  jn text := json_build_object('role', 'authenticated')::text;               -- sin sub => auth.uid() NULL
  v_month date := date_trunc('month', now() at time zone 'America/Santo_Domingo')::date;
  m1 date := (date_trunc('month', now() at time zone 'America/Santo_Domingo') - interval '1 month')::date;
  m3 date := (date_trunc('month', now() at time zone 'America/Santo_Domingo') - interval '3 month')::date;
  m5 date := (date_trunc('month', now() at time zone 'America/Santo_Domingo') - interval '5 month')::date;
  couple1 uuid; couple2 uuid; t1 text; t2 text;
  cat_luz uuid; cat_apt uuid; cat_tr uuid; cat2 uuid; grp_var uuid;
  v_code text; n int; n0 int; ok boolean; x text; r record; j jsonb; snap1 text; snap2 text;
begin
  insert into auth.users (id, email) values
    (a, 'fs-a@example.test'), (b, 'fs-b@example.test'), (c, 'fs-c@example.test'), (e, 'fs-e@example.test');

  ---------------------------------------------------------------- 0) catalogo
  assert to_regclass('public.couple_finance_settings') is not null, 'tabla couple_finance_settings';
  assert (select relrowsecurity from pg_class where oid = 'public.couple_finance_settings'::regclass), 'RLS activo';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'couple_finance_settings') = 1,
         'una sola politica en couple_finance_settings';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'couple_finance_settings'
             and cmd = 'SELECT' and roles = array['authenticated']::name[]) = 1, 'la politica es SELECT para authenticated';
  assert has_table_privilege('authenticated', 'public.couple_finance_settings', 'SELECT'), 'authenticated lee';
  assert not has_table_privilege('authenticated', 'public.couple_finance_settings', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
         'authenticated sin escritura ni TRUNCATE/REFERENCES/TRIGGER a nivel tabla';
  assert not has_any_column_privilege('authenticated', 'public.couple_finance_settings', 'INSERT,UPDATE'),
         'authenticated sin INSERT/UPDATE por columna';
  assert not has_any_column_privilege('anon', 'public.couple_finance_settings', 'SELECT,INSERT,UPDATE,REFERENCES')
         and not has_table_privilege('anon', 'public.couple_finance_settings', 'DELETE,TRUNCATE,TRIGGER'), 'anon sin nada en la tabla';
  assert (select format_type(a2.atttypid, a2.atttypmod) = 'numeric(5,2)' and a2.attnotnull and not a2.atthasdef
            from pg_attribute a2 where a2.attrelid = 'public.couple_finance_settings'::regclass and a2.attname = 'contribution_pct'),
         'contribution_pct numeric(5,2) NOT NULL sin default';
  assert (select a2.attnotnull and not a2.atthasdef from pg_attribute a2
           where a2.attrelid = 'public.couple_finance_settings'::regclass and a2.attname = 'split_mode'),
         'split_mode NOT NULL sin default';
  assert exists (select 1 from pg_constraint where conrelid = 'public.couple_finance_settings'::regclass
                   and conname = 'pk_couple_finance_settings' and contype = 'p' and array_length(conkey, 1) = 2),
         'PK (couple_id, effective_from)';
  assert exists (select 1 from pg_constraint where conrelid = 'public.couple_finance_settings'::regclass
                   and contype = 'f' and confrelid = 'public.couples'::regclass and confdeltype = 'c'), 'FK a couples ON DELETE CASCADE';
  assert (select count(*) from pg_constraint where conrelid = 'public.couple_finance_settings'::regclass and contype = 'c'
             and convalidated) = 4, '4 CHECK validados (mes dia 1, rango, pct, modo)';
  assert (select p.pronargs = 2 and p.prorettype = 'void'::regtype and p.prosecdef
                 and coalesce(p.proconfig @> array['search_path=""'], false)
                 and p.proargnames = array['p_contribution_pct', 'p_split_mode']
                 and p.prosrc like '%for update%' and p.prosrc like '%time_zone%'
            from pg_proc p where p.oid = 'public.set_finance_settings(numeric,text)'::regprocedure),
         'set_finance_settings: void, DEFINER, search_path vacio, sin couple_id, con bloqueo y zona de la pareja (1500)';
  assert not has_function_privilege('anon', 'public.set_finance_settings(numeric,text)', 'EXECUTE'), 'anon ejecuta la RPC';
  assert has_function_privilege('authenticated', 'public.set_finance_settings(numeric,text)', 'EXECUTE'), 'authenticated no ejecuta la RPC';
  assert (select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                 and p.prosrc like '%settings_changed%' and p.prosrc like '%exception when others%' and p.prosrc like '%warning%'
                 and not has_function_privilege('anon', p.oid, 'EXECUTE')
                 and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
            from pg_proc p where p.oid = 'private.rt_finance_settings_changed()'::regprocedure),
         'rt_finance_settings_changed: DEFINER, search_path vacio, tolera fallo, sin EXECUTE para clientes';
  assert (select pg_get_triggerdef(t.oid) ilike '%AFTER INSERT OR UPDATE ON public.couple_finance_settings%'
            from pg_trigger t where t.tgrelid = 'public.couple_finance_settings'::regclass
                                and t.tgname = 'trg_couple_finance_settings_realtime' and not t.tgisinternal and t.tgenabled <> 'D'),
         'trigger realtime AFTER INSERT OR UPDATE';
  assert (select format_type(a2.atttypid, a2.atttypmod) = 'boolean' and a2.attnotnull
                 and pg_get_expr(d.adbin, d.adrelid) = 'false'
            from pg_attribute a2 join pg_attrdef d on d.adrelid = a2.attrelid and d.adnum = a2.attnum
           where a2.attrelid = 'public.categories'::regclass and a2.attname = 'is_shared'),
         'categories.is_shared boolean NOT NULL DEFAULT false';
  assert has_column_privilege('authenticated', 'public.categories', 'is_shared', 'UPDATE'), 'authenticated actualiza is_shared';
  assert not has_column_privilege('anon', 'public.categories', 'is_shared', 'UPDATE'), 'anon actualiza is_shared';
  assert has_column_privilege('authenticated', 'public.categories', 'planned_amount', 'UPDATE'), 'grant previo planned_amount intacto';
  assert not has_column_privilege('authenticated', 'public.categories', 'couple_id', 'UPDATE')
         and not has_column_privilege('authenticated', 'public.categories', 'monthly_amount', 'UPDATE')
         and not has_column_privilege('authenticated', 'public.categories', 'id', 'UPDATE'), 'grants de categories no se ampliaron';
  assert (select coalesce(c2.reloptions @> array['security_invoker=true'], false) from pg_class c2
           where c2.oid = 'public.v_monthly_shared_paid'::regclass), 'vista security_invoker';
  assert has_table_privilege('authenticated', 'public.v_monthly_shared_paid', 'SELECT')
         and not has_table_privilege('authenticated', 'public.v_monthly_shared_paid', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         and not has_any_column_privilege('anon', 'public.v_monthly_shared_paid', 'SELECT,INSERT,UPDATE,REFERENCES'),
         'vista: solo SELECT para authenticated; anon nada';
  assert (select string_agg(a2.attname, ',' order by a2.attnum) from pg_attribute a2
           where a2.attrelid = 'public.v_monthly_shared_paid'::regclass and a2.attnum > 0 and not a2.attisdropped)
         = 'couple_id,month,paid_by,shared_total', 'columnas exactas de la vista';

  ---------------------------------------------------------------- 1) preparacion: P1 (A + B), P2 (C), E sin pareja
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  couple1 := public.create_couple('P1', 'Ana', 50000);
  t1 := 'couple:' || couple1::text;
  select i.code into v_code from public.create_invitation(24) i;
  select id into cat_luz from public.categories where couple_id = couple1 and name = 'Luz';
  select id into cat_apt from public.categories where couple_id = couple1 and name = 'Apartamento';
  select id into cat_tr from public.categories where couple_id = couple1 and name = 'Transporte';
  select id into grp_var from public.budget_groups where couple_id = couple1 and name = 'Variables';
  assert (select count(*) from public.categories where couple_id = couple1) = 14
         and (select count(*) from public.categories where couple_id = couple1 and is_shared) = 0,
         'ninguna categoria de la plantilla nace compartida';

  perform set_config('request.jwt.claims', jb, true);
  assert public.accept_invitation(v_code) = couple1, 'B se une a P1';
  -- perfil pendiente: no puede cambiar el fondo comun
  ok := false;
  begin perform public.set_finance_settings(50, '50_50');
  exception when others then ok := sqlerrm = 'profile_incomplete'; end;
  assert ok, 'profile_completed = false => profile_incomplete';
  update public.couple_members set display_name = 'Beto', monthly_income = 30000, profile_completed = true where user_id = b;

  perform set_config('request.jwt.claims', jc, true);
  couple2 := public.create_couple('P2', 'Carla', 20000);
  t2 := 'couple:' || couple2::text;
  select id into cat2 from public.categories where couple_id = couple2 and name = 'Luz';

  ---------------------------------------------------------------- 2) sin fila: 100 / off (valor por defecto)
  perform set_config('request.jwt.claims', ja, true);
  assert (select count(*) from public.couple_finance_settings) = 0, 'sin ajustes guardados (nada precargado)';
  select s.contribution_pct as pct, s.split_mode as mode into r
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from <= v_month
   order by s.effective_from desc limit 1;
  assert not found, 'sin fila => la app usa 100 / off';

  ---------------------------------------------------------------- 3) errores de identidad
  perform set_config('request.jwt.claims', jn, true);
  ok := false;
  begin perform public.set_finance_settings(50, '50_50');
  exception when others then ok := sqlerrm = 'not_authenticated'; end;
  assert ok, 'sin sub => not_authenticated';
  perform set_config('request.jwt.claims', je, true);
  ok := false;
  begin perform public.set_finance_settings(50, '50_50');
  exception when others then ok := sqlerrm = 'not_in_couple'; end;
  assert ok, 'sin pareja => not_in_couple';
  assert (select count(*) from public.couple_finance_settings) = 0, 'E no lee nada';
  reset role;
  set local role anon;
  ok := false;
  begin perform public.set_finance_settings(50, '50_50');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon sin EXECUTE';
  ok := false;
  begin perform count(*) from public.couple_finance_settings;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon sin SELECT en la tabla';
  ok := false;
  begin perform count(*) from public.v_monthly_shared_paid;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon sin SELECT en la vista';
  ok := false;
  begin update public.categories set is_shared = true where id = cat_luz;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon no actualiza is_shared';
  reset role;

  ---------------------------------------------------------------- 4) A crea la fila del mes actual
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  perform public.set_finance_settings(50, 'proporcional');
  select * into r from public.couple_finance_settings where couple_id = couple1;
  assert (select count(*) from public.couple_finance_settings where couple_id = couple1) = 1, 'una fila para P1';
  assert r.effective_from = v_month, 'effective_from = primer dia del mes actual en America/Santo_Domingo';
  assert r.contribution_pct = 50.00 and r.split_mode = 'proporcional' and r.created_by = a, 'valores y created_by de la fila';

  -- sin escritura directa (con filas existentes, para que un grant erroneo si tocara datos)
  ok := false;
  begin insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode)
        values (couple1, m1, 10, 'off');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'INSERT directo denegado';
  ok := false;
  begin update public.couple_finance_settings set contribution_pct = 1 where couple_id = couple1;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'UPDATE directo denegado';
  ok := false;
  begin delete from public.couple_finance_settings where couple_id = couple1;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'DELETE directo denegado';

  ---------------------------------------------------------------- 5) validaciones (la fila no cambia)
  foreach x in array array['NaN', '-0.01', '100.01', 'Infinity', '-Infinity', '1000'] loop
    ok := false;
    begin perform public.set_finance_settings(x::numeric, null);
    exception when others then ok := sqlerrm = 'invalid_contribution_pct'; end;
    assert ok, format('pct invalido rechazado: %s', x);
  end loop;
  foreach x in array array['xx', '', 'OFF', '50-50', ' off', 'proportional'] loop
    ok := false;
    begin perform public.set_finance_settings(null, x);
    exception when others then ok := sqlerrm = 'invalid_split_mode'; end;
    assert ok, format('modo invalido rechazado: [%s]', x);
  end loop;
  ok := false;
  begin perform public.set_finance_settings(null, null);
  exception when others then ok := sqlerrm = 'nothing_to_change'; end;
  assert ok, 'sin ningun campo => nothing_to_change';
  ok := false;
  begin perform public.set_finance_settings(150, 'xx');   -- nada se aplica a medias
  exception when others then ok := sqlerrm = 'invalid_contribution_pct'; end;
  assert ok, 'pct invalido con modo invalido: error de pct';
  select * into r from public.couple_finance_settings where couple_id = couple1;
  assert r.contribution_pct = 50.00 and r.split_mode = 'proporcional', 'los rechazos no cambiaron la fila';

  -- bordes validos y redondeo a 2 decimales
  perform public.set_finance_settings(0, null);
  assert (select contribution_pct from public.couple_finance_settings where couple_id = couple1) = 0.00, 'pct 0 valido';
  perform public.set_finance_settings(100, null);
  assert (select contribution_pct from public.couple_finance_settings where couple_id = couple1) = 100.00, 'pct 100 valido';
  perform public.set_finance_settings(12.345, 'off');
  assert (select contribution_pct from public.couple_finance_settings where couple_id = couple1) = 12.35, 'redondeo a 2 decimales';
  perform public.set_finance_settings(99.996, null);
  assert (select contribution_pct from public.couple_finance_settings where couple_id = couple1) = 100.00, '99.996 => 100.00';
  perform public.set_finance_settings(50, 'proporcional');

  ---------------------------------------------------------------- 6) si cambia solo uno, el otro conserva el valor vigente
  perform public.set_finance_settings(null, '50_50');
  select * into r from public.couple_finance_settings where couple_id = couple1;
  assert r.contribution_pct = 50.00 and r.split_mode = '50_50', 'solo modo: el pct se conserva';
  perform public.set_finance_settings(40, null);
  select * into r from public.couple_finance_settings where couple_id = couple1;
  assert r.contribution_pct = 40.00 and r.split_mode = '50_50', 'solo pct: el modo se conserva';
  assert (select count(*) from public.couple_finance_settings where couple_id = couple1) = 1, 'mismo mes = UPDATE de la misma fila';

  ---------------------------------------------------------------- 7) el otro miembro cambia; aislamiento entre parejas
  perform set_config('request.jwt.claims', jb, true);
  assert (select count(*) from public.couple_finance_settings) = 1, 'B lee la fila de su pareja';
  perform public.set_finance_settings(30, 'proporcional');
  select * into r from public.couple_finance_settings where couple_id = couple1;
  assert r.contribution_pct = 30.00 and r.split_mode = 'proporcional' and r.created_by = a
         and (select count(*) from public.couple_finance_settings where couple_id = couple1) = 1,
         'B cambia la fila del mes (created_by sigue siendo A, sin fila nueva)';

  perform set_config('request.jwt.claims', jc, true);
  assert (select count(*) from public.couple_finance_settings) = 0, 'C no ve ajustes de P1';
  assert (select count(*) from public.couple_finance_settings where couple_id = couple1) = 0, 'C no filtra por couple_id de P1';
  ok := false;
  begin update public.couple_finance_settings set contribution_pct = 1 where couple_id = couple1;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'C no actualiza ajustes de P1 (sin grant)';
  perform public.set_finance_settings(70, '50_50');   -- la RPC no recibe couple_id: solo puede escribir en SU pareja
  assert (select count(*) from public.couple_finance_settings) = 1
         and (select couple_id from public.couple_finance_settings) = couple2, 'C solo ve/escribe lo suyo';

  perform set_config('request.jwt.claims', ja, true);
  select * into r from public.couple_finance_settings;
  assert (select count(*) from public.couple_finance_settings) = 1 and r.couple_id = couple1
         and r.contribution_pct = 30.00 and r.split_mode = 'proporcional', 'la escritura de C no toco P1';
  reset role;
  assert (select count(*) from public.couple_finance_settings where couple_id in (couple1, couple2)) = 2, 'una fila por pareja en total';

  ---------------------------------------------------------------- 8) historial por mes: el pasado no cambia
  -- CHECK de la tabla (como duenio, sin RLS)
  ok := false;
  begin insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode)
        values (couple1, m1 + 1, 10, 'off');
  exception when check_violation then ok := true; end;
  assert ok, 'effective_from debe ser dia 1';
  ok := false;
  begin insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode)
        values (couple1, date '1999-01-01', 10, 'off');
  exception when check_violation then ok := true; end;
  assert ok, 'effective_from fuera de 2000-01..2100-12';
  foreach x in array array['100.01', '-1', 'NaN'] loop
    ok := false;
    begin insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode)
          values (couple1, m5, x::numeric, 'off');
    exception when check_violation then ok := true; end;
    assert ok, format('CHECK de pct: %s', x);
  end loop;
  ok := false;
  begin insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode)
        values (couple1, m5, 10, 'xx');
  exception when check_violation then ok := true; end;
  assert ok, 'CHECK de modo';
  ok := false;
  begin insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode)
        values (gen_random_uuid(), m5, 10, 'off');
  exception when foreign_key_violation then ok := true; end;
  assert ok, 'FK a couples';
  ok := false;
  begin insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode)
        values (couple1, v_month, 10, 'off');
  exception when unique_violation then ok := true; end;
  assert ok, 'PK (couple_id, effective_from)';

  -- historial de P1: m3 = 100/50_50, m1 = 25/proporcional, mes actual = 30/proporcional (RPC)
  insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode) values
    (couple1, m3, 100, '50_50'), (couple1, m1, 25, 'proporcional');

  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  select s.contribution_pct as pct, s.split_mode as mode into r
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from <= m5
   order by s.effective_from desc limit 1;
  assert not found, 'mes anterior a la primera fila => 100 / off';
  select s.contribution_pct as pct, s.split_mode as mode into r
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from <= m3
   order by s.effective_from desc limit 1;
  assert found and r.pct = 100 and r.mode = '50_50', 'mes m3 = su propia fila';
  select s.contribution_pct as pct, s.split_mode as mode into r
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from <= (m3 + interval '1 month')::date
   order by s.effective_from desc limit 1;
  assert found and r.pct = 100 and r.mode = '50_50', 'mes m2 hereda la fila de m3';
  select s.contribution_pct as pct, s.split_mode as mode into r
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from <= m1
   order by s.effective_from desc limit 1;
  assert found and r.pct = 25 and r.mode = 'proporcional', 'mes m1 = su propia fila (25 / proporcional)';
  select s.contribution_pct as pct, s.split_mode as mode into r
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from <= v_month
   order by s.effective_from desc limit 1;
  assert found and r.pct = 30 and r.mode = 'proporcional', 'mes actual = 30 / proporcional';
  select s.contribution_pct as pct, s.split_mode as mode into r
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from <= (v_month + interval '1 month')::date
   order by s.effective_from desc limit 1;
  assert found and r.pct = 30, 'mes futuro hereda el actual';

  -- llamar la RPC no reescribe el pasado
  select string_agg(concat_ws('|', s.effective_from, s.contribution_pct, s.split_mode, s.created_by, s.created_at, s.updated_at),
                    ';' order by s.effective_from) into snap1
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from < v_month;
  assert snap1 is not null, 'hay meses pasados que comparar';
  perform public.set_finance_settings(65, null);
  perform public.set_finance_settings(null, 'off');
  perform public.set_finance_settings(30, 'proporcional');
  select string_agg(concat_ws('|', s.effective_from, s.contribution_pct, s.split_mode, s.created_by, s.created_at, s.updated_at),
                    ';' order by s.effective_from) into snap2
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from < v_month;
  assert snap2 = snap1, 'los meses pasados no cambian al llamar la RPC';

  -- mes nuevo = fila nueva: se simula quitando la fila del mes actual (como duenio); hereda el modo del ultimo mes anterior
  reset role;
  delete from public.couple_finance_settings where couple_id = couple1 and effective_from = v_month;
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  perform public.set_finance_settings(60, null);
  select * into r from public.couple_finance_settings where couple_id = couple1 and effective_from = v_month;
  assert found and r.contribution_pct = 60.00 and r.split_mode = 'proporcional' and r.created_by = a,
         'fila nueva del mes: pct enviado y modo heredado del ultimo mes anterior';
  assert (select count(*) from public.couple_finance_settings where couple_id = couple1) = 3, 'm3, m1 y el mes actual';
  select string_agg(concat_ws('|', s.effective_from, s.contribution_pct, s.split_mode, s.created_by, s.created_at, s.updated_at),
                    ';' order by s.effective_from) into snap2
    from public.couple_finance_settings s where s.couple_id = couple1 and s.effective_from < v_month;
  assert snap2 = snap1, 'el pasado sigue intacto tras crear la fila del mes';

  ---------------------------------------------------------------- 9) categories.is_shared
  select concat_ws('|', group_id, name, planned_amount, frequency, monthly_amount, is_active, sort_order, couple_id, created_at)
    into snap1 from public.categories where id = cat_luz;
  update public.categories set is_shared = true where id in (cat_luz, cat_apt);
  get diagnostics n = row_count; assert n = 2, 'A marca 2 categorias como compartidas';
  select concat_ws('|', group_id, name, planned_amount, frequency, monthly_amount, is_active, sort_order, couple_id, created_at)
    into snap2 from public.categories where id = cat_luz;
  assert snap1 = snap2, 'is_shared no toca las otras columnas';
  assert (select count(*) from public.categories where couple_id = couple1 and is_shared) = 2
         and not (select is_shared from public.categories where id = cat_tr), 'solo las marcadas son compartidas';

  update public.categories set planned_amount = 500 where id = cat_luz;
  get diagnostics n = row_count; assert n = 1, 'el UPDATE previo de planned_amount sigue funcionando';
  ok := false;
  begin update public.categories set couple_id = couple2 where id = cat_luz;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'couple_id sigue inmutable';
  ok := false;
  begin update public.categories set is_shared = null where id = cat_luz;
  exception when not_null_violation then ok := true; end;
  assert ok, 'is_shared NOT NULL';
  insert into public.categories (couple_id, group_id, name) values (couple1, grp_var, 'Mascotas');
  assert not (select is_shared from public.categories where couple_id = couple1 and name = 'Mascotas'),
         'categoria nueva: is_shared = false por defecto';

  -- otra pareja: no puede tocar las categorias de P1 (RLS filtra, 0 filas) y las suyas no cambian
  perform set_config('request.jwt.claims', jc, true);
  update public.categories set is_shared = true where id = cat_tr;
  get diagnostics n = row_count; assert n = 0, 'C no marca categorias de P1';
  update public.categories set is_shared = true where id = cat2;
  get diagnostics n = row_count; assert n = 1, 'C marca su propia categoria';
  perform set_config('request.jwt.claims', ja, true);
  update public.categories set is_shared = true where id = cat2;
  get diagnostics n = row_count; assert n = 0, 'A no marca categorias de P2';

  ---------------------------------------------------------------- 10) v_monthly_shared_paid
  -- Luz y Apartamento compartidas; Transporte no. Fechas explicitas (dia 11).
  insert into public.expenses (couple_id, category_id, paid_by, amount, spent_on) values
    (couple1, cat_luz, a, 1000.50, v_month + 10),
    (couple1, cat_apt, a, 2000,    v_month + 10),
    (couple1, cat_luz, b, 300,     v_month + 10),
    (couple1, cat_tr,  a, 777,     v_month + 10),
    (couple1, cat_luz, a, 40,      m1 + 10);
  assert (select count(*) from public.v_monthly_shared_paid) = 3, 'A: 3 filas (mes actual: A y B; mes anterior: A)';
  assert (select shared_total from public.v_monthly_shared_paid where couple_id = couple1 and month = v_month and paid_by = a) = 3000.50,
         'A pago 1000.50 + 2000 compartidos (Transporte no cuenta)';
  assert (select shared_total from public.v_monthly_shared_paid where couple_id = couple1 and month = v_month and paid_by = b) = 300.00,
         'B pago 300 compartidos';
  assert (select shared_total from public.v_monthly_shared_paid where couple_id = couple1 and month = m1 and paid_by = a) = 40.00,
         'mes anterior por separado';

  perform set_config('request.jwt.claims', jb, true);
  assert (select count(*) from public.v_monthly_shared_paid) = 3, 'B ve lo mismo (misma pareja)';

  perform set_config('request.jwt.claims', jc, true);
  assert (select count(*) from public.v_monthly_shared_paid) = 0, 'C no ve compartidos de P1';
  insert into public.expenses (couple_id, category_id, paid_by, amount, spent_on) values (couple2, cat2, c, 55, v_month + 10);
  assert (select count(*) from public.v_monthly_shared_paid) = 1
         and (select couple_id from public.v_monthly_shared_paid) = couple2
         and (select shared_total from public.v_monthly_shared_paid) = 55.00, 'C solo ve lo suyo';
  perform set_config('request.jwt.claims', je, true);
  assert (select count(*) from public.v_monthly_shared_paid) = 0, 'E (sin pareja) no ve nada';

  perform set_config('request.jwt.claims', ja, true);
  assert (select count(*) from public.v_monthly_shared_paid where couple_id = couple2) = 0
         and (select count(*) from public.v_monthly_shared_paid) = 3, 'A no ve lo de P2';

  -- is_shared es valor vigente: desmarcar Luz quita sus gastos de TODOS los meses (limite documentado)
  update public.categories set is_shared = false where id = cat_luz;
  assert (select count(*) from public.v_monthly_shared_paid) = 1
         and (select shared_total from public.v_monthly_shared_paid) = 2000.00, 'desmarcar una categoria cambia tambien meses pasados';
  update public.categories set is_shared = true where id = cat_luz;
  assert (select count(*) from public.v_monthly_shared_paid) = 3, 'volver a marcar la restaura';

  -- sin overflow: dos gastos maximos del mismo pagador suman > numeric(12,2); la vista no falla y acota
  insert into public.expenses (couple_id, category_id, paid_by, amount, spent_on) values
    (couple1, cat_luz, a, 9999999999.99, m5 + 10), (couple1, cat_luz, a, 9999999999.99, m5 + 10);
  assert (select shared_total from public.v_monthly_shared_paid where couple_id = couple1 and month = m5 and paid_by = a)
         = 9999999999.99, 'suma acotada a 9,999,999,999.99 sin overflow';
  assert (select count(*) from public.v_monthly_shared_paid) = 4, 'la vista completa sigue consultable';
  delete from public.expenses where couple_id = couple1 and spent_on = m5 + 10;
  assert (select count(*) from public.v_monthly_shared_paid) = 3, 'gastos de prueba borrados';
  reset role;

  ---------------------------------------------------------------- 11) tiempo real: settings_changed
  assert (select count(*) from realtime.messages where topic = t1 and event = 'settings_changed') >= 1,
         'no hay mensajes: realtime.send no disponible o fallo (ver WARNING rt_finance_settings_changed)';
  -- la primera fila del mes (seccion 4): INSERT 50 / proporcional hecha por A
  assert (select count(*) from realtime.messages where topic = t1 and event = 'settings_changed'
             and payload->>'op' = 'INSERT' and (payload->>'contribution_pct')::numeric = 50
             and payload->>'split_mode' = 'proporcional' and payload->>'effective_from' = to_char(v_month, 'YYYY-MM-DD')
             and (payload->>'actor_id')::uuid = a) = 1, 'evento INSERT de la primera fila del mes';

  select count(*) into n0 from realtime.messages where topic = t1 and event = 'settings_changed';
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  -- llamadas invalidas no emiten nada
  foreach x in array array['NaN', '101'] loop
    begin perform public.set_finance_settings(x::numeric, 'off'); exception when others then null; end;
  end loop;
  begin perform public.set_finance_settings(null, 'xx'); exception when others then null; end;
  begin perform public.set_finance_settings(null, null); exception when others then null; end;
  reset role;
  assert (select count(*) from realtime.messages where topic = t1 and event = 'settings_changed') = n0, 'las llamadas invalidas no emiten';

  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  perform public.set_finance_settings(12.5, '50_50');
  reset role;
  assert (select count(*) from realtime.messages where topic = t1 and event = 'settings_changed') = n0 + 1, 'un cambio => un evento';
  select m.payload into j from realtime.messages m
   where m.topic = t1 and m.event = 'settings_changed'
     and (m.payload->>'contribution_pct')::numeric = 12.5 and m.payload->>'split_mode' = '50_50';
  assert j is not null, 'evento con los valores nuevos';
  assert pg_temp.jkeys(j) = 'actor_id,actor_name,contribution_pct,couple_id,effective_from,op,split_mode', 'claves exactas del payload';
  assert j->>'op' = 'UPDATE' and (j->>'couple_id')::uuid = couple1 and j->>'effective_from' = to_char(v_month, 'YYYY-MM-DD')
         and (j->>'contribution_pct')::numeric = 12.5 and j->>'split_mode' = '50_50'
         and (j->>'actor_id')::uuid = a and j->>'actor_name' = 'Ana', 'valores del evento (op UPDATE, actor A / Ana)';
  assert jsonb_typeof(j->'contribution_pct') = 'number', 'contribution_pct viaja como numero';

  -- el mismo cambio otra vez no emite (sin diferencias)
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  perform public.set_finance_settings(12.5, '50_50');
  reset role;
  assert (select count(*) from realtime.messages where topic = t1 and event = 'settings_changed') = n0 + 1, 'sin cambio real no hay evento';

  -- el otro miembro cambia: el actor es B
  set local role authenticated;
  perform set_config('request.jwt.claims', jb, true);
  perform public.set_finance_settings(null, 'off');
  reset role;
  select m.payload into j from realtime.messages m
   where m.topic = t1 and m.event = 'settings_changed'
     and (m.payload->>'contribution_pct')::numeric = 12.5 and m.payload->>'split_mode' = 'off';
  assert j is not null and (j->>'actor_id')::uuid = b and j->>'actor_name' = 'Beto' and j->>'op' = 'UPDATE', 'evento de B con su nombre';

  -- P2: solo su evento (INSERT de C), sin mezclar parejas
  assert (select count(*) from realtime.messages where topic = t2 and event = 'settings_changed') = 1, 'un evento en P2';
  assert (select payload->>'op' = 'INSERT' and (payload->>'couple_id')::uuid = couple2 and (payload->>'contribution_pct')::numeric = 70
                 and payload->>'split_mode' = '50_50' and payload->>'actor_name' = 'Carla'
            from realtime.messages where topic = t2 and event = 'settings_changed'), 'valores del evento de P2';
  assert not exists (select 1 from realtime.messages m where m.event = 'settings_changed' and m.topic in (t1, t2)
                      and m.topic <> 'couple:' || (m.payload->>'couple_id')), 'topic distinto del couple_id del payload';
  assert not exists (select 1 from realtime.messages m where m.event = 'settings_changed' and m.topic in (t1, t2)
                      and (m.extension <> 'broadcast' or m.private is not true)), 'mensajes no privados o no broadcast';
  assert not exists (select 1 from realtime.messages m where m.event = 'settings_changed' and m.topic in (t1, t2)
                      and m.payload::text ~* 'created_by|created_at|updated_at|monthly_income|note'), 'payload con datos extra';

  ---------------------------------------------------------------- 12) ex-miembro: sin acceso
  set local role authenticated;
  perform set_config('request.jwt.claims', jb, true);
  perform public.leave_couple();
  ok := false;
  begin perform public.set_finance_settings(10, 'off');
  exception when others then ok := sqlerrm = 'not_in_couple'; end;
  assert ok, 'el que salio no puede llamar la RPC (not_in_couple)';
  assert (select count(*) from public.couple_finance_settings) = 0, 'el que salio no lee los ajustes de la pareja anterior';
  assert (select count(*) from public.v_monthly_shared_paid) = 0, 'el que salio no ve la vista de compartidos';
  update public.categories set is_shared = false where id = cat_luz;
  get diagnostics n = row_count; assert n = 0, 'el que salio no cambia is_shared';

  perform set_config('request.jwt.claims', ja, true);
  assert (select count(*) from public.couple_finance_settings) = 3, 'A conserva todo el historial';
  -- efecto documentado: los gastos compartidos pagados por quien salio siguen en la vista (historial)
  assert (select shared_total from public.v_monthly_shared_paid where couple_id = couple1 and month = v_month and paid_by = b) = 300.00,
         'los compartidos pagados por B (ya salio) siguen contando';
  perform public.set_finance_settings(20, null);   -- quien se queda sigue pudiendo cambiar
  assert (select contribution_pct from public.couple_finance_settings where couple_id = couple1 and effective_from = v_month) = 20.00,
         'A (activo) sigue cambiando el ajuste';
  reset role;

  raise notice 'OK 09_finance_settings';
end $$;

rollback;
