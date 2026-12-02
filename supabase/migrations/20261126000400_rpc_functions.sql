-- 0400: plantilla sembrada + RPC atomicas (create_couple, create_invitation, accept_invitation).
-- Todas SECURITY DEFINER con search_path fijo (''), identidad SOLO via auth.uid() (nunca parametro).
-- Cada RPC corre en una unica transaccion: o todo o nada.

-- ---------------------------------------------------------------- plantilla (privada, idempotente)
create or replace function private.seed_couple_template(p_couple_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.budget_groups (couple_id, name, kind, sort_order) values
    (p_couple_id, 'Fijos',     'fijo',     1),
    (p_couple_id, 'Variables', 'variable', 2),
    (p_couple_id, 'Hijo(a)',   'hijo',     3)
  on conflict (couple_id, name) do nothing;

  insert into public.categories (couple_id, group_id, name, planned_amount, frequency, sort_order)
  select p_couple_id, g.id, t.cat, t.amount, t.freq, t.ord
  from (values
    ('Fijos',     'Apartamento',         15000.00, 'mensual', 1),
    ('Fijos',     'Luz',                  2800.00, 'mensual', 2),
    ('Fijos',     'Internet casa',        2000.00, 'mensual', 3),
    ('Fijos',     'Internet celulares',   2000.00, 'mensual', 4),
    ('Variables', 'Alimentación',        10000.00, 'mensual', 1),
    ('Variables', 'Transporte',           6000.00, 'mensual', 2),
    ('Variables', 'Salud/imprevistos',    4000.00, 'mensual', 3),
    ('Variables', 'Diversión',            3000.00, 'mensual', 4),
    ('Variables', 'Ahorro/metas',         5200.00, 'mensual', 5),
    ('Hijo(a)',   'Educación',            6000.00, 'mensual', 1),  -- unica: sin "Escuela"
    ('Hijo(a)',   'Merienda',             2000.00, 'mensual', 2),
    ('Hijo(a)',   'Ahorro futuro',        2000.00, 'mensual', 3),
    ('Hijo(a)',   'Cumpleaños',           5000.00, 'anual',   4),
    ('Hijo(a)',   'Navidad',              2000.00, 'anual',   5)
  ) as t(grp, cat, amount, freq, ord)
  join public.budget_groups g on g.couple_id = p_couple_id and g.name = t.grp
  on conflict (couple_id, lower(btrim(name))) do nothing;
end;
$$;
revoke all on function private.seed_couple_template(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- create_couple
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
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;

  insert into public.couples (name, created_by)
  values (coalesce(nullif(btrim(p_name), ''), 'Nuestra pareja'), v_uid)
  returning id into v_couple;

  insert into public.couple_members (couple_id, user_id, display_name, monthly_income)
  values (v_couple, v_uid, coalesce(nullif(btrim(p_display_name), ''), 'Yo'),
          coalesce(p_monthly_income, 0));

  perform private.seed_couple_template(v_couple);
  return v_couple;
end;
$$;

-- ---------------------------------------------------------------- create_invitation
-- Devuelve el codigo en claro UNA sola vez (en BD solo queda el hash). Invalida invitaciones pendientes previas.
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

  select m.couple_id into v_couple from public.couple_members m where m.user_id = v_uid;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  perform 1 from public.couples where id = v_couple for update;  -- serializa
  if (select count(*) from public.couple_members where couple_id = v_couple) >= 2 then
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

-- ---------------------------------------------------------------- accept_invitation
-- Un solo uso garantizado por UPDATE ... WHERE used_at IS NULL (atomico) dentro de la misma tx.
-- Error uniforme para codigo inexistente/expirado/usado (no filtra informacion).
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
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_code is null or char_length(p_code) > 64 then
    raise exception 'invalid_or_expired_invitation' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;

  v_hash := encode(extensions.digest(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');

  -- Consumo atomico: solo una transaccion puede marcar used_at.
  update public.invitations i
     set used_at = now(), used_by = v_uid
   where i.code_hash = v_hash
     and i.used_at is null
     and i.expires_at > now()
  returning * into v_inv;

  if v_inv.id is null then
    raise exception 'invalid_or_expired_invitation' using errcode = 'P0001';
  end if;

  -- Si la pareja ya esta llena, el trigger lanza check_violation y TODO (incl. used_at) hace rollback.
  insert into public.couple_members (couple_id, user_id, display_name, monthly_income)
  values (v_inv.couple_id, v_uid, 'Pareja', 0);

  return v_inv.couple_id;
end;
$$;

-- ---------------------------------------------------------------- permisos de ejecucion
revoke all on function public.create_couple(text, text, numeric) from public, anon;
revoke all on function public.create_invitation(integer)        from public, anon;
revoke all on function public.accept_invitation(text)           from public, anon;
grant execute on function public.create_couple(text, text, numeric) to authenticated;
grant execute on function public.create_invitation(integer)        to authenticated;
grant execute on function public.accept_invitation(text)           to authenticated;

-- DOWN (manual): drop function public.accept_invitation(text); drop function public.create_invitation(integer);
--   drop function public.create_couple(text, text, numeric); drop function private.seed_couple_template(uuid);
