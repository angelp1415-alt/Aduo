-- ================================================================ 8) tiempo real: member_left (y reingreso)
-- Mismo sistema que 0900 (topic 'couple:<couple_id>', Broadcast privado, realtime.send desde un trigger SECURITY DEFINER).
--   member_left   {op:'UPDATE', couple_id, user_id, display_name}   cuando left_at pasa de NULL a NO NULL
--   member_joined {op:'UPDATE', couple_id, user_id, display_name}   cuando left_at pasa de NO NULL a NULL (reingreso; el alta
--                                                                    nueva sigue emitiendo member_joined con op 'INSERT', 0900)
-- Un fallo de Realtime se captura (WARNING) y NO revierte la salida. Sin EXECUTE para clientes (regla A1).
create or replace function private.rt_member_presence_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if old.left_at is null and new.left_at is not null then
      perform realtime.send(
        jsonb_build_object('op', 'UPDATE', 'couple_id', new.couple_id, 'user_id', new.user_id,
                           'display_name', new.display_name),
        'member_left', 'couple:' || new.couple_id::text, true);
    elsif old.left_at is not null and new.left_at is null then
      perform realtime.send(
        jsonb_build_object('op', 'UPDATE', 'couple_id', new.couple_id, 'user_id', new.user_id,
                           'display_name', new.display_name),
        'member_joined', 'couple:' || new.couple_id::text, true);
    end if;
  exception when others then
    raise warning 'rt_member_presence_changed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function private.rt_member_presence_changed() from public, anon, authenticated;

drop trigger if exists trg_couple_members_left_realtime on public.couple_members;
create trigger trg_couple_members_left_realtime
  after update of left_at on public.couple_members
  for each row
  when (old.left_at is distinct from new.left_at)
  execute function private.rt_member_presence_changed();

-- DOWN (manual, en este orden; DESTRUCTIVO en el ultimo paso: confirmar antes):
--   drop trigger if exists trg_couple_members_left_realtime on public.couple_members;
--   drop function if exists private.rt_member_presence_changed();
--   drop function if exists public.leave_couple();
--   -- vista: reaplicar v_member_monthly_income de 20261201000800_money_integrity.sql (+ revoke/grant)
--   -- funciones: reaplicar create_couple y accept_invitation de 20261201000900, create_invitation de 20261126000400,
--   --            private.is_couple_member de 20261126000300, private.guard_member_profile de 20261202001000 y
--   --            private.enforce_max_two_members + trg_couple_members_max2 de 20261126000200 (before insert) (+ revoke/grant)
--   -- ANTES de recrear el unique global: NO debe haber usuarios con mas de una fila (si alguien salio y entro a otra, fallara):
--   --   select user_id, count(*) from public.couple_members group by 1 having count(*) > 1;
--   drop index if exists public.uq_couple_members_active_user;
--   alter table public.couple_members add constraint uq_couple_members_user unique (user_id);
--   -- DESTRUCTIVO (pierde quien salio y cuando): alter table public.couple_members drop column left_at;
