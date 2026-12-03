-- 1600 (auditoria-07 M-1 / L-1): catalogo propio de zonas horarias para create_couple. Idempotente. Solo ASCII.
-- ESTADO: escrita en la auditoria-07, NO aplicada en ningun entorno (ni aduo-dev ni produccion). Requiere 1500 aplicada.
--
-- Problema que corrige:
--  M-1 (DoS): la 1500 valida p_time_zone con pg_catalog.pg_timezone_names. Esa funcion lee y parsea TODOS los ficheros de
--      tzdata en cada llamada (1196 nombres en aduo-dev; EXPLAIN ANALYZE: 270-450 ms por llamada). Cualquier usuario
--      authenticated SIN pareja puede repetir create_couple con una zona invalida (falla, no deja estado, no hay limite):
--      cada llamada cuesta ~0.3-0.5 s de CPU/IO de la BD -> amplificacion barata para degradar la instancia.
--  L-1 (divergencia BD/app): pg_timezone_names incluye 598 nombres 'posix/...' y 'right/...' (estos ultimos con segundos
--      intercalares: el "mes actual" se desplaza ~27 s) y 'Factory', que Intl (la app) NO acepta. Por PostgREST directo se
--      podia guardar una zona que la app muestra como America/Santo_Domingo (fallback) mientras set_finance_settings usa
--      la real.
--
-- Solucion: snapshot de los nombres validos en private.time_zone_names (PK => busqueda O(log n), microsegundos), sin los
-- prefijos posix/ y right/ ni Factory/posixrules/localtime. create_couple se reemplaza con la MISMA firma, DEFAULT y logica;
-- solo cambia la fuente de la validacion de zona. CREATE OR REPLACE conserva la ACL; se reafirma igualmente.
-- Mantenimiento: si el tzdata del servidor agrega zonas nuevas, reejecutar el bloque 2 (insert ... on conflict do nothing).
-- Las zonas ya guardadas en couples se insertan tambien (bloque 3) para no invalidar ninguna pareja existente.

-- ================================================================ 1) tabla privada (solo funciones SECURITY DEFINER)
create table if not exists private.time_zone_names (
  name text primary key,
  constraint ck_time_zone_names_shape check (char_length(name) between 1 and 64 and name ~ '^[A-Za-z0-9_+/-]+$')
);
alter table private.time_zone_names enable row level security;   -- sin politicas: deny all para clientes
revoke all on private.time_zone_names from public, anon, authenticated;

-- ================================================================ 2) snapshot (idempotente; reejecutable tras actualizar tzdata)
insert into private.time_zone_names (name)
select z.name
  from pg_catalog.pg_timezone_names z
 where z.name !~ '^(posix|right)/'
   and z.name not in ('Factory', 'posixrules', 'localtime')
   and char_length(z.name) between 1 and 64
   and z.name ~ '^[A-Za-z0-9_+/-]+$'
on conflict (name) do nothing;

-- ================================================================ 3) toda zona ya guardada sigue siendo valida
insert into private.time_zone_names (name)
select distinct c.time_zone from public.couples c
on conflict (name) do nothing;

-- ================================================================ 4) create_couple: misma firma/DEFAULT/errores, validacion por PK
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
  -- 1600: catalogo propio (PK). Antes se consultaba la vista del sistema de zonas (lee todo tzdata en cada llamada).
  if p_time_zone is null
     or not exists (select 1 from private.time_zone_names z where z.name = p_time_zone) then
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

-- ================================================================ DOWN (comentado)
-- Reaplicar el bloque 4 de 20261203001500_currency_and_time_zone.sql (create_couple con pg_timezone_names) y despues:
-- drop table if exists private.time_zone_names;
