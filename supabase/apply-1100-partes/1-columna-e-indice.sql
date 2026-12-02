-- 1100: "salir de la pareja" (caso A) con SALIDA SUAVE (soft-leave). Se aplica ENCIMA de 0100..1000 (todas dadas por aplicadas).
-- NO edita migraciones previas. Idempotente (re-ejecutable). Escrita SIN BD disponible: NO ejecutada todavia.
--
-- DECISION DE PRODUCTO (caso A): cada persona puede salirse de SU pareja. NO existe "quitar a la otra persona" ni "borrar la
-- pareja". La fila de couple_members NO se borra: expenses.paid_by / income_adjustments.member_id tienen FK compuesta a
-- couple_members (couple_id, user_id) ON DELETE RESTRICT/CASCADE, y el historial (quien pago cada gasto) debe conservarse.
-- En su lugar se marca couple_members.left_at = now() (NULL = miembro ACTIVO).
--   * Quien se queda conserva TODO (gastos, categorias, metas, ajustes) y puede invitar a otra persona con un codigo NUEVO.
--   * Quien se va queda libre para crear otra pareja o unirse a otra (ya no cuenta como miembro: indice unico parcial).
--   * Si el unico miembro activo sale, la pareja queda "huerfana": 0 miembros activos, sin acceso para NADIE (RLS), con todos
--     sus datos intactos. Nadie puede unirse a ella (las invitaciones pendientes se borran al salir y nadie activo puede crear
--     otra). El borrado definitivo de una pareja huerfana seria un "caso C" futuro (no implementado aqui).
--   * Reingreso a la MISMA pareja (con una invitacion nueva): se REACTIVA la fila (left_at = NULL, profile_completed = false),
--     no se inserta otra (la PK/unique (couple_id, user_id) que necesitan las FKs compuestas se conserva). display_name y
--     monthly_income NO se tocan (cambiarlos reescribiria el ingreso de sus meses pasados: la app prellena el perfil).
--
-- Orden: 1) columna, indice unico parcial, trigger de max 2 ACTIVOS  2) is_couple_member solo activos  3) guard de perfil
--        (permite el reingreso)  4) create_couple / create_invitation / accept_invitation solo activos (+ reactivacion)
--        5) leave_couple  6) v_member_monthly_income (ingreso del que salio solo en meses ANTERIORES)  7) evento realtime.
--
-- REGLA DE INGRESO (vista): un miembro con left_at cuenta su ingreso efectivo SOLO en meses anteriores a
--   date_trunc('month', left_at). Del mes de su salida en adelante su fila desaparece de v_member_monthly_income (no solo
--   efectivo 0: tampoco se expone su base_income) y por tanto v_monthly_totals.total_income suma solo a quien sigue. El mes de
--   salida queda sin su ingreso. v_monthly_totals y v_monthly_group_totals NO se redefinen: v_monthly_totals lee la vista de
--   ingreso, y los gastos (v_monthly_group_totals) del que salio se conservan en todos los meses. Meses = TimeZone de la sesion
--   (UTC en Supabase), igual que current_date en las demas vistas.
--   LIMITE CONOCIDO (no cubierto por esta migracion): quien se queda sigue pudiendo LEER, por la tabla, couple_members.monthly_income
--   (ingreso base vigente) del que salio y sus filas de income_adjustments (RLS por pareja activa). La vista ya no los usa para
--   meses posteriores, pero la columna sigue legible. Cerrarlo = decision de producto (ver REVISION G).
--
-- Impacto: ALTER TABLE couple_members (tabla minima): ADD COLUMN sin default (sin reescritura), CREATE UNIQUE INDEX (lock breve de
-- escritura; sin CONCURRENTLY porque el SQL Editor/CLI corre en transaccion y la tabla tiene una fila por persona), DROP CONSTRAINT.
-- Sin backfill (todas las filas = activas). CREATE OR REPLACE de funciones y vista. Regla A1: toda funcion nueva/redefinida en
-- public re-emite revoke ... from public, anon + grant execute to authenticated; las de private no dan EXECUTE a clientes.

-- ================================================================ 1) left_at + indice unico parcial
alter table public.couple_members add column if not exists left_at timestamptz;
comment on column public.couple_members.left_at is
  'NULL = miembro activo. Se fija SOLO con public.leave_couple() (los clientes no tienen UPDATE); no se borra la fila para conservar paid_by.';

-- Un usuario = UNA pareja ACTIVA. Se crea el indice parcial ANTES de soltar el unique de 0200 (nunca hay ventana sin unicidad).
-- La unicidad (couple_id, user_id) = pk_couple_members NO se toca (destino de las FKs compuestas).
create unique index if not exists uq_couple_members_active_user
  on public.couple_members (user_id) where left_at is null;
alter table public.couple_members drop constraint if exists uq_couple_members_user;

