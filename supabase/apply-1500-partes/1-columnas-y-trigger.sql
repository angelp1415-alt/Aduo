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

