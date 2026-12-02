-- 1300: FONDO COMUN (aporte %) + REPARTO de gastos compartidos. Se aplica ENCIMA de 0100..1100 (dadas por aplicadas). NO edita
-- migraciones previas. NO depende de la 1200 ni la contradice (no toca expenses ni sus triggers; puede aplicarse antes o despues).
-- Idempotente (re-ejecutable). Escrita SIN BD disponible: NO ejecutada todavia. Prueba: tests/09_finance_settings.test.sql;
-- verify.sql chequeos 42-45.
--
-- DECISIONES DE PRODUCTO (acordadas):
--  1) FONDO COMUN: cada persona aporta un PORCENTAJE de su ingreso EFECTIVO del mes (ajustes de ingreso incluidos):
--     aporte_i = ingreso_efectivo_i * pct / 100; disponible para gastos = suma de aportes. El pct es un ajuste de la PAREJA (el mismo
--     para los dos en esta version), 0..100 con 2 decimales. Sin configurar vale 100 (comportamiento actual). Sin cifras precargadas.
--  2) REPARTO de gastos compartidos: modo por pareja 'off' (defecto, sin balance) | '50_50' | 'proporcional' (a los aportes; con el
--     mismo pct equivale a proporcional a ingresos). Solo cuentan los gastos de categorias marcadas COMPARTIDAS (categories.is_shared).
--     La BD NO calcula el balance: la app lo hace en una funcion pura (centimos enteros: debeA = round(S*shareA), debeB = S - debeA;
--     balance = pago - debe; ingresos totales 0 => 50/50). La BD solo expone los insumos: ajustes, pagado compartido por persona y mes.
--  3) VIGENCIA: los cambios valen DESDE EL MES ACTUAL (America/Santo_Domingo) hacia adelante. Cada mes tiene su fila (append por mes):
--     los meses pasados conservan el ajuste con que se calcularon; la RPC solo escribe la fila del mes actual (no hay ruta para tocar el pasado).
--  4) Cualquiera de los DOS miembros ACTIVOS puede cambiar el ajuste; el otro recibe el evento realtime `settings_changed`.
--  5) Sin gastos personales ni pagos entre ustedes en esta version.
--
-- VALORES EFECTIVOS para un mes M (regla unica; la app la replica): la fila de couple_finance_settings con mayor effective_from <= M
-- (M = primer dia del mes). Sin fila => contribution_pct = 100 y split_mode = 'off'. Un mes anterior a la primera fila vale 100/'off'.
--
-- LIMITES CONOCIDOS (documentados, no cubiertos por esta migracion):
--  a) categories.is_shared es UN valor vigente, NO historico: marcarla o desmarcarla cambia v_monthly_shared_paid de TODOS los meses
--     (tambien los pasados), igual que pasa con el plan y el ingreso base (REVISION E3). Para congelar el pasado haria falta guardar la
--     marca en cada gasto o cerrar el mes en monthly_snapshots (app). Cambiar el modo/pct SI queda historico (fila por mes).
--  b) v_monthly_shared_paid INCLUYE los gastos pagados por quien ya salio (historial: la fila de couple_members se conserva). Efecto:
--     un paid_by puede no ser miembro activo (y su ingreso deja de existir en v_member_monthly_income desde el mes de su salida, 1100).
--     La app decide como mostrarlo (p.ej. balance solo si ambos eran miembros ese mes). La 1200 impide gastos NUEVOS a su nombre.
--  c) Cambiar is_shared no emite evento realtime (el otro lo ve al refrescar). Solo settings_changed avisa del aporte y del modo.
--
-- Orden: 1) tabla couple_finance_settings + RLS + grants  2) RPC set_finance_settings  3) categories.is_shared
--        4) vista v_monthly_shared_paid  5) tiempo real (evento settings_changed).
-- Impacto: tabla nueva vacia (sin backfill); ALTER TABLE categories ADD COLUMN con DEFAULT constante (PG11+: sin reescritura, ACCESS
-- EXCLUSIVE breve); sin indices sobre tablas con filas => sin CONCURRENTLY. Regla A1: funcion nueva en public con revoke ... from
-- public, anon + grant execute to authenticated; las de private sin EXECUTE para clientes.
-- Aplicacion: entero con apply-1300.sql (identico, verificado con cmp) o por partes, EN ORDEN, con apply-1300-partes/1..4 (cada una
-- idempotente; unidas = apply-1300.sql). Sin BEGIN/COMMIT.
-- Si despues se reaplica 0300 (revoca grants por columna: perdera `update (is_shared)` y el SELECT de las vistas/tabla nuevas), 0500/0600
-- (vistas) o 0700, reaplicar la 1300.

