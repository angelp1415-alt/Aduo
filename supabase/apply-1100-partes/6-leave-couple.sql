-- ================================================================ 6) leave_couple
-- Sin parametros: la identidad es SOLO auth.uid() (nadie puede salir por otro ni "quitar" a nadie).
-- Efecto: left_at = now() en la fila ACTIVA del usuario y borra las invitaciones PENDIENTES de esa pareja (equivale a caducarlas:
-- un codigo viejo ya no une a un tercero a una pareja huerfana o con otra composicion; el que se queda genera un codigo nuevo.
-- Se borran en vez de poner expires_at = now() porque ck_invitations_expiry exige expires_at > created_at). Las ya usadas no se tocan.
-- Errores: not_authenticated (28000), not_in_couple (P0001: sin fila activa; tambien es el resultado de la 2da llamada de un doble
-- clic o de una llamada concurrente). Permitido con profile_completed = false y al unico miembro activo (pareja huerfana).
-- Concurrencia: bloquea couples FOR UPDATE (mismo orden que create_invitation y el trigger max2) y el UPDATE re-evalua
-- "left_at is null" tras el bloqueo: dos llamadas simultaneas => una sale, la otra not_in_couple. Riesgo residual (ver REVISION A4):
-- un accept_invitation simultaneo sobre una invitacion de esa pareja puede cruzar locks y abortar una de las dos (40P01); reintentar.
create or replace function public.leave_couple()
returns void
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

  select m.couple_id into v_couple
    from public.couple_members m where m.user_id = v_uid and m.left_at is null;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  perform 1 from public.couples c where c.id = v_couple for update;  -- serializa con invitar/unirse/otra salida

  update public.couple_members m
     set left_at = now()
   where m.couple_id = v_couple and m.user_id = v_uid and m.left_at is null;
  if not found then
    raise exception 'not_in_couple' using errcode = 'P0001';   -- otra transaccion salio primero
  end if;

  delete from public.invitations i where i.couple_id = v_couple and i.used_at is null;
end;
$$;
revoke all on function public.leave_couple() from public, anon;
grant execute on function public.leave_couple() to authenticated;

