-- ================================================================ 4) create_couple con moneda y zona
-- Firma vieja FUERA (evita la sobrecarga ambigua en PostgREST). Se pierde su ACL: la nueva se otorga abajo.
drop function if exists public.create_couple(text, text, numeric);

-- Logica de 1100 SIN alterar (invalid_name, already_in_couple solo activos, profile_completed = true, plantilla) mas:
--   p_currency: upper(btrim()) -> invalid_currency (22023) si no es 3 letras A-Z o es una moneda que no usa 2 decimales (misma lista que el CHECK)
--   p_time_zone: debe existir en pg_timezone_names (nombre exacto) -> invalid_time_zone (22023)
-- NULL o vacio en cualquiera de las dos => error (los DEFAULT solo aplican cuando el parametro se omite).
create or replace function public.create_couple(
  p_name           text    default 'Nuestra pareja',
  p_display_name   text    default 'Yo',
  p_monthly_income numeric default 0,
  p_currency       text    default 'DOP',
  p_time_zone      text    default 'America/Santo_Domingo'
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
  v_currency text := upper(btrim(p_currency));
  v_no_2dec constant text[] := array['JPY', 'KRW', 'CLP', 'ISK', 'UGX', 'VND', 'PYG', 'XOF', 'XAF', 'XPF', 'KMF', 'GNF', 'RWF', 'DJF',
                                     'BIF', 'VUV', 'KWD', 'BHD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD'];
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
  if v_currency is null or v_currency !~ '^[A-Z]{3}$' or v_currency = any (v_no_2dec) then
    raise exception 'invalid_currency' using errcode = '22023',
      hint = 'Moneda ISO 4217 de 3 letras que use 2 decimales (p. ej. DOP, USD, EUR)';
  end if;
  if p_time_zone is null
     or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_time_zone) then
    raise exception 'invalid_time_zone' using errcode = '22023',
      hint = 'Zona horaria IANA valida (p. ej. America/Santo_Domingo)';
  end if;

  insert into public.couples (name, created_by, currency, time_zone)
  values (v_name, v_uid, v_currency, p_time_zone)
  returning id into v_couple;

  insert into public.couple_members (couple_id, user_id, display_name, monthly_income, profile_completed)
  values (v_couple, v_uid, v_display, coalesce(p_monthly_income, 0), true);

  perform private.seed_couple_template(v_couple);
  return v_couple;
end;
$$;
revoke all on function public.create_couple(text, text, numeric, text, text) from public, anon;
grant execute on function public.create_couple(text, text, numeric, text, text) to authenticated;

