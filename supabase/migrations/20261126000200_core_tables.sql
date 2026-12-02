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
