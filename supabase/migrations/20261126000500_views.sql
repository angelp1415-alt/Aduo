-- 0500: vistas de totales. security_invoker = true => se aplica RLS del usuario que consulta
-- (la vista nunca filtra datos de otra pareja). Idempotente (CREATE OR REPLACE).
--
-- Semantica:
--   planned = suma de categories.monthly_amount activas (anuales ya prorrateadas /12)
--   spent   = suma de expenses del mes (gasto real, incluye pagos anuales cuando ocurren)
--   remaining = planned - spent (por grupo)
--   Meses = meses con gastos + mes actual (el plan es constante mes a mes).

create or replace view public.v_monthly_group_totals
with (security_invoker = true) as
with months as (
  select e.couple_id, date_trunc('month', e.spent_on)::date as month
  from public.expenses e
  group by 1, 2
  union
  select c.id, date_trunc('month', current_date)::date from public.couples c
),
planned as (
  select g.couple_id, g.id as group_id, g.name as group_name, g.kind, g.sort_order,
         coalesce(sum(c.monthly_amount) filter (where c.is_active), 0)::numeric(12,2) as planned
  from public.budget_groups g
  left join public.categories c on c.couple_id = g.couple_id and c.group_id = g.id
  group by g.couple_id, g.id, g.name, g.kind, g.sort_order
),
actual as (
  select e.couple_id, c.group_id, date_trunc('month', e.spent_on)::date as month,
         sum(e.amount)::numeric(12,2) as spent
  from public.expenses e
  join public.categories c on c.couple_id = e.couple_id and c.id = e.category_id
  group by 1, 2, 3
)
select m.couple_id,
       m.month,
       p.group_id,
       p.group_name,
       p.kind,
       p.planned,
       coalesce(a.spent, 0)::numeric(12,2)               as spent,
       (p.planned - coalesce(a.spent, 0))::numeric(12,2) as remaining,
       case when p.planned > 0
            then round(coalesce(a.spent, 0) * 100 / p.planned, 1) end as pct_used
from months m
join planned p on p.couple_id = m.couple_id
left join actual a on a.couple_id = m.couple_id and a.group_id = p.group_id and a.month = m.month;

create or replace view public.v_monthly_totals
with (security_invoker = true) as
with income as (
  select couple_id, sum(monthly_income)::numeric(12,2) as total_income
  from public.couple_members group by couple_id
)
select t.couple_id,
       t.month,
       coalesce(i.total_income, 0)::numeric(12,2)                         as total_income,
       sum(t.planned)::numeric(12,2)                                      as total_planned,
       sum(t.spent)::numeric(12,2)                                        as total_spent,
       (coalesce(i.total_income, 0) - sum(t.planned))::numeric(12,2)      as surplus_planned,  -- ingreso - plan
       (coalesce(i.total_income, 0) - sum(t.spent))::numeric(12,2)        as surplus_real      -- ingreso - gasto real
from public.v_monthly_group_totals t
left join income i on i.couple_id = t.couple_id
group by t.couple_id, t.month, i.total_income;

revoke all on public.v_monthly_group_totals, public.v_monthly_totals from public, anon;
grant select on public.v_monthly_group_totals, public.v_monthly_totals to authenticated;

-- DOWN (manual): drop view public.v_monthly_totals; drop view public.v_monthly_group_totals;