-- ================================================================ 1) couple_finance_settings (append por mes)
-- PK (couple_id, effective_from). contribution_pct y split_mode SIN default (los fija siempre la RPC). created_by = auth.uid() de quien
-- creo la fila del mes (nullable + ON DELETE SET NULL: borrar un usuario de Auth no se bloquea por esta tabla).
create table if not exists public.couple_finance_settings (
  couple_id         uuid not null references public.couples (id) on delete cascade,
  effective_from    date not null,
  contribution_pct  numeric(5,2) not null,
  split_mode        text not null,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint pk_couple_finance_settings primary key (couple_id, effective_from),
  constraint ck_couple_finance_settings_month_first check (extract(day from effective_from) = 1),
  constraint ck_couple_finance_settings_month_range
    check (effective_from between date '2000-01-01' and date '2100-12-01'),
  -- NaN: numeric lo acepta y se ordena POR ENCIMA de todo numero (el between ya lo rechaza); se deja explicito (patron 0800).
  constraint ck_couple_finance_settings_pct
    check (contribution_pct <> 'NaN'::numeric and contribution_pct between 0 and 100),
  constraint ck_couple_finance_settings_mode check (split_mode in ('off', '50_50', 'proporcional'))
);
comment on table public.couple_finance_settings is
  'Aporte al fondo comun (%) y modo de reparto por pareja, una fila por mes (effective_from = dia 1). Valor de un mes M = fila con mayor effective_from <= M; sin fila: 100 / off. Solo se escribe con public.set_finance_settings().';

create index if not exists idx_couple_finance_settings_created_by
  on public.couple_finance_settings (created_by) where created_by is not null;

drop trigger if exists trg_couple_finance_settings_updated_at on public.couple_finance_settings;
create trigger trg_couple_finance_settings_updated_at
  before update on public.couple_finance_settings
  for each row execute function private.set_updated_at();

alter table public.couple_finance_settings enable row level security;

-- Solo SELECT para miembros ACTIVOS (is_couple_member ya filtra left_at). Sin politicas INSERT/UPDATE/DELETE y sin esos grants:
-- los clientes no escriben; solo la RPC SECURITY DEFINER. anon sin nada.
revoke all on public.couple_finance_settings from public, anon, authenticated;
grant select on public.couple_finance_settings to authenticated;

drop policy if exists couple_finance_settings_select on public.couple_finance_settings;
create policy couple_finance_settings_select on public.couple_finance_settings
  for select to authenticated
  using ((select private.is_couple_member(couple_id)));

-- ================================================================ 2) RPC set_finance_settings
-- Identidad SOLO por auth.uid(): la pareja se deduce de la membresia ACTIVA (sin couple_id del cliente => sin IDOR).
-- Parametros: ambos opcionales (DEFAULT NULL). NULL = "conservar el valor vigente de ESE campo" (la app envia siempre ambos; si solo
-- cambia uno, el otro conserva el valor que rige hoy: el de la fila del mes actual, o el ultimo anterior, o 100/'off' si no hay).
-- Ambos NULL => nothing_to_change (no crea una fila sin cambio).
-- effective_from = primer dia del mes ACTUAL en America/Santo_Domingo, calculado AQUI (nunca confia en fecha del cliente). UPSERT:
-- mismo mes = actualiza la fila; mes nuevo = fila nueva (el pasado no se toca). Un cambio sin diferencias en el mismo mes no emite evento.
-- profile_completed = false => profile_incomplete: quien entro por codigo y aun no puso nombre/ingreso no decide el aporte de la pareja
-- (su % se aplicaria a un ingreso que todavia no declaro). Al completar el perfil ya puede.
-- Concurrencia: couples FOR UPDATE (mismo orden de locks que leave_couple/create_invitation), luego se REVALIDA la membresia
-- (una salida simultanea => not_in_couple) y se lee el valor vigente con snapshot fresco.
-- Errores: not_authenticated (28000), not_in_couple (P0001), profile_incomplete (P0001), nothing_to_change / invalid_contribution_pct /
-- invalid_split_mode (22023). El pct se redondea a 2 decimales (half away from zero); 100.004 se rechaza, 99.996 queda en 100.00.
-- Devuelve void (el cliente relee la tabla; evita ambiguedad de OUT con ON CONFLICT).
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
  v_month    date := date_trunc('month', now() at time zone 'America/Santo_Domingo')::date;
  v_cur_pct  numeric(5,2);
  v_cur_mode text;
  v_pct      numeric(5,2);
  v_mode     text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select m.couple_id, m.profile_completed into v_couple, v_profile
    from public.couple_members m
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

