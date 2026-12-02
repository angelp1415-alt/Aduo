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
