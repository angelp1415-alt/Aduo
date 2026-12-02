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

