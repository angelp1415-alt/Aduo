-- Prueba de la migracion 1400 (auditoria-06): sello de quien cambio is_shared / el fondo comun y evento category_shared_changed.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/10_shared_split_audit.test.sql
-- Requiere 0100..1100 + 1300 + 1400 aplicadas (la 1200 es opcional) y esquema auth/realtime de Supabase. Transaccion con ROLLBACK.
-- Solo local/staging (inserta en auth.users y lee realtime.messages como postgres).
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

create function pg_temp.jkeys(j jsonb) returns text
  language sql immutable
as $$ select string_agg(k, ',' order by k) from jsonb_object_keys(j) k where k <> 'id' $$;  -- realtime.send agrega `id`

do $$
declare
  a uuid := '00000000-0000-4000-8000-000014000a01';  -- pareja 1
  b uuid := '00000000-0000-4000-8000-000014000a02';  -- pareja 1
  c uuid := '00000000-0000-4000-8000-000014000c01';  -- pareja 2
  z uuid := '00000000-0000-4000-8000-000014000f01';  -- usuario sin nada (para probar ON DELETE SET NULL)
  ja text := json_build_object('sub', a, 'role', 'authenticated')::text;
  jb text := json_build_object('sub', b, 'role', 'authenticated')::text;
  jc text := json_build_object('sub', c, 'role', 'authenticated')::text;
  couple1 uuid; couple2 uuid; t1 text; t2 text; v_code text;
  cat_luz uuid; cat_apt uuid; cat2 uuid; grp_fijos uuid; grp_var uuid;
  n int; n0 int; ok boolean; r record; j jsonb; ts timestamptz;
