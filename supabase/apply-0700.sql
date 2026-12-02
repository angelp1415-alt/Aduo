-- 0700: todo en CERO (sin montos por defecto) + ajustes de ingreso por mes.
-- Se aplica ENCIMA de 0100..0600 (ya aplicadas). NO edita migraciones previas. Idempotente (re-ejecutable).
-- Orden interno: 1) plantilla en cero  2) create_couple sin nombres inventados  3) tabla income_adjustments
--                4) vista v_member_monthly_income  5) v_monthly_group_totals / v_monthly_totals con ingreso efectivo.
--
-- Impacto: BD sin parejas ni datos; tabla nueva vacia; CREATE OR REPLACE de funciones y vistas (sin reescritura de
-- tablas). Ningun indice sobre tablas con filas => sin CONCURRENTLY (el SQL Editor/CLI corre en transaccion).
-- Sin backfill: no hay datos que migrar. Las parejas que existieran ANTES conservarian los montos sembrados con la
-- plantilla vieja (la plantilla es "on conflict do nothing", nunca pisa datos del usuario).
--
-- Regla A1 (REVISION): toda funcion/tabla/vista nueva revoca a mano (from public, anon) y concede explicito.

-- ================================================================ 1) plantilla: montos en 0
-- Misma firma que 0400. Grupos y NOMBRES de categorias iguales; planned_amount = 0 en todas.
-- Se conserva la frecuencia (Cumpleanos y Navidad 'anual'). Idempotente: no duplica ni pisa montos existentes.
create or replace function private.seed_couple_template(p_couple_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.budget_groups (couple_id, name, kind, sort_order) values
    (p_couple_id, 'Fijos',     'fijo',     1),
    (p_couple_id, 'Variables', 'variable', 2),
    (p_couple_id, 'Hijo(a)',   'hijo',     3)
  on conflict (couple_id, name) do nothing;

  insert into public.categories (couple_id, group_id, name, planned_amount, frequency, sort_order)
  select p_couple_id, g.id, t.cat, 0::numeric(12,2), t.freq, t.ord
  from (values
    ('Fijos',     'Apartamento',         'mensual', 1),
    ('Fijos',     'Luz',                 'mensual', 2),
    ('Fijos',     'Internet casa',       'mensual', 3),
    ('Fijos',     'Internet celulares',  'mensual', 4),
    ('Variables', 'Alimentación',        'mensual', 1),
    ('Variables', 'Transporte',          'mensual', 2),
    ('Variables', 'Salud/imprevistos',   'mensual', 3),
    ('Variables', 'Diversión',           'mensual', 4),
    ('Variables', 'Ahorro/metas',        'mensual', 5),
    ('Hijo(a)',   'Educación',           'mensual', 1),  -- unica: sin "Escuela"
    ('Hijo(a)',   'Merienda',            'mensual', 2),
    ('Hijo(a)',   'Ahorro futuro',       'mensual', 3),
    ('Hijo(a)',   'Cumpleaños',          'anual',   4),
    ('Hijo(a)',   'Navidad',             'anual',   5)
  ) as t(grp, cat, freq, ord)
  join public.budget_groups g on g.couple_id = p_couple_id and g.name = t.grp
  on conflict (couple_id, lower(btrim(name))) do nothing;
end;
$$;
revoke all on function private.seed_couple_template(uuid) from public, anon, authenticated;

-- ================================================================ 2) create_couple: sin nombres inventados
-- FIRMA IDENTICA a 0400: (text, text, numeric) returns uuid. Postgres NO permite quitar los DEFAULT de parametros con
-- CREATE OR REPLACE (error 42P13); quitarlos exige DROP FUNCTION + CREATE (cambia database.types.ts: args opcionales ->
-- requeridos y rompe tests que llaman create_couple('x')). Se conservan los DEFAULT del parametro (la app siempre
-- envia los 3 valores) pero ya NO se inventan 'Nuestra pareja' / 'Yo': un nombre vacio/nulo lanza 'invalid_name'.
-- Orden de validaciones: auth -> already_in_couple -> invalid_name (los tests existentes siguen dando el mismo error).
-- p_monthly_income NULL => 0 (cero, no un valor inventado). Negativo => check_violation de ck_couple_members_income.
create or replace function public.create_couple(
  p_name           text    default 'Nuestra pareja',
  p_display_name   text    default 'Yo',
  p_monthly_income numeric default 0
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
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;
  if v_name is null or v_display is null then
    raise exception 'invalid_name' using errcode = '22023',
      hint = 'El nombre de la pareja y tu nombre son obligatorios';
  end if;

  insert into public.couples (name, created_by)
  values (v_name, v_uid)
  returning id into v_couple;

  insert into public.couple_members (couple_id, user_id, display_name, monthly_income)
  values (v_couple, v_uid, v_display, coalesce(p_monthly_income, 0));

  perform private.seed_couple_template(v_couple);
  return v_couple;
end;
$$;
revoke all on function public.create_couple(text, text, numeric) from public, anon;
grant execute on function public.create_couple(text, text, numeric) to authenticated;

-- ================================================================ 3) income_adjustments
-- Ajustes de ingreso de UN miembro en UN mes. member_id = couple_members.user_id (FK compuesta con couple_id).
--   sumar      : + amount al ingreso del mes
--   restar     : - amount
--   reemplazar : sustituye el ingreso base del mes por amount (maximo 1 por miembro y mes)
-- amount SIN default (el usuario lo introduce siempre). Meses pasados editables (sin restriccion por fecha).
create table if not exists public.income_adjustments (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples (id) on delete cascade,
  member_id   uuid not null,
  month       date not null,
  kind        text not null,
  amount      numeric(12,2) not null,
  label       text not null,
  note        text,
  created_by  uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint fk_income_adjustments_member foreign key (couple_id, member_id)
    references public.couple_members (couple_id, user_id) on delete cascade,
  constraint ck_income_adjustments_month_first check (extract(day from month) = 1),
  constraint ck_income_adjustments_kind check (kind in ('sumar', 'restar', 'reemplazar')),
  constraint ck_income_adjustments_amount_nonneg check (amount >= 0),
  constraint ck_income_adjustments_label_len check (char_length(btrim(label)) between 1 and 80),
  constraint ck_income_adjustments_note_len check (note is null or char_length(note) <= 500)
);

