-- ================================================================ 5) RPC que dependen de "miembro" => solo activos
-- create_couple: IDENTICA a 0900 salvo que already_in_couple mira solo filas activas (quien salio puede crear otra pareja).
create or replace function public.create_couple(
  p_name           text    default 'Nuestra pareja',
  p_display_name   text    default 'Yo',
  p_monthly_income numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_couple uuid;
  v_name text := nullif(btrim(p_name), '');
  v_display text := nullif(btrim(p_display_name), '');
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid and left_at is null) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;
  if v_name is null or v_display is null then
    raise exception 'invalid_name' using errcode = '22023',
      hint = 'El nombre de la pareja y tu nombre son obligatorios';
  end if;

  insert into public.couples (name, created_by)
  values (v_name, v_uid)
  returning id into v_couple;

  insert into public.couple_members (couple_id, user_id, display_name, monthly_income, profile_completed)
  values (v_couple, v_uid, v_display, coalesce(p_monthly_income, 0), true);

  perform private.seed_couple_template(v_couple);
  return v_couple;
end;
$$;
revoke all on function public.create_couple(text, text, numeric) from public, anon;
grant execute on function public.create_couple(text, text, numeric) to authenticated;

-- create_invitation: IDENTICA a 0400 salvo que la pareja del usuario y el limite de 2 consideran solo miembros ACTIVOS.
-- (Sin el filtro, "select ... into" podria tomar la fila de una pareja de la que ya salio.) Quien salio => not_in_couple.
create or replace function public.create_invitation(p_ttl_hours integer default 48)
returns table (code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_couple uuid;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 32 simbolos, sin 0/O/1/I
  v_bytes bytea;
  v_code text := '';
  v_exp timestamptz;
  i int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_ttl_hours is null or p_ttl_hours < 1 or p_ttl_hours > 168 then
    raise exception 'invalid_ttl' using errcode = '22023', hint = 'p_ttl_hours entre 1 y 168';
  end if;

  select m.couple_id into v_couple
    from public.couple_members m where m.user_id = v_uid and m.left_at is null;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  perform 1 from public.couples where id = v_couple for update;  -- serializa
  if (select count(*) from public.couple_members m2 where m2.couple_id = v_couple and m2.left_at is null) >= 2 then
    raise exception 'couple_full' using errcode = 'P0001';
  end if;

  delete from public.invitations i where i.couple_id = v_couple and i.used_at is null;

  v_bytes := extensions.gen_random_bytes(10);
  for i in 0..9 loop
    -- 256 es multiplo de 32: sin sesgo de modulo
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  v_exp := now() + make_interval(hours => p_ttl_hours);

  insert into public.invitations (couple_id, code_hash, created_by, expires_at)
  values (v_couple, encode(extensions.digest(v_code, 'sha256'), 'hex'), v_uid, v_exp);

  return query select v_code, v_exp;
end;
$$;
revoke all on function public.create_invitation(integer) from public, anon;
grant execute on function public.create_invitation(integer) to authenticated;

-- accept_invitation: copia de 0900 (la ultima version que la redefinio). Contrato INTACTO: firma (p_code text) returns uuid, NULL
-- ante codigo invalido/usado/expirado/malformado (mismo resultado para todos los fallos), too_many_attempts (5 fallos / 15 min por
-- usuario, advisory lock), uso unico atomico (UPDATE ... WHERE used_at IS NULL), maximo 2 miembros ACTIVOS (trigger).
-- Cambios (solo estos dos):
--   a) already_in_couple mira solo filas ACTIVAS (quien salio puede unirse a otra pareja).
--   b) Reingreso: si el usuario ya tiene fila en ESA pareja (salio antes) se REACTIVA (left_at = NULL, profile_completed = false)
--      en vez de insertar (la PK (couple_id, user_id) lo impediria). display_name e ingreso no se tocan. Si no la tiene, INSERT
--      como antes ('Pareja', 0, profile_completed = false). Ambas rutas pasan por el trigger de max 2 activos: si la pareja
--      esta llena lanza couple_full y TODO (incl. used_at) hace rollback.
create or replace function public.accept_invitation(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_inv public.invitations;
  v_recent int;
  c_max_failures constant int := 5;
  c_window constant interval := interval '15 minutes';
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- Serializa los intentos del MISMO usuario: evita esquivar el limite con requests en paralelo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('accept_invitation:' || v_uid::text, 0));

  select count(*) into v_recent
    from private.invitation_attempts a
   where a.user_id = v_uid
     and a.attempted_at > now() - c_window;
  if v_recent >= c_max_failures then
    raise exception 'too_many_attempts' using errcode = 'P0001',
      hint = 'Demasiados intentos fallidos; espera unos minutos';
  end if;

  if exists (select 1 from public.couple_members where user_id = v_uid and left_at is null) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;

  if p_code is not null and char_length(p_code) <= 64 then
    v_hash := encode(extensions.digest(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');

    -- Consumo atomico: solo una transaccion puede marcar used_at.
    update public.invitations i
       set used_at = now(), used_by = v_uid
     where i.code_hash = v_hash
       and i.used_at is null
       and i.expires_at > now()
    returning * into v_inv;
  end if;

  if v_inv.id is null then
    -- Fallo uniforme (inexistente/usado/expirado/malformado). Se REGISTRA y se devuelve NULL
    -- sin lanzar, para que el registro sobreviva al commit. Limpieza de filas viejas del usuario.
    delete from private.invitation_attempts a
     where a.user_id = v_uid and a.attempted_at < now() - interval '1 day';
    insert into private.invitation_attempts (user_id) values (v_uid);
    return null;
  end if;

  -- Reingreso a la misma pareja: reactivar la fila (la pareja llena lo detiene el trigger max2).
  update public.couple_members m
     set left_at = null, profile_completed = false
   where m.couple_id = v_inv.couple_id
     and m.user_id = v_uid
     and m.left_at is not null;
  if not found then
    -- Si la pareja ya esta llena, el trigger lanza check_violation y TODO (incl. used_at) hace rollback.
    insert into public.couple_members (couple_id, user_id, display_name, monthly_income, profile_completed)
    values (v_inv.couple_id, v_uid, 'Pareja', 0, false);
  end if;

  -- Exito: se limpian los fallos del usuario.
  delete from private.invitation_attempts a where a.user_id = v_uid;

  return v_inv.couple_id;
end;
$$;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