-- ================================================================ 3) categories.is_shared
-- Marca "gasto compartido" por categoria. NOT NULL DEFAULT false: ninguna categoria nace compartida (ni las 14 de la plantilla ni las
-- existentes). Grants: 0300 dio INSERT de tabla (cubre la columna nueva al crear) y UPDATE por columna; aqui solo se AGREGA
-- update (is_shared) (los grants por columna son aditivos: no se amplian group_id/name/planned_amount/... ni couple_id sigue inmutable).
-- La politica categories_update (0300: miembro ACTIVO de la pareja, USING y WITH CHECK) ya limita a la propia pareja; no se toca.
alter table public.categories add column if not exists is_shared boolean not null default false;
comment on column public.categories.is_shared is
  'true = gasto compartido (cuenta en v_monthly_shared_paid y en el reparto). Valor vigente, no historico. Por defecto false.';
grant update (is_shared) on public.categories to authenticated;

-- ================================================================ 4) v_monthly_shared_paid
-- Por pareja, mes (dia 1; date_trunc de spent_on, igual que las demas vistas) y pagador: suma de los gastos de categorias is_shared.
-- Solo esas 4 columnas (sin notas ni categoria ni montos individuales). security_invoker: RLS del que consulta (expenses y categories):
-- solo miembros ACTIVOS de la pareja ven filas; quien salio no ve nada. Incluye gastos pagados por quien ya salio (historial).
-- Sin overflow: la suma de varios numeric(12,2) puede pasar de 9,999,999,999.99; se acota con least() (patron 0800). Un mes sin gastos
-- compartidos no tiene fila (la app trata ausente = 0).
create or replace view public.v_monthly_shared_paid
with (security_invoker = true) as
select e.couple_id,
       date_trunc('month', e.spent_on)::date                                 as month,
       e.paid_by                                                              as paid_by,
       least(sum(e.amount), 9999999999.99)::numeric(12,2)                     as shared_total
from public.expenses e
join public.categories c on c.couple_id = e.couple_id and c.id = e.category_id
where c.is_shared
group by e.couple_id, date_trunc('month', e.spent_on)::date, e.paid_by;

revoke all on public.v_monthly_shared_paid from public, anon, authenticated;
grant select on public.v_monthly_shared_paid to authenticated;

-- ================================================================ 5) tiempo real: settings_changed
-- Mismo sistema que 0900/1100: topic 'couple:<couple_id>', Broadcast privado, realtime.send desde un trigger SECURITY DEFINER.
--   settings_changed {op, couple_id, effective_from, contribution_pct, split_mode, actor_id, actor_name}
--   op = 'INSERT' (primera fila del mes) | 'UPDATE' (cambio dentro del mes). effective_from = 'YYYY-MM-01'; contribution_pct = numero
--   (p.ej. 50.00); actor = auth.uid() de quien llamo a la RPC (si no hay JWT, created_by); actor_name = su display_name.
--   Un UPDATE que no cambia ni el pct ni el modo NO emite. El emisor tambien recibe el mensaje: la app ignora actor_id propio y,
--   ante el evento, relee couple_finance_settings (RLS) en vez de fiarse del payload. Nada mas viaja (sin created_at/updated_at,
--   ingresos, categorias ni datos de otra pareja). Un fallo de Realtime se captura (WARNING) y NO revierte el cambio.
create or replace function private.rt_finance_settings_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_actor_name text;
begin
  if tg_op = 'UPDATE' then   -- (OLD solo se toca en UPDATE: en INSERT no esta asignado)
    if old.contribution_pct = new.contribution_pct and old.split_mode = new.split_mode then
      return null;   -- sin cambio real: nada que avisar
    end if;
  end if;
  begin
    v_actor := coalesce(auth.uid(), new.created_by);
    select m.display_name into v_actor_name
      from public.couple_members m where m.couple_id = new.couple_id and m.user_id = v_actor;
    perform realtime.send(
      jsonb_build_object('op', tg_op, 'couple_id', new.couple_id, 'effective_from', new.effective_from,
                         'contribution_pct', new.contribution_pct, 'split_mode', new.split_mode,
                         'actor_id', v_actor, 'actor_name', v_actor_name),
      'settings_changed', 'couple:' || new.couple_id::text, true);
  exception when others then
    raise warning 'rt_finance_settings_changed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function private.rt_finance_settings_changed() from public, anon, authenticated;

drop trigger if exists trg_couple_finance_settings_realtime on public.couple_finance_settings;
create trigger trg_couple_finance_settings_realtime
  after insert or update on public.couple_finance_settings
  for each row execute function private.rt_finance_settings_changed();

-- DOWN (manual, en este orden; DESTRUCTIVO en los pasos marcados: confirmar antes):
--   drop trigger if exists trg_couple_finance_settings_realtime on public.couple_finance_settings;
--   drop function if exists private.rt_finance_settings_changed();
--   drop view if exists public.v_monthly_shared_paid;
--   revoke update (is_shared) on public.categories from authenticated;
--   -- DESTRUCTIVO (pierde que categorias eran compartidas): alter table public.categories drop column is_shared;
--   drop function if exists public.set_finance_settings(numeric, text);
--   -- DESTRUCTIVO (pierde el historial de aportes y modos): drop table public.couple_finance_settings;
