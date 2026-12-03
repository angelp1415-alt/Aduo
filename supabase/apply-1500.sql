-- 1500: moneda y zona horaria POR PAREJA. Idempotente. Solo ASCII (el conector degrada Unicode invisible).
-- Orden interno: 1) couples.currency (CHECK nuevo)  2) couples.time_zone  3) inmutabilidad (trigger)
--                4) create_couple con 5 parametros (DROP de la firma vieja)  5) set_finance_settings con la zona de la pareja.
--
-- Producto: cada pareja tiene UNA moneda y UNA zona horaria, elegidas al crearla y NO modificables (v1, sin conversion de monedas).
-- Las parejas existentes quedan exactamente como estan: DOP y America/Santo_Domingo.
--
-- COMPATIBILIDAD HACIA ATRAS (despliegue): en produccion esta migracion se aplica ANTES de desplegar la app nueva. La app vieja llama
-- create_couple(p_name, p_display_name, p_monthly_income) sin moneda ni zona: por eso p_currency y p_time_zone tienen DEFAULT
-- ('DOP' / 'America/Santo_Domingo'). Esos DEFAULT existen SOLO por compatibilidad con la app vieja durante el despliegue; cuando ya no
-- quede ningun cliente viejo se pueden quitar en una migracion posterior (DROP + CREATE: CREATE OR REPLACE no quita DEFAULT, 42P13).
-- La firma vieja create_couple(text,text,numeric) se ELIMINA: dos sobrecargas con DEFAULT harian la llamada ambigua para PostgREST.
--
-- LIMITE CONOCIDO: las vistas v_member_monthly_income / v_monthly_* NO se tocan; su "mes actual" usa la zona de la SESION (UTC en
-- Supabase). Para parejas fuera de UTC-4 el efecto es solo en la franja de horas del cambio de mes (ver REVISION.md).
--
-- Impacto: couples es una tabla minima. ADD COLUMN con DEFAULT constante no reescribe la tabla (PG 11+); los CHECK se agregan NOT VALID
-- y se validan aparte. Sin backfill. Lock breve ACCESS EXCLUSIVE sobre couples (milisegundos).
-- Aplicar: pegar este archivo (o supabase/apply-1500.sql) en el SQL Editor, o el conector con apply_migration (una llamada).

-- ================================================================ 1) couples.currency: de "solo DOP" a "ISO 4217 de 2 decimales"
-- Se excluyen las monedas que NO usan 2 decimales (el esquema es numeric(12,2) y la UI formatea a 2 decimales).
alter table public.couples drop constraint if exists ck_couples_currency;
alter table public.couples add constraint ck_couples_currency check (
  currency ~ '^[A-Z]{3}$'
  and currency not in ('JPY', 'KRW', 'CLP', 'ISK', 'UGX', 'VND', 'PYG', 'XOF', 'XAF', 'XPF', 'KMF', 'GNF', 'RWF', 'DJF', 'BIF', 'VUV',
                       'KWD', 'BHD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD')
) not valid;
alter table public.couples validate constraint ck_couples_currency;   -- 'DOP' (unico valor existente) cumple

-- ================================================================ 2) couples.time_zone
-- Las filas existentes reciben el DEFAULT: America/Santo_Domingo. El CHECK solo valida la FORMA; la validez real (nombre de la base
-- de zonas) se verifica en create_couple contra pg_timezone_names (un CHECK no admite subconsultas).
alter table public.couples add column if not exists time_zone text not null default 'America/Santo_Domingo';
alter table public.couples drop constraint if exists ck_couples_time_zone_shape;
alter table public.couples add constraint ck_couples_time_zone_shape check (
  char_length(time_zone) between 1 and 64 and time_zone ~ '^[A-Za-z0-9_+/-]+$'
) not valid;
alter table public.couples validate constraint ck_couples_time_zone_shape;

comment on column public.couples.currency  is 'Moneda ISO 4217 (2 decimales) de la pareja. Se fija en create_couple y no cambia (trigger trg_couples_locale_immutable).';
comment on column public.couples.time_zone is 'Zona horaria IANA de la pareja (nombre de pg_timezone_names). Se fija en create_couple y no cambia (trigger trg_couples_locale_immutable).';

-- Lectura: los miembros activos ya leen couples por el SELECT a nivel de tabla (0300) y la politica couples_select; las columnas nuevas
-- heredan ese privilegio (authenticated si, anon no). El UPDATE de clientes sigue limitado a la columna name (0300): NO se amplia.

-- ================================================================ 3) inmutabilidad de moneda y zona (TODOS los roles)
-- BEFORE UPDATE OF currency, time_zone: solo se dispara si la sentencia nombra esas columnas; si el valor resultante cambia, error.
-- Un UPDATE que las reasigna al mismo valor pasa. Aplica tambien al duenio/postgres (no hay excepcion por rol).
create or replace function private.guard_couple_locale_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.currency is distinct from old.currency or new.time_zone is distinct from old.time_zone then
    raise exception 'currency_immutable' using errcode = 'check_violation',
      hint = 'La moneda y la zona horaria de la pareja no se pueden cambiar';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_couple_locale_immutable() from public, anon, authenticated;

