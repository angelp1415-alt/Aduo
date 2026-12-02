-- apply-all.sql: concatenacion ORDENADA de supabase/migrations/*.sql (0100 .. 0600), sin cambios.
-- Generado por concatenacion; NO editar aqui: editar la migracion y regenerar.
-- Pegar completo en el SQL Editor de Supabase y ejecutar UNA vez (no agregar BEGIN/COMMIT).
-- Si ya aplicaste las migraciones con "supabase db push", NO uses este archivo.

-- ============================================================================
-- >>> INICIO 20261126000100_extensions_and_utils.sql
-- ============================================================================
-- 0100: extensiones, schema privado y utilidades comunes.
-- Idempotente. Impacto: sin locks relevantes (BD vacia).

create extension if not exists pgcrypto with schema extensions;

-- Schema privado: funciones helper NO expuestas por PostgREST (no esta en "exposed schemas").
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- Trigger generico updated_at.
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- DOWN (manual): drop function private.set_updated_at(); drop schema private;

-- <<< FIN 20261126000100_extensions_and_utils.sql

-- ============================================================================
-- >>> INICIO 20261126000200_core_tables.sql
-- ============================================================================
-- 0200: tablas del dominio. Idempotente (IF NOT EXISTS). Moneda DOP, numeric(12,2).
-- Aislamiento: toda tabla hija lleva couple_id y las FKs son COMPUESTAS (couple_id, x_id)
-- para que una fila nunca pueda referenciar datos de otra pareja (defensa IDOR a nivel de datos).

-- ---------------------------------------------------------------- couples
create table if not exists public.couples (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default 'Nuestra pareja',
  currency    char(3) not null default 'DOP',
  created_by  uuid not null references auth.users (id) on delete restrict,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint ck_couples_name_len check (char_length(btrim(name)) between 1 and 80),
  constraint ck_couples_currency check (currency = 'DOP')
);

-- ---------------------------------------------------------------- couple_members
-- Un usuario pertenece a UNA sola pareja (uq_couple_members_user). Maximo 2 miembros (trigger).
create table if not exists public.couple_members (
  couple_id       uuid not null references public.couples (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  display_name    text not null default 'Yo',
  monthly_income  numeric(12,2) not null default 0,
  joined_at       timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint pk_couple_members primary key (couple_id, user_id),
  constraint uq_couple_members_user unique (user_id),
  constraint ck_couple_members_income check (monthly_income >= 0),
  constraint ck_couple_members_name_len check (char_length(btrim(display_name)) between 1 and 60)
);

create or replace function private.enforce_max_two_members()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Serializa inserciones concurrentes de la misma pareja.
  perform 1 from public.couples where id = new.couple_id for update;
  if (select count(*) from public.couple_members where couple_id = new.couple_id) >= 2 then
    raise exception 'couple_full' using errcode = 'check_violation',
      hint = 'Una pareja admite maximo 2 miembros';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_couple_members_max2 on public.couple_members;
create trigger trg_couple_members_max2
  before insert on public.couple_members
  for each row execute function private.enforce_max_two_members();

-- ---------------------------------------------------------------- budget_groups
create table if not exists public.budget_groups (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples (id) on delete cascade,
  name        text not null,
  kind        text not null,
  sort_order  smallint not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint ck_budget_groups_kind check (kind in ('fijo', 'variable', 'hijo')),
  constraint ck_budget_groups_name_len check (char_length(btrim(name)) between 1 and 60),
  constraint uq_budget_groups_couple_name unique (couple_id, name),
  constraint uq_budget_groups_couple_id unique (couple_id, id)   -- destino de FKs compuestas
);

-- ---------------------------------------------------------------- categories
create table if not exists public.categories (
  id              uuid primary key default gen_random_uuid(),
  couple_id       uuid not null references public.couples (id) on delete cascade,
  group_id        uuid not null,
  name            text not null,
  planned_amount  numeric(12,2) not null default 0,
  frequency       text not null default 'mensual',
  -- Monto mensual efectivo: anuales se prorratean /12.
  monthly_amount  numeric(12,2) generated always as (
                    case when frequency = 'anual' then round(planned_amount / 12, 2)
                         else planned_amount end
                  ) stored,
  is_active       boolean not null default true,
  sort_order      smallint not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint fk_categories_group foreign key (couple_id, group_id)
    references public.budget_groups (couple_id, id) on delete cascade,
  constraint ck_categories_planned_nonneg check (planned_amount >= 0),
  constraint ck_categories_frequency check (frequency in ('mensual', 'anual')),
  constraint ck_categories_name_len check (char_length(btrim(name)) between 1 and 60),
  constraint uq_categories_couple_id unique (couple_id, id)
);
-- Evita duplicados tipo "Educacion"/"educacion" dentro de la pareja.
create unique index if not exists uq_categories_couple_name_ci
  on public.categories (couple_id, lower(btrim(name)));
create index if not exists idx_categories_group on public.categories (couple_id, group_id);

-- ---------------------------------------------------------------- expenses
create table if not exists public.expenses (
  id           uuid primary key default gen_random_uuid(),
  couple_id    uuid not null references public.couples (id) on delete cascade,
  category_id  uuid not null,
  paid_by      uuid not null,
  amount       numeric(12,2) not null,
  spent_on     date not null default current_date,
  note         text,
  created_by   uuid not null default auth.uid() references auth.users (id) on delete restrict,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint fk_expenses_category foreign key (couple_id, category_id)
    references public.categories (couple_id, id) on delete restrict,
  constraint fk_expenses_paid_by foreign key (couple_id, paid_by)
    references public.couple_members (couple_id, user_id) on delete restrict,
  constraint ck_expenses_amount_positive check (amount > 0),
  constraint ck_expenses_note_len check (note is null or char_length(note) <= 500)
);
create index if not exists idx_expenses_couple_date on public.expenses (couple_id, spent_on desc);
create index if not exists idx_expenses_category on public.expenses (couple_id, category_id);
create index if not exists idx_expenses_paid_by on public.expenses (couple_id, paid_by);

-- ---------------------------------------------------------------- goals
create table if not exists public.goals (
  id                    uuid primary key default gen_random_uuid(),
  couple_id             uuid not null references public.couples (id) on delete cascade,
  name                  text not null,
  target_total          numeric(12,2) not null,
  monthly_contribution  numeric(12,2) not null default 0,
  accumulated           numeric(12,2) not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint ck_goals_target_positive check (target_total > 0),
  constraint ck_goals_contribution_nonneg check (monthly_contribution >= 0),
  constraint ck_goals_accumulated_nonneg check (accumulated >= 0),
  constraint ck_goals_name_len check (char_length(btrim(name)) between 1 and 80)
);
create index if not exists idx_goals_couple on public.goals (couple_id);

-- ---------------------------------------------------------------- monthly_snapshots
create table if not exists public.monthly_snapshots (
  id             uuid primary key default gen_random_uuid(),
  couple_id      uuid not null references public.couples (id) on delete cascade,
  month          date not null,
  total_income   numeric(12,2) not null default 0,
  total_planned  numeric(12,2) not null default 0,
  total_spent    numeric(12,2) not null default 0,
  surplus        numeric(12,2) not null default 0,   -- puede ser negativo
  details        jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  constraint ck_monthly_snapshots_month_first check (month = date_trunc('month', month)::date),
  constraint ck_monthly_snapshots_nonneg check (total_income >= 0 and total_planned >= 0 and total_spent >= 0),
  constraint uq_monthly_snapshots_couple_month unique (couple_id, month)
);

-- ---------------------------------------------------------------- invitations
-- Se guarda solo el HASH sha256 del codigo; el codigo en claro se devuelve una vez en create_invitation.
create table if not exists public.invitations (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples (id) on delete cascade,
  code_hash   text not null,
  created_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     uuid references auth.users (id) on delete set null,
  constraint uq_invitations_code_hash unique (code_hash),
  constraint ck_invitations_expiry check (expires_at > created_at),
  constraint ck_invitations_single_use check (used_by is null or used_at is not null)
);
create index if not exists idx_invitations_couple on public.invitations (couple_id);

-- ---------------------------------------------------------------- triggers updated_at
do $$
declare t text;
begin
  foreach t in array array['couples','couple_members','budget_groups','categories','expenses','goals']
  loop
    execute format('drop trigger if exists trg_%1$s_updated_at on public.%1$I', t);
    execute format('create trigger trg_%1$s_updated_at before update on public.%1$I
                    for each row execute function private.set_updated_at()', t);
  end loop;
end $$;

-- DOWN (manual, DESTRUCTIVO - requiere confirmacion):
--   drop table public.invitations, public.monthly_snapshots, public.goals, public.expenses,
--              public.categories, public.budget_groups, public.couple_members, public.couples cascade;
--   drop function private.enforce_max_two_members();

-- <<< FIN 20261126000200_core_tables.sql

-- ============================================================================
-- >>> INICIO 20261126000300_rls_and_grants.sql
-- ============================================================================
-- 0300: helper de pertenencia, GRANTs minimos y RLS en TODAS las tablas. Idempotente.
-- Modelo: sin acceso anonimo; authenticated solo ve/modifica filas de SU pareja.
-- couples/couple_members/invitations: INSERT y DELETE solo por RPC SECURITY DEFINER (sin politica = denegado).

-- ---------------------------------------------------------------- helper
create or replace function private.is_couple_member(p_couple_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.couple_members m
    where m.couple_id = p_couple_id
      and m.user_id = (select auth.uid())
  );
$$;
revoke all on function private.is_couple_member(uuid) from public, anon;
grant execute on function private.is_couple_member(uuid) to authenticated;

-- ---------------------------------------------------------------- grants (menor privilegio)
revoke all on all tables in schema public from anon, public;
revoke all on all tables in schema public from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon, public;

grant select on public.couples to authenticated;
grant update (name) on public.couples to authenticated;

grant select on public.couple_members to authenticated;
grant update (display_name, monthly_income) on public.couple_members to authenticated;

grant select, insert, delete on public.budget_groups to authenticated;
grant update (name, kind, sort_order) on public.budget_groups to authenticated;

grant select, insert, delete on public.categories to authenticated;
grant update (group_id, name, planned_amount, frequency, is_active, sort_order) on public.categories to authenticated;

grant select, insert, delete on public.expenses to authenticated;
grant update (category_id, paid_by, amount, spent_on, note) on public.expenses to authenticated;

grant select, insert, delete on public.goals to authenticated;
grant update (name, target_total, monthly_contribution, accumulated) on public.goals to authenticated;

grant select, insert on public.monthly_snapshots to authenticated;
grant update (total_income, total_planned, total_spent, surplus, details) on public.monthly_snapshots to authenticated;

-- invitations: lectura sin code_hash; escritura solo via RPC.
grant select (id, couple_id, created_by, created_at, expires_at, used_at, used_by)
  on public.invitations to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.couples           enable row level security;
alter table public.couple_members    enable row level security;
alter table public.budget_groups     enable row level security;
alter table public.categories        enable row level security;
alter table public.expenses          enable row level security;
alter table public.goals             enable row level security;
alter table public.monthly_snapshots enable row level security;
alter table public.invitations       enable row level security;


-- Limpieza idempotente de politicas previas.
do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('couples','couple_members','budget_groups','categories',
                        'expenses','goals','monthly_snapshots','invitations')
  loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- couples ---------------------------------------------------------
create policy couples_select on public.couples for select to authenticated
  using ((select private.is_couple_member(id)));
create policy couples_update on public.couples for update to authenticated
  using ((select private.is_couple_member(id)))
  with check ((select private.is_couple_member(id)));

-- couple_members: ve a ambos miembros; solo edita su propia fila ----
create policy couple_members_select on public.couple_members for select to authenticated
  using ((select private.is_couple_member(couple_id)));
create policy couple_members_update on public.couple_members for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_couple_member(couple_id)))
  with check (user_id = (select auth.uid()) and (select private.is_couple_member(couple_id)));

-- budget_groups ---------------------------------------------------
create policy budget_groups_select on public.budget_groups for select to authenticated
  using ((select private.is_couple_member(couple_id)));
create policy budget_groups_insert on public.budget_groups for insert to authenticated
  with check ((select private.is_couple_member(couple_id)));
create policy budget_groups_update on public.budget_groups for update to authenticated
  using ((select private.is_couple_member(couple_id)))
  with check ((select private.is_couple_member(couple_id)));
create policy budget_groups_delete on public.budget_groups for delete to authenticated
  using ((select private.is_couple_member(couple_id)));

-- categories ------------------------------------------------------
create policy categories_select on public.categories for select to authenticated
  using ((select private.is_couple_member(couple_id)));
create policy categories_insert on public.categories for insert to authenticated
  with check ((select private.is_couple_member(couple_id)));
create policy categories_update on public.categories for update to authenticated
  using ((select private.is_couple_member(couple_id)))
  with check ((select private.is_couple_member(couple_id)));
create policy categories_delete on public.categories for delete to authenticated
  using ((select private.is_couple_member(couple_id)));

-- expenses (created_by debe ser quien inserta) -----------------------
create policy expenses_select on public.expenses for select to authenticated
  using ((select private.is_couple_member(couple_id)));
create policy expenses_insert on public.expenses for insert to authenticated
  with check ((select private.is_couple_member(couple_id)) and created_by = (select auth.uid()));
create policy expenses_update on public.expenses for update to authenticated
  using ((select private.is_couple_member(couple_id)))
  with check ((select private.is_couple_member(couple_id)));
create policy expenses_delete on public.expenses for delete to authenticated
  using ((select private.is_couple_member(couple_id)));

-- goals -----------------------------------------------------------
create policy goals_select on public.goals for select to authenticated
  using ((select private.is_couple_member(couple_id)));
create policy goals_insert on public.goals for insert to authenticated
  with check ((select private.is_couple_member(couple_id)));
create policy goals_update on public.goals for update to authenticated
  using ((select private.is_couple_member(couple_id)))
  with check ((select private.is_couple_member(couple_id)));
create policy goals_delete on public.goals for delete to authenticated
  using ((select private.is_couple_member(couple_id)));

-- monthly_snapshots (sin DELETE: historico) -------------------------
create policy monthly_snapshots_select on public.monthly_snapshots for select to authenticated
  using ((select private.is_couple_member(couple_id)));
create policy monthly_snapshots_insert on public.monthly_snapshots for insert to authenticated
  with check ((select private.is_couple_member(couple_id)));
create policy monthly_snapshots_update on public.monthly_snapshots for update to authenticated
  using ((select private.is_couple_member(couple_id)))
  with check ((select private.is_couple_member(couple_id)));

-- invitations: solo lectura para miembros; escritura via RPC ----------
create policy invitations_select on public.invitations for select to authenticated
  using ((select private.is_couple_member(couple_id)));

-- DOWN (manual): drop policies (ver pg_policies), alter table ... disable row level security,
--   drop function private.is_couple_member(uuid);

-- <<< FIN 20261126000300_rls_and_grants.sql

-- ============================================================================
-- >>> INICIO 20261126000400_rpc_functions.sql
-- ============================================================================
-- 0400: plantilla sembrada + RPC atomicas (create_couple, create_invitation, accept_invitation).
-- Todas SECURITY DEFINER con search_path fijo (''), identidad SOLO via auth.uid() (nunca parametro).
-- Cada RPC corre en una unica transaccion: o todo o nada.

-- ---------------------------------------------------------------- plantilla (privada, idempotente)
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
  select p_couple_id, g.id, t.cat, t.amount, t.freq, t.ord
  from (values
    ('Fijos',     'Apartamento',         15000.00, 'mensual', 1),
    ('Fijos',     'Luz',                  2800.00, 'mensual', 2),
    ('Fijos',     'Internet casa',        2000.00, 'mensual', 3),
    ('Fijos',     'Internet celulares',   2000.00, 'mensual', 4),
    ('Variables', 'Alimentación',        10000.00, 'mensual', 1),
    ('Variables', 'Transporte',           6000.00, 'mensual', 2),
    ('Variables', 'Salud/imprevistos',    4000.00, 'mensual', 3),
    ('Variables', 'Diversión',            3000.00, 'mensual', 4),
    ('Variables', 'Ahorro/metas',         5200.00, 'mensual', 5),
    ('Hijo(a)',   'Educación',            6000.00, 'mensual', 1),  -- unica: sin "Escuela"
    ('Hijo(a)',   'Merienda',             2000.00, 'mensual', 2),
    ('Hijo(a)',   'Ahorro futuro',        2000.00, 'mensual', 3),
    ('Hijo(a)',   'Cumpleaños',           5000.00, 'anual',   4),
    ('Hijo(a)',   'Navidad',              2000.00, 'anual',   5)
  ) as t(grp, cat, amount, freq, ord)
  join public.budget_groups g on g.couple_id = p_couple_id and g.name = t.grp
  on conflict (couple_id, lower(btrim(name))) do nothing;
end;
$$;
revoke all on function private.seed_couple_template(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- create_couple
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
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;

  insert into public.couples (name, created_by)
  values (coalesce(nullif(btrim(p_name), ''), 'Nuestra pareja'), v_uid)
  returning id into v_couple;

  insert into public.couple_members (couple_id, user_id, display_name, monthly_income)
  values (v_couple, v_uid, coalesce(nullif(btrim(p_display_name), ''), 'Yo'),
          coalesce(p_monthly_income, 0));

  perform private.seed_couple_template(v_couple);
  return v_couple;
end;
$$;

-- ---------------------------------------------------------------- create_invitation
-- Devuelve el codigo en claro UNA sola vez (en BD solo queda el hash). Invalida invitaciones pendientes previas.
create or replace function public.create_invitation(p_ttl_hours integer default 48)
returns table (code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_couple uuid;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 32 simbolos, sin 0/O/1/I
  v_bytes bytea;
  v_code text := '';
  v_exp timestamptz;
  i int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_ttl_hours is null or p_ttl_hours < 1 or p_ttl_hours > 168 then
    raise exception 'invalid_ttl' using errcode = '22023', hint = 'p_ttl_hours entre 1 y 168';
  end if;

  select m.couple_id into v_couple from public.couple_members m where m.user_id = v_uid;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  perform 1 from public.couples where id = v_couple for update;  -- serializa
  if (select count(*) from public.couple_members where couple_id = v_couple) >= 2 then
    raise exception 'couple_full' using errcode = 'P0001';
  end if;

  delete from public.invitations i where i.couple_id = v_couple and i.used_at is null;

  v_bytes := extensions.gen_random_bytes(10);
  for i in 0..9 loop
    -- 256 es multiplo de 32: sin sesgo de modulo
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  v_exp := now() + make_interval(hours => p_ttl_hours);

  insert into public.invitations (couple_id, code_hash, created_by, expires_at)
  values (v_couple, encode(extensions.digest(v_code, 'sha256'), 'hex'), v_uid, v_exp);

  return query select v_code, v_exp;
end;
$$;

-- ---------------------------------------------------------------- accept_invitation
-- Un solo uso garantizado por UPDATE ... WHERE used_at IS NULL (atomico) dentro de la misma tx.
-- Error uniforme para codigo inexistente/expirado/usado (no filtra informacion).
create or replace function public.accept_invitation(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_inv public.invitations;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_code is null or char_length(p_code) > 64 then
    raise exception 'invalid_or_expired_invitation' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;

  v_hash := encode(extensions.digest(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');

  -- Consumo atomico: solo una transaccion puede marcar used_at.
  update public.invitations i
     set used_at = now(), used_by = v_uid
   where i.code_hash = v_hash
     and i.used_at is null
     and i.expires_at > now()
  returning * into v_inv;

  if v_inv.id is null then
    raise exception 'invalid_or_expired_invitation' using errcode = 'P0001';
  end if;

  -- Si la pareja ya esta llena, el trigger lanza check_violation y TODO (incl. used_at) hace rollback.
  insert into public.couple_members (couple_id, user_id, display_name, monthly_income)
  values (v_inv.couple_id, v_uid, 'Pareja', 0);

  return v_inv.couple_id;
end;
$$;

-- ---------------------------------------------------------------- permisos de ejecucion
revoke all on function public.create_couple(text, text, numeric) from public, anon;
revoke all on function public.create_invitation(integer)        from public, anon;
revoke all on function public.accept_invitation(text)           from public, anon;
grant execute on function public.create_couple(text, text, numeric) to authenticated;
grant execute on function public.create_invitation(integer)        to authenticated;
grant execute on function public.accept_invitation(text)           to authenticated;

-- DOWN (manual): drop function public.accept_invitation(text); drop function public.create_invitation(integer);
--   drop function public.create_couple(text, text, numeric); drop function private.seed_couple_template(uuid);

-- <<< FIN 20261126000400_rpc_functions.sql

-- ============================================================================
-- >>> INICIO 20261126000500_views.sql
-- ============================================================================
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

-- <<< FIN 20261126000500_views.sql

-- ============================================================================
-- >>> INICIO 20261126000600_security_hardening.sql
-- ============================================================================
-- 0600: endurecimiento de seguridad (auditoria docs/seguridad/auditoria-01.md). Idempotente.
-- NO edita migraciones previas; solo agrega/reemplaza objetos.
--   1) Vistas: menor privilegio real (Supabase concede ALL a authenticated por default privileges).
--   2) Default privileges: objetos FUTUROS en public no reciben privilegios automaticos de authenticated.
--   3) accept_invitation: limite de intentos fallidos por usuario (anti fuerza bruta via PostgREST).
-- Impacto: BD pequena, sin locks relevantes.
-- CAMBIO DE CONTRATO: accept_invitation devuelve NULL (en vez de lanzar
-- 'invalid_or_expired_invitation') para que el intento fallido quede registrado: si lanzara,
-- el INSERT del intento se revertiria junto con la transaccion. Nuevo error: 'too_many_attempts'.

-- ---------------------------------------------------------------- 1) vistas: solo SELECT
-- 0500 hizo "grant select" pero no revoco lo heredado por default privileges (INSERT/UPDATE/DELETE/
-- TRUNCATE/REFERENCES/TRIGGER). Las vistas no son auto-actualizables, pero se deja el minimo explicito.
revoke all on public.v_monthly_group_totals, public.v_monthly_totals from public, anon, authenticated;
grant select on public.v_monthly_group_totals, public.v_monthly_totals to authenticated;

-- ---------------------------------------------------------------- 2) default privileges
-- Aplica a objetos creados en adelante por el rol que ejecuta las migraciones (postgres).
-- Consecuencia: cada tabla/vista/funcion nueva necesita GRANT explicito (y RLS) para ser usable.
alter default privileges in schema public revoke all on tables    from authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from authenticated;

-- ---------------------------------------------------------------- 3) intentos de invitacion
create table if not exists private.invitation_attempts (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  attempted_at  timestamptz not null default now()
);
create index if not exists idx_invitation_attempts_user_time
  on private.invitation_attempts (user_id, attempted_at desc);

-- Nadie fuera de las funciones SECURITY DEFINER toca esta tabla.
alter table private.invitation_attempts enable row level security;
revoke all on private.invitation_attempts from public, anon, authenticated;

-- Limite: 5 intentos fallidos por usuario en 15 minutos.
-- Con 32^10 (~1.1e15) combinaciones y TTL <= 168 h, cada cuenta puede probar como mucho ~3.4k
-- codigos durante la vida de una invitacion; la fuerza bruta deja de ser practica salvo con
-- miles de cuentas (acotado ademas por los rate limits de registro de Supabase Auth).
create or replace function public.accept_invitation(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_inv public.invitations;
  v_recent int;
  c_max_failures constant int := 5;
  c_window constant interval := interval '15 minutes';
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- Serializa los intentos del MISMO usuario: evita esquivar el limite con requests en paralelo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('accept_invitation:' || v_uid::text, 0));

  select count(*) into v_recent
    from private.invitation_attempts a
   where a.user_id = v_uid
     and a.attempted_at > now() - c_window;
  if v_recent >= c_max_failures then
    raise exception 'too_many_attempts' using errcode = 'P0001',
      hint = 'Demasiados intentos fallidos; espera unos minutos';
  end if;

  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'already_in_couple' using errcode = 'P0001';
  end if;

  if p_code is not null and char_length(p_code) <= 64 then
    v_hash := encode(extensions.digest(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');

    -- Consumo atomico: solo una transaccion puede marcar used_at.
    update public.invitations i
       set used_at = now(), used_by = v_uid
     where i.code_hash = v_hash
       and i.used_at is null
       and i.expires_at > now()
    returning * into v_inv;
  end if;

  if v_inv.id is null then
    -- Fallo uniforme (inexistente/usado/expirado/malformado). Se REGISTRA y se devuelve NULL
    -- sin lanzar, para que el registro sobreviva al commit. Limpieza de filas viejas del usuario.
    delete from private.invitation_attempts a
     where a.user_id = v_uid and a.attempted_at < now() - interval '1 day';
    insert into private.invitation_attempts (user_id) values (v_uid);
    return null;
  end if;

  -- Si la pareja ya esta llena, el trigger lanza check_violation y TODO (incl. used_at) hace rollback.
  insert into public.couple_members (couple_id, user_id, display_name, monthly_income)
  values (v_inv.couple_id, v_uid, 'Pareja', 0);

  -- Exito: se limpian los fallos del usuario.
  delete from private.invitation_attempts a where a.user_id = v_uid;

  return v_inv.couple_id;
end;
$$;

revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

-- DOWN (manual): volver a aplicar la definicion de accept_invitation de 0400;
--   drop table private.invitation_attempts;
--   alter default privileges in schema public grant all on tables to authenticated;  (y sequences/functions)

-- <<< FIN 20261126000600_security_hardening.sql
