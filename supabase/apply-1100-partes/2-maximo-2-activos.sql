-- ================================================================ 2) maximo 2 miembros ACTIVOS
-- Antes: before insert, cuenta todas las filas. Ahora: before insert OR update of left_at (la reactivacion tambien ocupa un
-- lugar), cuenta solo ACTIVOS y excluye la propia fila. Serializa con couples FOR UPDATE como antes.
create or replace function private.enforce_max_two_members()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.left_at is not null then
    return new;   -- una fila inactiva no ocupa lugar
  end if;
  -- Serializa inserciones/reactivaciones concurrentes de la misma pareja.
  perform 1 from public.couples where id = new.couple_id for update;
  if (select count(*) from public.couple_members m
       where m.couple_id = new.couple_id and m.left_at is null and m.user_id <> new.user_id) >= 2 then
    raise exception 'couple_full' using errcode = 'check_violation',
      hint = 'Una pareja admite maximo 2 miembros activos';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_couple_members_max2 on public.couple_members;
create trigger trg_couple_members_max2
  before insert or update of left_at on public.couple_members
  for each row when (new.left_at is null)
  execute function private.enforce_max_two_members();