drop trigger if exists trg_couples_locale_immutable on public.couples;
create trigger trg_couples_locale_immutable
  before update of currency, time_zone on public.couples
  for each row execute function private.guard_couple_locale_immutable();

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

-- ================================================================ 5) set_finance_settings: el mes actual segun la zona de LA PAREJA
-- IDENTICA a 1300 (firma, errores, bloqueos, UPSERT) salvo el calculo de v_month: antes usaba una zona fija; ahora la de
-- couples.time_zone de la pareja del miembro activo, leida en la misma consulta de membresia y aplicada tras el bloqueo FOR UPDATE.
-- effective_from = primer dia del mes ACTUAL en la zona de la pareja, calculado AQUI (nunca confia en fecha del cliente).
-- Errores: not_authenticated (28000), not_in_couple (P0001), profile_incomplete (P0001), nothing_to_change / invalid_contribution_pct /
-- invalid_split_mode (22023).
create or replace function public.set_finance_settings(
  p_contribution_pct numeric default null,
  p_split_mode       text    default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_couple   uuid;
  v_profile  boolean;
  v_tz       text;
  v_month    date;
  v_cur_pct  numeric(5,2);
  v_cur_mode text;
  v_pct      numeric(5,2);
  v_mode     text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select m.couple_id, m.profile_completed, c.time_zone into v_couple, v_profile, v_tz
    from public.couple_members m
    join public.couples c on c.id = m.couple_id
   where m.user_id = v_uid and m.left_at is null;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;
  if v_profile is not true then
    raise exception 'profile_incomplete' using errcode = 'P0001',
      hint = 'Completa tu perfil (nombre e ingreso) antes de cambiar el fondo comun';
  end if;

  if p_contribution_pct is null and p_split_mode is null then
    raise exception 'nothing_to_change' using errcode = '22023',
      hint = 'Envia p_contribution_pct, p_split_mode o ambos';
  end if;
  if p_contribution_pct is not null
     and (p_contribution_pct = 'NaN'::numeric or p_contribution_pct < 0 or p_contribution_pct > 100) then
    raise exception 'invalid_contribution_pct' using errcode = '22023',
      hint = 'El porcentaje debe estar entre 0 y 100';
  end if;
  if p_split_mode is not null and p_split_mode not in ('off', '50_50', 'proporcional') then
    raise exception 'invalid_split_mode' using errcode = '22023',
      hint = 'Modo: off, 50_50 o proporcional';
  end if;

  perform 1 from public.couples c where c.id = v_couple for update;   -- serializa cambios (y con salir/invitar)

  -- Revalida tras el bloqueo: si salio mientras esperaba, no escribe.
  perform 1 from public.couple_members m
   where m.couple_id = v_couple and m.user_id = v_uid and m.left_at is null and m.profile_completed;
  if not found then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  v_month := date_trunc('month', now() at time zone v_tz)::date;

  -- Valor vigente: fila con mayor effective_from <= mes actual; sin fila => 100 / off.
  select s.contribution_pct, s.split_mode into v_cur_pct, v_cur_mode
    from public.couple_finance_settings s
   where s.couple_id = v_couple and s.effective_from <= v_month
   order by s.effective_from desc
   limit 1;
  if not found then
    v_cur_pct := 100;
    v_cur_mode := 'off';
  end if;

  v_pct := coalesce(round(p_contribution_pct, 2), v_cur_pct);
  v_mode := coalesce(p_split_mode, v_cur_mode);

  insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode, created_by)
  values (v_couple, v_month, v_pct, v_mode, v_uid)
  on conflict (couple_id, effective_from)
  do update set contribution_pct = excluded.contribution_pct,
                split_mode       = excluded.split_mode;
end;
$$;
revoke all on function public.set_finance_settings(numeric, text) from public, anon;
grant execute on function public.set_finance_settings(numeric, text) to authenticated;

-- ================================================================ DOWN (comentado; solo valido si TODAS las parejas siguen en DOP; si no, hay que migrar datos antes)
-- drop trigger if exists trg_couples_locale_immutable on public.couples;
-- drop function if exists private.guard_couple_locale_immutable();
-- drop function if exists public.create_couple(text, text, numeric, text, text);
-- -- recrear create_couple(text,text,numeric) con la definicion de 20261202001100 (+ revoke/grant) y set_finance_settings de 20261202001300
-- -- (zona fija 'America/Santo_Domingo'), reaplicando esas dos funciones desde sus archivos.
-- alter table public.couples drop constraint if exists ck_couples_time_zone_shape;
-- alter table public.couples drop column if exists time_zone;
-- alter table public.couples drop constraint if exists ck_couples_currency;
-- alter table public.couples add constraint ck_couples_currency check (currency = 'DOP');
