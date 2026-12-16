-- 2000 (v0.7.0): metas de ahorro con aportes. ENCIMA de 0100..1900. Idempotente. ASCII.
--
-- Cambios (aditivos; la tabla goals existia sin uso en la app):
--  * goals.target_date (fecha limite opcional) y goals.is_paused. goals.accumulated YA NO se usa: el ahorro es la SUMA de
--    goal_contributions; se retira el UPDATE de esa columna a los clientes para que no haya dos fuentes de verdad.
--  * UNIQUE (couple_id, id) en goals para la FK compuesta por pareja.
--  * goal_contributions: cada aporte (monto > 0, fecha, nota, quien aporto). RLS por pareja (private.is_couple_member), FK compuestas
--    por pareja (goal y aportante de LA MISMA pareja) y GRANT minimo: se pueden crear, ver, borrar y corregir monto/fecha/nota.
-- Sin backfill (no hay metas en produccion). No toca RLS ni grants de otras tablas.

alter table public.goals add column if not exists target_date date;
alter table public.goals add column if not exists is_paused boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'uq_goals_couple_id') then
    alter table public.goals add constraint uq_goals_couple_id unique (couple_id, id);
  end if;
end $$;

revoke update (accumulated) on public.goals from authenticated;
grant update (target_date, is_paused) on public.goals to authenticated;

create table if not exists public.goal_contributions (
  id              uuid primary key default gen_random_uuid(),
  couple_id       uuid not null references public.couples (id) on delete cascade,
  goal_id         uuid not null,
  amount          numeric(12,2) not null,
  contributed_on  date not null,
  note            text,
  contributed_by  uuid not null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint fk_contrib_goal foreign key (couple_id, goal_id)
    references public.goals (couple_id, id) on delete cascade,
  constraint fk_contrib_member foreign key (couple_id, contributed_by)
    references public.couple_members (couple_id, user_id) on delete restrict,
  constraint ck_contrib_amount check (amount > 0 and amount <> 'NaN'::numeric),
  constraint ck_contrib_note_len check (note is null or char_length(note) <= 200)
);
create index if not exists idx_contrib_goal on public.goal_contributions (couple_id, goal_id, contributed_on desc);

drop trigger if exists trg_contrib_updated_at on public.goal_contributions;
create trigger trg_contrib_updated_at before update on public.goal_contributions
  for each row execute function private.set_updated_at();

alter table public.goal_contributions enable row level security;
grant select, insert, delete on public.goal_contributions to authenticated;
grant update (amount, contributed_on, note) on public.goal_contributions to authenticated;

drop policy if exists contrib_select on public.goal_contributions;
create policy contrib_select on public.goal_contributions for select to authenticated
  using ((select private.is_couple_member(couple_id)));
drop policy if exists contrib_insert on public.goal_contributions;
create policy contrib_insert on public.goal_contributions for insert to authenticated
  with check ((select private.is_couple_member(couple_id)) and contributed_by = (select auth.uid()));
drop policy if exists contrib_update on public.goal_contributions;
create policy contrib_update on public.goal_contributions for update to authenticated
  using ((select private.is_couple_member(couple_id)))
  with check ((select private.is_couple_member(couple_id)));
drop policy if exists contrib_delete on public.goal_contributions;
create policy contrib_delete on public.goal_contributions for delete to authenticated
  using ((select private.is_couple_member(couple_id)));

notify pgrst, 'reload schema';