-- Un unico 'reemplazar' por miembro y mes.
create unique index if not exists uq_income_adjustments_replace_month
  on public.income_adjustments (couple_id, member_id, month) where kind = 'reemplazar';
-- Lecturas de la vista (por pareja y mes) y soporte de la FK compuesta (couple_id, member_id).
create index if not exists idx_income_adjustments_couple_month
  on public.income_adjustments (couple_id, month);
create index if not exists idx_income_adjustments_member_month
  on public.income_adjustments (couple_id, member_id, month);
-- FK hacia auth.users (regla DBA: indexar FKs; evita seq scan al borrar un usuario).
create index if not exists idx_income_adjustments_created_by
  on public.income_adjustments (created_by);

drop trigger if exists trg_income_adjustments_updated_at on public.income_adjustments;
create trigger trg_income_adjustments_updated_at
  before update on public.income_adjustments
  for each row execute function private.set_updated_at();

-- Grants: solo authenticated. couple_id, member_id, created_by, id y timestamps NO son actualizables
-- (couple_id inmutable por privilegio de columna, igual que en el resto de tablas).
revoke all on public.income_adjustments from public, anon, authenticated;
grant select, insert, delete on public.income_adjustments to authenticated;
grant update (month, kind, amount, label, note) on public.income_adjustments to authenticated;

alter table public.income_adjustments enable row level security;

-- Politicas separadas por operacion. La pareja lee todo; cada miembro escribe SOLO sus ajustes
-- (member_id = su user_id). INSERT exige ademas created_by = auth.uid() (no suplantable).
drop policy if exists income_adjustments_select on public.income_adjustments;
drop policy if exists income_adjustments_insert on public.income_adjustments;
drop policy if exists income_adjustments_update on public.income_adjustments;
drop policy if exists income_adjustments_delete on public.income_adjustments;

create policy income_adjustments_select on public.income_adjustments for select to authenticated
  using ((select private.is_couple_member(couple_id)));
create policy income_adjustments_insert on public.income_adjustments for insert to authenticated
  with check ((select private.is_couple_member(couple_id))
              and member_id = (select auth.uid())
              and created_by = (select auth.uid()));
create policy income_adjustments_update on public.income_adjustments for update to authenticated
  using ((select private.is_couple_member(couple_id)) and member_id = (select auth.uid()))
  with check ((select private.is_couple_member(couple_id)) and member_id = (select auth.uid()));
