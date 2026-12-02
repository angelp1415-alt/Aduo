-- Prueba de la migracion 1000 (auditoria-03 L-1): guard del nombre con normalizacion Unicode y tambien al renombrar
-- un perfil ya completo.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/06_member_name_guard.test.sql
-- Requiere 0100..0700 + 0900 + 1000 aplicadas y esquema auth de Supabase. Transaccion con ROLLBACK final.
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

do $$
declare
  a uuid := '00000000-0000-4000-8000-000000100a01';  -- creador
  b uuid := '00000000-0000-4000-8000-000000100b01';  -- entra por codigo
  couple1 uuid; v_code text; n int; ok boolean; bad text;
begin
  insert into auth.users (id, email) values (a, 'ng-a@example.test'), (b, 'ng-b@example.test');

  -- catalogo: el trigger ahora cubre display_name y el guard sigue sin EXECUTE para clientes
  assert (select pg_get_triggerdef(t.oid) like '%UPDATE OF profile_completed, display_name%'
            from pg_trigger t
           where t.tgrelid = 'public.couple_members'::regclass and t.tgname = 'trg_couple_members_profile_guard'),
         'el trigger debe dispararse por profile_completed y display_name';
  assert not has_function_privilege('authenticated', 'private.guard_member_profile()', 'EXECUTE'), 'guard con EXECUTE';

  set local role authenticated;
  -- El creador se llama 'Pareja' a proposito (create_couple no lo bloquea; simula una fila antigua completa).
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  couple1 := public.create_couple('P', 'Pareja', 1000);
  select i.code into v_code from public.create_invitation(24) i;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = couple1, 'B entra';

  ---------------------------------------------------------------- 1) completar con variantes invisibles de 'Pareja'
  foreach bad in array array[
      'Pareja' || chr(160),            -- NBSP
      chr(9) || 'Pareja',              -- tab
      'Pareja' || chr(12288),          -- espacio ideografico
      'Pareja' || chr(8201),           -- espacio fino U+2009
      'Pareja' || chr(8203),           -- ancho cero U+200B
      'Pa' || chr(8203) || 'reja',     -- ancho cero en medio
      chr(65279) || 'pareja',          -- U+FEFF
      chr(65328) || chr(65345) || chr(65362) || chr(65349) || chr(65354) || chr(65345),  -- ancho completo
      chr(160) || chr(8203)            -- solo invisibles => vacio
    ] loop
    ok := false;
    begin
      update public.couple_members set display_name = bad, profile_completed = true where user_id = b;
    exception when others then ok := sqlerrm = 'invalid_name';
    end;
    assert ok, format('completar con %s debe fallar (invalid_name)', to_json(bad));
  end loop;
  reset role;
  assert (select profile_completed from public.couple_members where user_id = b) is false, 'B sigue pendiente';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);

  -- pendiente: puede seguir llamandose 'Pareja' y editar su ingreso
  update public.couple_members set display_name = 'pareja', monthly_income = 5 where user_id = b;
  get diagnostics n = row_count; assert n = 1, 'pendiente puede tener el nombre provisional';

  -- nombres reales con la palabra o espacios internos: permitidos
  update public.couple_members set display_name = 'Pa reja', profile_completed = true where user_id = b;
  get diagnostics n = row_count; assert n = 1, 'B completa con un nombre real';

  ---------------------------------------------------------------- 2) perfil completo: no puede renombrarse a 'Pareja'
  foreach bad in array array['Pareja', ' PAREJA ', 'Pareja' || chr(160), 'Pareja' || chr(8203)] loop
    ok := false;
    begin
      update public.couple_members set display_name = bad where user_id = b;
    exception when others then ok := sqlerrm = 'invalid_name';
    end;
    assert ok, format('renombrar perfil completo a %s debe fallar', to_json(bad));
  end loop;
  update public.couple_members set display_name = 'Beto', monthly_income = 20 where user_id = b;
  get diagnostics n = row_count; assert n = 1, 'renombrar a un nombre real: ok';

  ---------------------------------------------------------------- 3) fila completa antigua llamada 'Pareja': no se bloquea
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.couple_members set monthly_income = 3000 where user_id = a;
  get diagnostics n = row_count; assert n = 1, 'fila antigua Pareja: editar ingreso sin tocar el nombre';
  update public.couple_members set display_name = 'Pareja', monthly_income = 3100 where user_id = a;
  get diagnostics n = row_count; assert n = 1, 'mismo nombre (sin cambio) no dispara el guard';
  update public.couple_members set display_name = 'Ana' where user_id = a;
  get diagnostics n = row_count; assert n = 1, 'fila antigua puede corregir su nombre';

  ---------------------------------------------------------------- 4) se conserva lo de 0900
  ok := false;
  begin update public.couple_members set profile_completed = false where user_id = a;
  exception when others then ok := sqlerrm = 'invalid_profile_transition'; end;
  assert ok, 'true -> false sigue prohibido';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  update public.couple_members set display_name = 'hack' where user_id = a;
  get diagnostics n = row_count; assert n = 0, 'B no renombra a A';
  reset role;

  raise notice '06_member_name_guard: OK';
end $$;

rollback;
