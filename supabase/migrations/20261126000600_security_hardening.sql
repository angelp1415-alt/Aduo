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
