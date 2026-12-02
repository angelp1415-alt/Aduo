-- ================================================================ 7) v_member_monthly_income: ingreso del que salio
-- Igual a la de 0800 (con least(..., 9999999999.99)) salvo la condicion del join con couple_members: un miembro con left_at solo
-- aparece en meses ANTERIORES a date_trunc('month', left_at). Mismas columnas, orden y tipos (CREATE OR REPLACE valido).
-- security_invoker: lo ve quien sea miembro ACTIVO de la pareja (RLS); el que salio no ve nada.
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
join public.couple_members m
  on m.couple_id = mo.couple_id
 and (m.left_at is null or mo.month < date_trunc('month', m.left_at)::date)
left join adj x on x.couple_id = mo.couple_id and x.member_id = m.user_id and x.month = mo.month;

revoke all on public.v_member_monthly_income from public, anon, authenticated;
grant select on public.v_member_monthly_income to authenticated;

