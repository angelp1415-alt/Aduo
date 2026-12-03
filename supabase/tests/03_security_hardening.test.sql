-- Prueba de la migracion 0600: limite de intentos de accept_invitation y privilegios de vistas.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/03_security_hardening.test.sql
-- Requiere migraciones aplicadas (0100..0600) y esquema auth de Supabase. ROLLBACK final.
-- NOTA: escrita sin BD disponible; NO se ha ejecutado todavia.
begin;

do $$
declare
  a uuid := '00000000-0000-4000-8000-0000000000f1';  -- crea pareja
  x uuid := '00000000-0000-4000-8000-0000000000f2';  -- atacante sin pareja
  couple1 uuid; v_code text; ok boolean; i int; t text; p text;
begin
  insert into auth.users (id, email) values (a, 'f1@example.test'), (x, 'f2@example.test');

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  couple1 := public.create_couple('P', 'A', 0);
  select c.code into v_code from public.create_invitation(24) c;

  ---------------------------------------------------------------- 1) fuerza bruta
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  for i in 1..5 loop
    assert public.accept_invitation('ZZZZZZZZZ' || i) is null, format('intento %s debe devolver NULL', i);
  end loop;

  -- 6to intento (aunque sea el codigo CORRECTO): bloqueado
  ok := false;
  begin perform public.accept_invitation(v_code); exception when others then ok := sqlerrm = 'too_many_attempts'; end;
  assert ok, 'tras 5 fallos debe lanzar too_many_attempts';
  -- Bajo RLS el atacante ve 0 filas de esa pareja (confirma el aislamiento, no que "no entro"): comprobar como duenio.
  assert (select count(*) from public.couple_members where couple_id = couple1) = 0, 'RLS: el atacante no debe ver la pareja ajena';
  reset role;
  assert (select count(*) from public.couple_members where couple_id = couple1) = 1, 'el atacante no entro';
  assert not exists (select 1 from public.couple_members where user_id = x), 'el atacante no tiene fila de miembro';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);

  -- La tabla de intentos no es accesible para authenticated
  ok := false;
  begin perform count(*) from private.invitation_attempts; exception when insufficient_privilege then ok := true; end;
  assert ok, 'authenticated no debe leer private.invitation_attempts';

  -- Pasada la ventana, puede volver a intentar (simulado envejeciendo los intentos)
  reset role;
  update private.invitation_attempts set attempted_at = now() - interval '16 minutes' where user_id = x;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  assert public.accept_invitation(v_code) = couple1, 'tras la ventana el codigo valido funciona';
  reset role;
  assert (select count(*) from private.invitation_attempts where user_id = x) = 0, 'exito limpia los fallos';

  ---------------------------------------------------------------- 2) vistas: solo SELECT para authenticated
  foreach t in array array['v_monthly_totals', 'v_monthly_group_totals'] loop
    assert has_table_privilege('authenticated', 'public.' || t, 'SELECT'), format('%s: falta SELECT', t);
    foreach p in array array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
      assert not has_table_privilege('authenticated', 'public.' || t, p), format('%s: sobra %s', t, p);
      assert not has_table_privilege('anon', 'public.' || t, p), format('%s: anon con %s', t, p);
    end loop;
    assert not has_table_privilege('anon', 'public.' || t, 'SELECT'), format('%s: anon con SELECT', t);
  end loop;

  ---------------------------------------------------------------- 3) code_hash nunca legible
  assert not has_column_privilege('authenticated', 'public.invitations', 'code_hash', 'SELECT'), 'code_hash legible';
  assert not has_column_privilege('anon', 'public.invitations', 'code_hash', 'SELECT'), 'code_hash legible (anon)';

  ---------------------------------------------------------------- 4) RPC: sin EXECUTE para anon
  assert not has_function_privilege('anon', 'public.accept_invitation(text)', 'EXECUTE'), 'anon ejecuta accept_invitation';
  assert not has_function_privilege('anon', 'public.create_invitation(integer)', 'EXECUTE'), 'anon ejecuta create_invitation';
  assert not has_function_privilege('anon', 'public.create_couple(text,text,numeric,text,text)', 'EXECUTE'), 'anon ejecuta create_couple';
  assert not has_function_privilege('authenticated', 'private.seed_couple_template(uuid)', 'EXECUTE'), 'seed expuesta';

  raise notice 'OK 03_security_hardening';
end $$;

rollback;
