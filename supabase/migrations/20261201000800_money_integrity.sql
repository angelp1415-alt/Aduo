-- 0800: integridad de montos (auditoria-02, hallazgos M-1, M-2 (parte BD) y L-1). Se aplica ENCIMA de 0100..0700. NO edita migraciones
-- previas. Idempotente (re-ejecutable). Escrita SIN BD disponible: NO ejecutada todavia.
--
-- 1) NaN: numeric(12,2) ACEPTA 'NaN' (el typmod no lo rechaza) y en Postgres NaN se ordena POR ENCIMA de todo numero,
--    asi que los CHECK existentes (amount >= 0, amount > 0, monthly_income >= 0, ...) lo dejan pasar. Via PostgREST basta
--    enviar el string "NaN" en un campo numeric. Un NaN en un ajuste o en el ingreso base vuelve NaN el ingreso efectivo y
--    el total de la pareja (sum(...) con un NaN = NaN). Se anade "<> 'NaN'" a TODAS las columnas de dinero escribibles por
--    el cliente (NaN = NaN es true en numeric, asi que el CHECK falla solo para NaN). Infinity ya lo rechaza el typmod.
-- 2) Overflow: v_member_monthly_income castea base + sumar - restar a numeric(12,2). Con un ingreso base de 9,999,999,999.99
--    (maximo admitido por la app y la BD) mas cualquier 'sumar', el cast lanza 22003 "numeric field overflow" y la consulta
--    de la vista falla para TODA la pareja (la pagina /presupuesto lee la vista completa y cae). La pareja no puede borrar
--    los ajustes ajenos (RLS solo el duenio). Se acotan added/subtracted/effective_income y total_income a 9,999,999,999.99
--    con least(); las columnas conservan nombre, orden y tipo (CREATE OR REPLACE VIEW valido; v_monthly_totals depende
--    de v_member_monthly_income y no hay que soltarla).
--
-- Impacto: ALTER TABLE ... ADD CONSTRAINT valida filas existentes con lock ACCESS EXCLUSIVE breve (tablas pequenas).
-- Si alguna fila tuviera NaN, la migracion falla (ver la consulta de diagnostico al final) y no cambia nada.
-- Regla A1: las vistas re-declaran revoke/grant (CREATE OR REPLACE conserva ACL, se re-afirma por claridad).

-- ================================================================ 1) CHECK "no NaN" en columnas de dinero
alter table public.couple_members
  drop constraint if exists ck_couple_members_income_not_nan,
  add constraint ck_couple_members_income_not_nan check (monthly_income <> 'NaN'::numeric);

alter table public.income_adjustments
  drop constraint if exists ck_income_adjustments_amount_not_nan,
  add constraint ck_income_adjustments_amount_not_nan check (amount <> 'NaN'::numeric);

-- Mes de un ajuste dentro del rango que acepta la app (validation.ts monthFirstField: 2000-01..2100-12). Sin esto, via
-- PostgREST un miembro puede crear ajustes en miles de meses (anio 0001..9999) y cada uno anade filas a la vista de TODA
-- la pareja (auditoria-02 M-2: truncado por max-rows de PostgREST).
alter table public.income_adjustments
  drop constraint if exists ck_income_adjustments_month_range,
  add constraint ck_income_adjustments_month_range check (month between date '2000-01-01' and date '2100-12-01');

alter table public.categories
  drop constraint if exists ck_categories_planned_not_nan,
  add constraint ck_categories_planned_not_nan check (planned_amount <> 'NaN'::numeric);

alter table public.expenses
  drop constraint if exists ck_expenses_amount_not_nan,
  add constraint ck_expenses_amount_not_nan check (amount <> 'NaN'::numeric);

alter table public.goals
  drop constraint if exists ck_goals_amounts_not_nan,
  add constraint ck_goals_amounts_not_nan check (
    target_total <> 'NaN'::numeric
    and monthly_contribution <> 'NaN'::numeric
    and accumulated <> 'NaN'::numeric);

alter table public.monthly_snapshots
  drop constraint if exists ck_monthly_snapshots_amounts_not_nan,
  add constraint ck_monthly_snapshots_amounts_not_nan check (
    total_income <> 'NaN'::numeric
    and total_planned <> 'NaN'::numeric
    and total_spent <> 'NaN'::numeric
    and surplus <> 'NaN'::numeric);

