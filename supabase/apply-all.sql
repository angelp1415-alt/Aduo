-- apply-all.sql: concatenacion ORDENADA de supabase/migrations/*.sql (0100 .. 0700 + 0900), sin cambios.
-- La 0800 (money_integrity) NO esta incluida (pendiente de aprobar); la 0900 no depende de ella. Al aprobar la 0800,
-- insertarla entre la 0700 y la 0900 (o aplicarla aparte: son independientes).
-- Generado por concatenacion; NO editar aqui: editar la migracion y regenerar.
-- Pegar completo en el SQL Editor de Supabase y ejecutar UNA vez (no agregar BEGIN/COMMIT).
-- Si ya aplicaste las migraciones con "supabase db push", NO uses este archivo.
-- Si ya aplicaste 0100..0600 (SQL Editor o CLI), NO pegues este archivo: usa supabase/apply-0700.sql (solo la 0700).
-- Si ya aplicaste 0100..0700 (caso actual), NO pegues este archivo: usa supabase/apply-0900.sql (solo la 0900).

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

-- ============================================================================
-- >>> INICIO 20261126000700_zero_defaults_and_income_adjustments.sql
-- ============================================================================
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

-- <<< FIN 20261126000700_zero_defaults_and_income_adjustments.sql

-- ============================================================================
-- >>> INICIO 20261201000900_realtime_and_member_profile.sql
-- ============================================================================
-- 0900: tiempo real SEGURO entre parejas + perfil pendiente para quien se une con codigo.
-- Se aplica ENCIMA de 0100..0700 (ya aplicadas). NO edita migraciones previas. Idempotente (re-ejecutable).
-- INDEPENDIENTE de la 0800 (money_integrity): no toca vistas ni los CHECK de dinero; puede aplicarse antes o despues.
-- Escrita SIN BD disponible: NO ejecutada todavia.
--
-- Orden interno: 1) profile_completed (columna, guard, grants)  2) create_couple / accept_invitation
--                3) tiempo real: Broadcast desde la BD por canal PRIVADO por pareja + politica en realtime.messages.
--
-- DECISION DE TIEMPO REAL: opcion (b) Broadcast desde la base de datos con canales privados 'couple:<couple_id>'.
--   Se DESCARTA (a) postgres_changes porque:
--   * Los eventos DELETE no pasan por RLS en Realtime y no se pueden filtrar por columna: con un filtro
--     couple_id=eq.X el cliente no puede restringir los DELETE, asi que recibiria ids de borrados de OTRAS parejas
--     (fuga de metadatos/actividad entre parejas). Con REPLICA IDENTITY DEFAULT el 'old' solo trae la PK (no hay
--     couple_id para filtrar); con REPLICA IDENTITY FULL el 'old' lleva TODA la fila (monto, nota, created_by), que
--     justo es lo que no se debe difundir, y aun asi el DELETE no se autoriza por RLS.
--   * postgres_changes difunde la fila completa (note, created_by, ...) y evalua RLS por suscriptor y por evento
--     (una sola hebra; escala peor). No se puede minimizar el payload.
--   * Exige agregar las tablas a la publication supabase_realtime (mas superficie).
--   Con (b) el payload lo arma NUESTRO trigger (solo lo minimo), el topic lo fija la pareja y la autorizacion es una
--   politica RLS sobre realtime.messages que exige private.is_couple_member(<couple_id del topic>).
--   Los clientes NO pueden enviar mensajes (no hay politica INSERT): solo emiten los triggers SECURITY DEFINER.
--
-- Regla A1: las funciones nuevas en 'private' revocan a mano (from public, anon, authenticated) y solo la que la
-- politica necesita (couple_topic_id) se concede a authenticated. Los triggers no necesitan EXECUTE de nadie.
-- Impacto: ALTER TABLE couple_members (tabla minima): ADD COLUMN con DEFAULT constante = sin reescritura (PG11+), lock
-- ACCESS EXCLUSIVE breve. Sin indices nuevos. Sin backfill por lotes (el DEFAULT true rellena las filas existentes).

-- ================================================================ 1) couple_members.profile_completed
-- Filas EXISTENTES => true (se anade con DEFAULT true, que Postgres aplica a las filas actuales sin reescribir);
-- despues el DEFAULT pasa a false: cualquier alta futura es "pendiente" salvo que create_couple la marque true.
-- Re-ejecutable: si la columna ya existe, ADD ... IF NOT EXISTS no hace nada (no vuelve a poner true a nadie) y el
-- SET DEFAULT es idempotente.
alter table public.couple_members
  add column if not exists profile_completed boolean not null default true;
alter table public.couple_members
  alter column profile_completed set default false;

comment on column public.couple_members.profile_completed is
  'false = el miembro entro por codigo y aun debe poner su nombre e ingreso; solo puede pasar de false a true (trigger).';

-- Guard: unica transicion permitida false -> true, y al completar el nombre no puede ser vacio ni 'Pareja'
-- (el valor que accept_invitation pone al entrar). Corre para TODOS los roles (tambien postgres/service_role).
-- No es SECURITY DEFINER (solo mira OLD/NEW); sin EXECUTE para nadie (los triggers no lo necesitan).
create or replace function private.guard_member_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.profile_completed is distinct from old.profile_completed then
    if not (old.profile_completed = false and new.profile_completed = true) then
      raise exception 'invalid_profile_transition' using errcode = 'check_violation',
        hint = 'profile_completed solo puede pasar de false a true';
    end if;
    if new.display_name is null
       or btrim(new.display_name) = ''
       or lower(btrim(new.display_name)) = 'pareja' then
      raise exception 'invalid_name' using errcode = '22023',
        hint = 'Escribe tu nombre antes de completar el perfil';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_member_profile() from public, anon, authenticated;

drop trigger if exists trg_couple_members_profile_guard on public.couple_members;
create trigger trg_couple_members_profile_guard
  before update of profile_completed on public.couple_members
  for each row
  when (old.profile_completed is distinct from new.profile_completed)
  execute function private.guard_member_profile();

-- Grants: 0300 dio UPDATE (display_name, monthly_income). Solo se anade profile_completed. La politica
-- couple_members_update (0300) ya limita a la fila propia (user_id = auth.uid()) en USING y WITH CHECK, y
-- couple_id / user_id / joined_at siguen sin privilegio de UPDATE (no se pueden cambiar ni mover de pareja).
grant update (profile_completed) on public.couple_members to authenticated;

-- ================================================================ 2) create_couple y accept_invitation
-- create_couple: IDENTICO a 0700 (firma, DEFAULT, validaciones, orden de errores) salvo profile_completed = true
-- para el creador (ya puso nombre e ingreso en el formulario).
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

  insert into public.couple_members (couple_id, user_id, display_name, monthly_income, profile_completed)
  values (v_couple, v_uid, v_display, coalesce(p_monthly_income, 0), true);

  perform private.seed_couple_template(v_couple);
  return v_couple;
end;
$$;
revoke all on function public.create_couple(text, text, numeric) from public, anon;
grant execute on function public.create_couple(text, text, numeric) to authenticated;

-- accept_invitation: IDENTICA a 0600 (firma, contrato NULL / too_many_attempts / already_in_couple, limite de 5 fallos
-- por 15 min con advisory lock, consumo atomico used_at, trigger max 2, limpieza de intentos) salvo que el miembro
-- nuevo entra con profile_completed = false (la app lo obliga a poner nombre e ingreso). Contrato de retorno intacto.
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
  insert into public.couple_members (couple_id, user_id, display_name, monthly_income, profile_completed)
  values (v_inv.couple_id, v_uid, 'Pareja', 0, false);

  -- Exito: se limpian los fallos del usuario.
  delete from private.invitation_attempts a where a.user_id = v_uid;

  return v_inv.couple_id;
end;
$$;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

-- ================================================================ 3) tiempo real: Broadcast privado por pareja
-- Topic: 'couple:<couple_id en minusculas>'. Eventos (nombre del evento Broadcast -> payload):
--   expense                  {op, id, couple_id, amount, category_id, category, actor_id, actor_name}
--   income_adjustment        {op, id, couple_id, member_id, kind, amount, label, actor_id, actor_name}
--   member_joined            {op:'INSERT', couple_id, user_id, display_name}
--   member_profile_completed {op:'UPDATE', couple_id, user_id, display_name}
-- op = INSERT | UPDATE | DELETE. NUNCA se envian: note, created_by, spent_on, month, ingresos base, code_hash ni
-- ningun dato de otra pareja (el topic lo fija la fila de la propia pareja).
-- actor = auth.uid() (quien hizo el cambio); si no hay JWT (service_role/admin) cae a created_by.
-- Robustez: un fallo de Realtime (realtime.send ausente, cola llena...) NO debe romper la escritura del usuario:
-- se captura y se emite un WARNING.

-- Helper de la politica: 'couple:<uuid>' -> uuid; NULL si el topic no tiene exactamente esa forma (sin errores de cast
-- => la politica falla cerrado). Debe ser ejecutable por authenticated porque la politica corre con su rol.
create or replace function private.couple_topic_id(p_topic text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
           when p_topic ~ '^couple:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           then substr(p_topic, 8)::uuid
         end;
$$;
revoke all on function private.couple_topic_id(text) from public, anon;
grant execute on function private.couple_topic_id(text) to authenticated;

-- ---------------------------------------------------------------- triggers (SECURITY DEFINER, search_path vacio)
create or replace function private.rt_expense_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.expenses;
  v_actor uuid;
  v_actor_name text;
  v_cat text;
begin
  if tg_op = 'DELETE' then v := old; else v := new; end if;
  begin
    v_actor := coalesce(auth.uid(), v.created_by);
    select m.display_name into v_actor_name
      from public.couple_members m where m.couple_id = v.couple_id and m.user_id = v_actor;
    select c.name into v_cat
      from public.categories c where c.couple_id = v.couple_id and c.id = v.category_id;
    perform realtime.send(
      jsonb_build_object('op', tg_op, 'id', v.id, 'couple_id', v.couple_id, 'amount', v.amount,
                         'category_id', v.category_id, 'category', v_cat,
                         'actor_id', v_actor, 'actor_name', v_actor_name),
      'expense', 'couple:' || v.couple_id::text, true);
  exception when others then
    raise warning 'rt_expense_changed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function private.rt_expense_changed() from public, anon, authenticated;

create or replace function private.rt_income_adjustment_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.income_adjustments;
  v_actor uuid;
  v_actor_name text;
begin
  if tg_op = 'DELETE' then v := old; else v := new; end if;
  begin
    v_actor := coalesce(auth.uid(), v.created_by);
    select m.display_name into v_actor_name
      from public.couple_members m where m.couple_id = v.couple_id and m.user_id = v_actor;
    perform realtime.send(
      jsonb_build_object('op', tg_op, 'id', v.id, 'couple_id', v.couple_id, 'member_id', v.member_id,
                         'kind', v.kind, 'amount', v.amount, 'label', v.label,
                         'actor_id', v_actor, 'actor_name', v_actor_name),
      'income_adjustment', 'couple:' || v.couple_id::text, true);
  exception when others then
    raise warning 'rt_income_adjustment_changed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function private.rt_income_adjustment_changed() from public, anon, authenticated;

-- couple_members: "se unio" (INSERT cuando ya habia otro miembro; el INSERT del creador en create_couple no emite)
-- y "completo su perfil" (UPDATE de profile_completed de false a true).
create or replace function private.rt_member_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'INSERT' then
      if exists (select 1 from public.couple_members m
                  where m.couple_id = new.couple_id and m.user_id <> new.user_id) then
        perform realtime.send(
          jsonb_build_object('op', 'INSERT', 'couple_id', new.couple_id, 'user_id', new.user_id,
                             'display_name', new.display_name),
          'member_joined', 'couple:' || new.couple_id::text, true);
      end if;
    elsif tg_op = 'UPDATE' then
      if old.profile_completed = false and new.profile_completed = true then
        perform realtime.send(
          jsonb_build_object('op', 'UPDATE', 'couple_id', new.couple_id, 'user_id', new.user_id,
                             'display_name', new.display_name),
          'member_profile_completed', 'couple:' || new.couple_id::text, true);
      end if;
    end if;
  exception when others then
    raise warning 'rt_member_changed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function private.rt_member_changed() from public, anon, authenticated;

drop trigger if exists trg_expenses_realtime on public.expenses;
create trigger trg_expenses_realtime
  after insert or update or delete on public.expenses
  for each row execute function private.rt_expense_changed();

drop trigger if exists trg_income_adjustments_realtime on public.income_adjustments;
create trigger trg_income_adjustments_realtime
  after insert or update or delete on public.income_adjustments
  for each row execute function private.rt_income_adjustment_changed();

drop trigger if exists trg_couple_members_realtime on public.couple_members;
create trigger trg_couple_members_realtime
  after insert or update of profile_completed on public.couple_members
  for each row execute function private.rt_member_changed();

-- ---------------------------------------------------------------- autorizacion: politica en realtime.messages
-- Solo SELECT (recibir) para authenticated, solo Broadcast, solo si el topic es 'couple:<id>' de SU pareja.
-- SIN politica INSERT (los clientes no pueden emitir ni suplantar eventos), sin politica para anon.
-- No se hace ALTER TABLE ... ENABLE ROW LEVEL SECURITY: Supabase ya lo activa en realtime.messages (la tabla
-- pertenece a supabase_realtime_admin); verify.sql lo comprueba.
-- Si el proyecto no tiene realtime.messages (Realtime antiguo), se OMITE con un WARNING y verify.sql lo marcara en false.
do $$
begin
  if to_regclass('realtime.messages') is null then
    raise warning '0900: realtime.messages no existe; se omite la politica de Broadcast privado (actualizar Realtime).';
    return;
  end if;

  execute 'drop policy if exists rt_couple_broadcast_select on realtime.messages';
  execute $p$
    create policy rt_couple_broadcast_select on realtime.messages
      for select to authenticated
      using (
        realtime.messages.extension = 'broadcast'
        and (select private.is_couple_member(private.couple_topic_id((select realtime.topic()))))
      )
  $p$;
end $$;

-- DOWN (manual, en este orden):
--   drop policy if exists rt_couple_broadcast_select on realtime.messages;
--   drop trigger if exists trg_expenses_realtime on public.expenses;
--   drop trigger if exists trg_income_adjustments_realtime on public.income_adjustments;
--   drop trigger if exists trg_couple_members_realtime on public.couple_members;
--   drop function if exists private.rt_expense_changed(), private.rt_income_adjustment_changed(),
--                           private.rt_member_changed(), private.couple_topic_id(text);
--   drop trigger if exists trg_couple_members_profile_guard on public.couple_members;
--   drop function if exists private.guard_member_profile();
--   revoke update (profile_completed) on public.couple_members from authenticated;
--   -- reaplicar create_couple de 20261126000700 y accept_invitation de 20261126000600 (sin profile_completed) + revoke/grant;
--   -- DESTRUCTIVO (pierde el flag; confirmar antes): alter table public.couple_members drop column profile_completed;

-- <<< FIN 20261201000900_realtime_and_member_profile.sql
