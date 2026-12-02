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