begin
  insert into auth.users (id, email) values
    (a, 'sa-a@example.test'), (b, 'sa-b@example.test'), (c, 'sa-c@example.test'), (z, 'sa-z@example.test');

  ---------------------------------------------------------------- 0) catalogo
  assert (select count(*) from pg_attribute where attrelid = 'public.categories'::regclass and not attisdropped
            and attname in ('shared_changed_by', 'shared_changed_at')) = 2, 'columnas de sello en categories';
  assert not has_column_privilege('authenticated', 'public.categories', 'shared_changed_by', 'UPDATE')
         and not has_column_privilege('authenticated', 'public.categories', 'shared_changed_at', 'UPDATE'),
         'clientes sin UPDATE del sello';
  assert not has_column_privilege('authenticated', 'public.couple_finance_settings', 'updated_by', 'UPDATE')
         and not has_column_privilege('authenticated', 'public.couple_finance_settings', 'updated_by', 'INSERT'),
         'clientes sin escritura de updated_by';
  assert (select bool_and(not p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                          and not has_function_privilege('anon', p.oid, 'EXECUTE')
                          and not has_function_privilege('authenticated', p.oid, 'EXECUTE'))
            from pg_proc p where p.oid in ('private.stamp_category_shared()'::regprocedure,
                                           'private.stamp_finance_settings()'::regprocedure)),
         'sellos: INVOKER, search_path vacio, sin EXECUTE para clientes';
  assert (select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                 and p.prosrc like '%category_shared_changed%' and p.prosrc like '%exception when others%'
                 and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
            from pg_proc p where p.oid = 'private.rt_categories_shared_changed()'::regprocedure),
         'evento: DEFINER, search_path vacio, tolera fallo, sin EXECUTE';
  assert (select count(*) from pg_trigger where not tgisinternal and tgenabled <> 'D' and tgname in
            ('trg_categories_stamp_shared', 'trg_couple_finance_settings_stamp', 'trg_categories_shared_realtime')) = 3,
         'tres triggers';

  ---------------------------------------------------------------- 1) preparacion
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  couple1 := public.create_couple('P1', 'Ana', 50000);
  t1 := 'couple:' || couple1::text;
  select i.code into v_code from public.create_invitation(24) i;
  select id into cat_luz from public.categories where couple_id = couple1 and name = 'Luz';
  select id into cat_apt from public.categories where couple_id = couple1 and name = 'Apartamento';
  select group_id into grp_fijos from public.categories where id = cat_luz;
  select id into grp_var from public.budget_groups where couple_id = couple1 and name = 'Variables';
  assert (select count(*) from public.categories where couple_id = couple1 and shared_changed_by is not null) = 0,
         'la plantilla nace sin sello';
  perform set_config('request.jwt.claims', jb, true);
  perform public.accept_invitation(v_code);
  update public.couple_members set display_name = 'Beto', monthly_income = 30000, profile_completed = true where user_id = b;
  perform set_config('request.jwt.claims', jc, true);
  couple2 := public.create_couple('P2', 'Carla', 20000);
  t2 := 'couple:' || couple2::text;
  select id into cat2 from public.categories where couple_id = couple2 and name = 'Luz';
  reset role;
  select count(*) into n0 from realtime.messages where topic in (t1, t2) and event = 'category_shared_changed';
  assert n0 = 0, 'sin eventos previos';

  ---------------------------------------------------------------- 2) sello en categories
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  update public.categories set is_shared = true where id = cat_luz;
  select * into r from public.categories where id = cat_luz;
  assert r.shared_changed_by = a and r.shared_changed_at is not null, 'A marca Luz: sello de A';
  ts := r.shared_changed_at;

  update public.categories set planned_amount = 900, name = 'Luz' where id = cat_luz;
  select * into r from public.categories where id = cat_luz;
  assert r.shared_changed_by = a and r.shared_changed_at = ts, 'editar otras columnas no toca el sello';

  update public.categories set is_shared = true where id = cat_luz;   -- mismo valor
  assert (select shared_changed_at from public.categories where id = cat_luz) = ts, 'mismo valor: el sello no cambia';

  ok := false;
  begin update public.categories set shared_changed_by = b where id = cat_luz;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'cliente no escribe shared_changed_by';
  ok := false;
  begin update public.categories set shared_changed_at = now() where id = cat_luz;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'cliente no escribe shared_changed_at';

  -- INSERT con sello falsificado: el trigger lo pisa
  insert into public.categories (couple_id, group_id, name, is_shared, shared_changed_by, shared_changed_at)
  values (couple1, grp_var, 'Mascotas', true, b, '2000-01-01');
  select * into r from public.categories where couple_id = couple1 and name = 'Mascotas';
  assert r.shared_changed_by = a and r.shared_changed_at > '2000-01-02', 'INSERT compartida: sello real (A, ahora)';
  insert into public.categories (couple_id, group_id, name, is_shared, shared_changed_by, shared_changed_at)
  values (couple1, grp_var, 'Regalos', false, b, '2000-01-01');
  select * into r from public.categories where couple_id = couple1 and name = 'Regalos';
  assert r.shared_changed_by is null and r.shared_changed_at is null, 'INSERT no compartida: sin sello';

  perform set_config('request.jwt.claims', jb, true);
  update public.categories set is_shared = false where id = cat_luz;
  assert (select shared_changed_by from public.categories where id = cat_luz) = b, 'B desmarca: el sello pasa a B';
  update public.categories set is_shared = true where id = cat_luz;

  -- otra pareja: RLS => 0 filas, sello intacto
  perform set_config('request.jwt.claims', jc, true);
  update public.categories set is_shared = false where id = cat_luz;
  get diagnostics n = row_count; assert n = 0, 'C no toca categorias de P1';
  assert (select count(*) from public.categories where id = cat_luz) = 0, 'C no lee el sello de P1';
  reset role;
  assert (select shared_changed_by from public.categories where id = cat_luz) = b, 'sello de P1 intacto tras intento de C';

  ---------------------------------------------------------------- 3) evento category_shared_changed
  select count(*) into n0 from realtime.messages where topic = t1 and event = 'category_shared_changed';
  assert n0 = 3, 'seccion 2: A marca, B desmarca, B marca = 3 eventos (INSERT, mismo valor y otras columnas no emiten)';
  assert not exists (select 1 from realtime.messages where topic = t2 and event = 'category_shared_changed'),
         'el intento de C no emite nada en ninguna pareja';

  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  update public.categories set planned_amount = 100 where couple_id = couple1;       -- sin cambio de is_shared
  update public.categories set is_shared = true where id = cat_luz;                  -- ya compartida
  reset role;
  assert (select count(*) from realtime.messages where topic = t1 and event = 'category_shared_changed') = n0,
         'UPDATE sin cambio de is_shared no emite';

  -- una categoria: payload exacto
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  update public.categories set is_shared = true where id = cat_apt;
  reset role;
  assert (select count(*) from realtime.messages where topic = t1 and event = 'category_shared_changed') = n0 + 1, 'un evento';
  select m.payload into j from realtime.messages m
   where m.topic = t1 and m.event = 'category_shared_changed' and m.payload->>'category' = 'Apartamento';
  assert j is not null, 'evento con el nombre de la categoria';
  assert pg_temp.jkeys(j) = 'actor_id,actor_name,category,couple_id,op,shared_count,unshared_count', 'claves exactas';
  assert j->>'op' = 'UPDATE' and (j->>'couple_id')::uuid = couple1 and (j->>'shared_count')::int = 1
         and (j->>'unshared_count')::int = 0 and (j->>'actor_id')::uuid = a and j->>'actor_name' = 'Ana', 'valores del evento';
  assert jsonb_typeof(j->'shared_count') = 'number', 'conteo como numero';

  -- varias en UNA sentencia: UN solo evento con conteos y sin nombre
  set local role authenticated;
  perform set_config('request.jwt.claims', jb, true);
  update public.categories set is_shared = false where id in (cat_luz, cat_apt);
  get diagnostics n = row_count;
  reset role;
  assert n = 2, 'B desmarca Luz y Apartamento en una sentencia';
  assert (select count(*) from realtime.messages where topic = t1 and event = 'category_shared_changed') = n0 + 2,
         'una sentencia con varias filas = UN evento';
  assert exists (select 1 from realtime.messages m where m.topic = t1 and m.event = 'category_shared_changed'
                   and (m.payload->>'unshared_count')::int = n and (m.payload->>'shared_count')::int = 0
                   and m.payload->'category' = 'null'::jsonb and (m.payload->>'actor_id')::uuid = b),
         'evento agregado de B (conteo, sin nombre)';
  assert not exists (select 1 from realtime.messages m where m.event = 'category_shared_changed' and m.topic in (t1, t2)
                      and (m.topic <> 'couple:' || (m.payload->>'couple_id') or m.extension <> 'broadcast' or m.private is not true
                           or (m.payload - 'id')::text ~* 'planned|amount|income|note|group_id|"id"')),
         'topic = couple_id, privado, broadcast y sin datos extra';

  -- P2 propia: evento solo en su topic
  set local role authenticated;
  perform set_config('request.jwt.claims', jc, true);
  update public.categories set is_shared = true where id = cat2;
  reset role;
  assert (select count(*) from realtime.messages where topic = t2 and event = 'category_shared_changed') = 1, 'un evento en P2';

  ---------------------------------------------------------------- 4) couple_finance_settings.updated_by
  set local role authenticated;
  perform set_config('request.jwt.claims', ja, true);
  perform public.set_finance_settings(50, 'proporcional');
  select * into r from public.couple_finance_settings where couple_id = couple1;
  assert r.created_by = a and r.updated_by = a, 'fila nueva: updated_by = A';
  perform set_config('request.jwt.claims', jb, true);
  perform public.set_finance_settings(40, null);
  select * into r from public.couple_finance_settings where couple_id = couple1;
  assert r.created_by = a and r.updated_by = b, 'B cambia el pct: updated_by = B (created_by sigue A)';
  perform set_config('request.jwt.claims', ja, true);
  perform public.set_finance_settings(40, 'proporcional');   -- mismos valores
  assert (select updated_by from public.couple_finance_settings where couple_id = couple1) = b,
         'cambio sin diferencias: updated_by no cambia';
  ok := false;
  begin update public.couple_finance_settings set updated_by = a where couple_id = couple1;
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'cliente no escribe updated_by';
  reset role;

  ---------------------------------------------------------------- 5) ON DELETE SET NULL no se bloquea por los sellos
  update public.categories set shared_changed_by = z where id = cat_luz;                       -- como duenio
  update public.couple_finance_settings set updated_by = z where couple_id = couple1;
  delete from auth.users where id = z;
  assert (select shared_changed_by is null from public.categories where id = cat_luz), 'SET NULL en categories';
  assert (select updated_by is null from public.couple_finance_settings where couple_id = couple1), 'SET NULL en ajustes';

  raise notice 'OK 10_shared_split_audit';
end $$;

rollback;
