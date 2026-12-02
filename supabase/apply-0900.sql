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
