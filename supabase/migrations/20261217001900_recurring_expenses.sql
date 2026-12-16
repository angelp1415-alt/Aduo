-- 1900 (v0.6.0): gastos recurrentes ("fijos"). ENCIMA de 0100..1800. Idempotente. ASCII.
--
-- Modelo (sin cron ni jobs): el gasto fijo guarda la PLANTILLA (categoria, pagador, monto, dia del mes). La app calcula que
-- vencimientos faltan y la persona los CONFIRMA (se crea el gasto real, opcionalmente con otro monto) o los OMITE.
-- Cada vencimiento (fijo + mes) se resuelve UNA sola vez: PK (recurring_id, due_month). Si dos personas confirman a la vez, una
-- gana y la otra recibe un error claro (23505): nunca hay gastos duplicados.
--
-- Seguridad: mismo patron que el resto (RLS por pareja con private.is_couple_member, FK compuestas por pareja, GRANT de columnas
-- minimo). confirm_recurring/skip_recurring son SECURITY INVOKER: corren con los permisos y la RLS de quien llama (no hay
-- escalada), y crean el gasto + el vencimiento en UNA transaccion. Aditiva: no toca tablas ni politicas existentes.

create table if not exists public.recurring_expenses (
  id            uuid primary key default gen_random_uuid(),
  couple_id     uuid not null references public.couples (id) on delete cascade,
  category_id   uuid not null,
  paid_by       uuid not null,
  amount        numeric(12,2) not null,
  day_of_month  smallint not null,
  note          text,
  start_month   date not null,
  is_active     boolean not null default true,
  created_by    uuid not null default auth.uid() references auth.users (id) on delete restrict,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint uq_recurring_couple_id unique (couple_id, id),
  constraint fk_recurring_category foreign key (couple_id, category_id)
    references public.categories (couple_id, id) on delete cascade,
  constraint fk_recurring_paid_by foreign key (couple_id, paid_by)
    references public.couple_members (couple_id, user_id) on delete restrict,
  constraint ck_recurring_amount_positive check (amount > 0),
  constraint ck_recurring_day check (day_of_month between 1 and 31),
  constraint ck_recurring_note_len check (note is null or char_length(note) <= 500),
  constraint ck_recurring_start_month check (start_month = date_trunc('month', start_month)::date)
);
create index if not exists idx_recurring_couple on public.recurring_expenses (couple_id, is_active);

create table if not exists public.recurring_occurrences (
  recurring_id  uuid not null,
  couple_id     uuid not null,
  due_month     date not null,
  status        text not null,
  expense_id    uuid references public.expenses (id) on delete set null,
  resolved_by   uuid not null default auth.uid() references auth.users (id) on delete restrict,
  resolved_at   timestamptz not null default now(),
  primary key (recurring_id, due_month),
  constraint fk_occurrence_recurring foreign key (couple_id, recurring_id)
    references public.recurring_expenses (couple_id, id) on delete cascade,
  constraint ck_occurrence_status check (status in ('confirmed', 'skipped')),
  constraint ck_occurrence_month check (due_month = date_trunc('month', due_month)::date)
);

drop trigger if exists trg_recurring_updated_at on public.recurring_expenses;
create trigger trg_recurring_updated_at before update on public.recurring_expenses
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- RLS y grants (menor privilegio)
alter table public.recurring_expenses enable row level security;
alter table public.recurring_occurrences enable row level security;

grant select, insert, delete on public.recurring_expenses to authenticated;
grant update (category_id, paid_by, amount, day_of_month, note, is_active) on public.recurring_expenses to authenticated;
grant select, insert on public.recurring_occurrences to authenticated;

drop policy if exists recurring_select on public.recurring_expenses;
create policy recurring_select on public.recurring_expenses for select to authenticated
  using ((select private.is_couple_member(couple_id)));
drop policy if exists recurring_insert on public.recurring_expenses;
create policy recurring_insert on public.recurring_expenses for insert to authenticated
  with check ((select private.is_couple_member(couple_id)) and created_by = (select auth.uid()));
drop policy if exists recurring_update on public.recurring_expenses;
create policy recurring_update on public.recurring_expenses for update to authenticated
  using ((select private.is_couple_member(couple_id)))
  with check ((select private.is_couple_member(couple_id)));
drop policy if exists recurring_delete on public.recurring_expenses;
create policy recurring_delete on public.recurring_expenses for delete to authenticated
  using ((select private.is_couple_member(couple_id)));

drop policy if exists occurrences_select on public.recurring_occurrences;
create policy occurrences_select on public.recurring_occurrences for select to authenticated
  using ((select private.is_couple_member(couple_id)));
drop policy if exists occurrences_insert on public.recurring_occurrences;
create policy occurrences_insert on public.recurring_occurrences for insert to authenticated
  with check ((select private.is_couple_member(couple_id)) and resolved_by = (select auth.uid()));

-- ---------------------------------------------------------------- confirmar / omitir un vencimiento
-- SECURITY INVOKER: usa la RLS de quien llama. El gasto y el vencimiento se crean juntos o no se crea nada.
create or replace function public.confirm_recurring(
  p_recurring_id uuid,
  p_due_month    date,
  p_spent_on     date,
  p_amount       numeric default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.recurring_expenses%rowtype;
  v_expense uuid;
begin
  select * into r from public.recurring_expenses where id = p_recurring_id;   -- RLS: solo de mi pareja
  if not found then
    raise exception 'recurring_not_found' using errcode = 'P0002';
  end if;
  if p_due_month is null or p_due_month <> date_trunc('month', p_due_month)::date then
    raise exception 'invalid_month' using errcode = '22023';
  end if;
  if p_amount is not null and p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  insert into public.expenses (couple_id, category_id, paid_by, amount, spent_on, note)
  values (r.couple_id, r.category_id, r.paid_by, coalesce(p_amount, r.amount), p_spent_on, r.note)
  returning id into v_expense;

  -- PK (recurring_id, due_month): si ya estaba resuelto, 23505 y se deshace tambien el gasto.
  insert into public.recurring_occurrences (recurring_id, couple_id, due_month, status, expense_id)
  values (r.id, r.couple_id, p_due_month, 'confirmed', v_expense);

  return v_expense;
end $$;

create or replace function public.skip_recurring(p_recurring_id uuid, p_due_month date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.recurring_expenses%rowtype;
begin
  select * into r from public.recurring_expenses where id = p_recurring_id;
  if not found then
    raise exception 'recurring_not_found' using errcode = 'P0002';
  end if;
  if p_due_month is null or p_due_month <> date_trunc('month', p_due_month)::date then
    raise exception 'invalid_month' using errcode = '22023';
  end if;
  insert into public.recurring_occurrences (recurring_id, couple_id, due_month, status)
  values (r.id, r.couple_id, p_due_month, 'skipped');
end $$;

revoke all on function public.confirm_recurring(uuid, date, date, numeric) from public, anon;
revoke all on function public.skip_recurring(uuid, date) from public, anon;
grant execute on function public.confirm_recurring(uuid, date, date, numeric) to authenticated;
grant execute on function public.skip_recurring(uuid, date) to authenticated;

notify pgrst, 'reload schema';