create policy income_adjustments_delete on public.income_adjustments for delete to authenticated
  using ((select private.is_couple_member(couple_id)) and member_id = (select auth.uid()));

-- ================================================================ 4) v_member_monthly_income
-- Ingreso efectivo por miembro y mes:
--   base      = couple_members.monthly_income (UN solo valor vigente, no historico; ver LIMITACION)
--   si hay 'reemplazar' ese mes: base := su monto
--   efectivo  = greatest(base + sum(sumar) - sum(restar), 0)      (nunca negativo)
-- Meses: con gastos + con ajustes + mes actual (mismo criterio que v_monthly_group_totals).
-- security_invoker => RLS del que consulta (couple_members, expenses, income_adjustments, couples).
-- LIMITACION: sin snapshot, cambiar couple_members.monthly_income cambia el ingreso base de TODOS los meses que no
-- tengan un 'reemplazar'. Para congelar un mes pasado hay que registrar un 'reemplazar' en ese mes (lo puede hacer la app).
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
       coalesce(x.added, 0)::numeric(12,2)                             as added,
       coalesce(x.subtracted, 0)::numeric(12,2)                        as subtracted,
       greatest(coalesce(x.replace_amount, m.monthly_income)
                + coalesce(x.added, 0) - coalesce(x.subtracted, 0), 0)::numeric(12,2) as effective_income
from months mo
join public.couple_members m on m.couple_id = mo.couple_id
left join adj x on x.couple_id = mo.couple_id and x.member_id = m.user_id and x.month = mo.month;

revoke all on public.v_member_monthly_income from public, anon, authenticated;
grant select on public.v_member_monthly_income to authenticated;

-- ================================================================ 5) vistas de totales con ingreso efectivo
-- CREATE OR REPLACE: mismas columnas, mismo orden y tipos que 0500 (no se anaden columnas).
-- v_monthly_group_totals: unico cambio = el conjunto de meses incluye meses con ajustes de ingreso.
--   pct_used: NULL cuando planned = 0 (sin plan no hay porcentaje; sin division por cero). Con todo en cero, pct_used
--   es NULL en todas las filas; "remaining" negativo indica gasto sin plan. La app debe tratar NULL como "sin plan".
create or replace view public.v_monthly_group_totals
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

-- v_monthly_totals: total_income = suma del ingreso EFECTIVO de los miembros ese mes (ya no el ingreso base fijo).
-- Sin parejas con datos: total_income = 0, sin divisiones. surplus_* pueden ser negativos (ingreso - plan/gasto).
create or replace view public.v_monthly_totals
with (security_invoker = true) as
with income as (
  select v.couple_id, v.month, sum(v.effective_income)::numeric(12,2) as total_income
  from public.v_member_monthly_income v
  group by v.couple_id, v.month
)
select t.couple_id,
       t.month,
       coalesce(i.total_income, 0)::numeric(12,2)                         as total_income,
       sum(t.planned)::numeric(12,2)                                      as total_planned,
       sum(t.spent)::numeric(12,2)                                        as total_spent,
       (coalesce(i.total_income, 0) - sum(t.planned))::numeric(12,2)      as surplus_planned,  -- ingreso - plan
       (coalesce(i.total_income, 0) - sum(t.spent))::numeric(12,2)        as surplus_real      -- ingreso - gasto real
from public.v_monthly_group_totals t
left join income i on i.couple_id = t.couple_id and i.month = t.month
group by t.couple_id, t.month, i.total_income;

revoke all on public.v_monthly_group_totals, public.v_monthly_totals from public, anon, authenticated;
grant select on public.v_monthly_group_totals, public.v_monthly_totals to authenticated;

-- DOWN (manual; el orden importa):
--   -- a) volver a las vistas de 0500 (v_monthly_totals ya no depende de v_member_monthly_income):
--   --    reaplicar las dos definiciones "create or replace view" de 20261126000500_views.sql y su grant select.
--   -- b) drop view public.v_member_monthly_income;
--   -- c) DESTRUCTIVO (pierde los ajustes de ingreso; confirmar antes): drop table public.income_adjustments;
--   -- d) reaplicar private.seed_couple_template y public.create_couple de 20261126000400_rpc_functions.sql
--   --    (montos de plantilla originales y fallbacks 'Nuestra pareja'/'Yo'), mas sus revoke/grant.