-- ================================================================ 2) vistas sin overflow
-- Identica a 0700 salvo least(..., 9999999999.99) en added, subtracted y effective_income.
create or replace view public.v_member_monthly_income
with (security_invoker = true) as
with months as (
  select e.couple_id, date_trunc('month', e.spent_on)::date as month
  from public.expenses e
  group by 1, 2
  union
  select a.couple_id, a.month from public.income_adjustments a
  union
  select c.id, date_trunc('month', current_date)::date from public.couples c
),
adj as (
  select a.couple_id, a.member_id, a.month,
         max(a.amount) filter (where a.kind = 'reemplazar')               as replace_amount,  -- <= 1 fila (indice unico)
         coalesce(sum(a.amount) filter (where a.kind = 'sumar'), 0)       as added,
         coalesce(sum(a.amount) filter (where a.kind = 'restar'), 0)      as subtracted
  from public.income_adjustments a
  group by a.couple_id, a.member_id, a.month
)
select mo.couple_id,
       mo.month,
       m.user_id                                                       as member_id,
       m.display_name,
       m.monthly_income::numeric(12,2)                                 as base_income,
       x.replace_amount::numeric(12,2)                                 as replace_amount,   -- NULL = sin reemplazo
       least(coalesce(x.added, 0), 9999999999.99)::numeric(12,2)       as added,
       least(coalesce(x.subtracted, 0), 9999999999.99)::numeric(12,2)  as subtracted,
       least(greatest(coalesce(x.replace_amount, m.monthly_income)
                      + coalesce(x.added, 0) - coalesce(x.subtracted, 0), 0),
             9999999999.99)::numeric(12,2)                             as effective_income
from months mo
join public.couple_members m on m.couple_id = mo.couple_id
left join adj x on x.couple_id = mo.couple_id and x.member_id = m.user_id and x.month = mo.month;

-- Identica a 0700 salvo least(..., 9999999999.99) en total_income (2 miembros al maximo = 2e10 > numeric(12,2)).
create or replace view public.v_monthly_totals
with (security_invoker = true) as
with income as (
  select v.couple_id, v.month, least(sum(v.effective_income), 9999999999.99)::numeric(12,2) as total_income
  from public.v_member_monthly_income v
  group by v.couple_id, v.month
)
select t.couple_id,
       t.month,
       coalesce(i.total_income, 0)::numeric(12,2)                         as total_income,
       sum(t.planned)::numeric(12,2)                                      as total_planned,
       sum(t.spent)::numeric(12,2)                                        as total_spent,
       (coalesce(i.total_income, 0) - sum(t.planned))::numeric(12,2)      as surplus_planned,
       (coalesce(i.total_income, 0) - sum(t.spent))::numeric(12,2)        as surplus_real
from public.v_monthly_group_totals t
left join income i on i.couple_id = t.couple_id and i.month = t.month
group by t.couple_id, t.month, i.total_income;

revoke all on public.v_member_monthly_income, public.v_monthly_totals from public, anon, authenticated;
grant select on public.v_member_monthly_income, public.v_monthly_totals to authenticated;

-- Diagnostico previo (solo lectura) si la migracion falla por filas NaN existentes:
--   select 'couple_members' t, count(*) from public.couple_members where monthly_income = 'NaN'
--   union all select 'income_adjustments', count(*) from public.income_adjustments where amount = 'NaN'
--   union all select 'categories', count(*) from public.categories where planned_amount = 'NaN'
--   union all select 'expenses', count(*) from public.expenses where amount = 'NaN'
--   union all select 'ajustes fuera de rango', count(*) from public.income_adjustments
--              where month not between date '2000-01-01' and date '2100-12-01';
--
-- DOWN (manual):
--   alter table public.couple_members     drop constraint if exists ck_couple_members_income_not_nan;
--   alter table public.income_adjustments drop constraint if exists ck_income_adjustments_amount_not_nan;
--   alter table public.income_adjustments drop constraint if exists ck_income_adjustments_month_range;
--   alter table public.categories         drop constraint if exists ck_categories_planned_not_nan;
--   alter table public.expenses           drop constraint if exists ck_expenses_amount_not_nan;
--   alter table public.goals              drop constraint if exists ck_goals_amounts_not_nan;
--   alter table public.monthly_snapshots  drop constraint if exists ck_monthly_snapshots_amounts_not_nan;
--   -- vistas: reaplicar las definiciones de v_member_monthly_income y v_monthly_totals de la 0700 (+ revoke/grant).
