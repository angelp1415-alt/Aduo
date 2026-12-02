-- ================================================================ 3) is_couple_member: solo miembros ACTIVOS
-- Toda la RLS (y la politica de realtime.messages) depende de este helper: al salir, el acceso se corta en todas partes.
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
      and m.left_at is null
  );
$$;
revoke all on function private.is_couple_member(uuid) from public, anon;
grant execute on function private.is_couple_member(uuid) to authenticated;

