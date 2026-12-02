-- 1100: "salir de la pareja" (caso A) con SALIDA SUAVE (soft-leave). Se aplica ENCIMA de 0100..1000 (todas dadas por aplicadas).
-- NO edita migraciones previas. Idempotente (re-ejecutable). Escrita SIN BD disponible: NO ejecutada todavia.
--
-- DECISION DE PRODUCTO (caso A): cada persona puede salirse de SU pareja. NO existe "quitar a la otra persona" ni "borrar la
-- pareja". La fila de couple_members NO se borra: expenses.paid_by / income_adjustments.member_id tienen FK compuesta a
-- couple_members (couple_id, user_id) ON DELETE RESTRICT/CASCADE, y el historial (quien pago cada gasto) debe conservarse.
-- En su lugar se marca couple_members.left_at = now() (NULL = miembro ACTIVO).
--   * Quien se queda conserva TODO (gastos, categorias, metas, ajustes) y puede invitar a otra persona con un codigo NUEVO.
--   * Quien se va queda libre para crear otra pareja o unirse a otra (ya no cuenta como miembro: indice unico parcial).
--   * Si el unico miembro activo sale, la pareja queda "huerfana": 0 miembros activos, sin acceso para NADIE (RLS), con todos
--     sus datos intactos. Nadie puede unirse a ella (las invitaciones pendientes se borran al salir y nadie activo puede crear
--     otra). El borrado definitivo de una pareja huerfana seria un "caso C" futuro (no implementado aqui).
--   * Reingreso a la MISMA pareja (con una invitacion nueva): se REACTIVA la fila (left_at = NULL, profile_completed = false),
--     no se inserta otra (la PK/unique (couple_id, user_id) que necesitan las FKs compuestas se conserva). display_name y
--     monthly_income NO se tocan (cambiarlos reescribiria el ingreso de sus meses pasados: la app prellena el perfil).
--
-- Orden: 1) columna, indice unico parcial, trigger de max 2 ACTIVOS  2) is_couple_member solo activos  3) guard de perfil
--        (permite el reingreso)  4) create_couple / create_invitation / accept_invitation solo activos (+ reactivacion)
--        5) leave_couple  6) v_member_monthly_income (ingreso del que salio solo en meses ANTERIORES)  7) evento realtime.
--
-- REGLA DE INGRESO (vista): un miembro con left_at cuenta su ingreso efectivo SOLO en meses anteriores a
--   date_trunc('month', left_at). Del mes de su salida en adelante su fila desaparece de v_member_monthly_income (no solo
--   efectivo 0: tampoco se expone su base_income) y por tanto v_monthly_totals.total_income suma solo a quien sigue. El mes de
--   salida queda sin su ingreso. v_monthly_totals y v_monthly_group_totals NO se redefinen: v_monthly_totals lee la vista de
--   ingreso, y los gastos (v_monthly_group_totals) del que salio se conservan en todos los meses. Meses = TimeZone de la sesion
--   (UTC en Supabase), igual que current_date en las demas vistas.
--   LIMITE CONOCIDO (no cubierto por esta migracion): quien se queda sigue pudiendo LEER, por la tabla, couple_members.monthly_income
--   (ingreso base vigente) del que salio y sus filas de income_adjustments (RLS por pareja activa). La vista ya no los usa para
--   meses posteriores, pero la columna sigue legible. Cerrarlo = decision de producto (ver REVISION G).
--
-- Impacto: ALTER TABLE couple_members (tabla minima): ADD COLUMN sin default (sin reescritura), CREATE UNIQUE INDEX (lock breve de
-- escritura; sin CONCURRENTLY porque el SQL Editor/CLI corre en transaccion y la tabla tiene una fila por persona), DROP CONSTRAINT.
-- Sin backfill (todas las filas = activas). CREATE OR REPLACE de funciones y vista. Regla A1: toda funcion nueva/redefinida en
-- public re-emite revoke ... from public, anon + grant execute to authenticated; las de private no dan EXECUTE a clientes.

-- ================================================================ 1) left_at + indice unico parcial
alter table public.couple_members add column if not exists left_at timestamptz;
comment on column public.couple_members.left_at is
  'NULL = miembro activo. Se fija SOLO con public.leave_couple() (los clientes no tienen UPDATE); no se borra la fila para conservar paid_by.';

-- Un usuario = UNA pareja ACTIVA. Se crea el indice parcial ANTES de soltar el unique de 0200 (nunca hay ventana sin unicidad).
-- La unicidad (couple_id, user_id) = pk_couple_members NO se toca (destino de las FKs compuestas).
create unique index if not exists uq_couple_members_active_user
  on public.couple_members (user_id) where left_at is null;
alter table public.couple_members drop constraint if exists uq_couple_members_user;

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

-- ================================================================ 4) guard de perfil: permite el reingreso
-- Copia de la version de 1000 (normalizacion Unicode intacta) + UNA excepcion al inicio: el reingreso (left_at NOT NULL -> NULL
-- con profile_completed = false). Sin ella, la reactivacion (true -> false) lanzaria invalid_profile_transition. Solo las RPC
-- SECURITY DEFINER pueden cambiar left_at; un cliente (left_at no cambia) sigue sin poder volver a false.
create or replace function private.guard_member_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Mismo conjunto que String.prototype.trim (sin U+FEFF, que se quita antes como ancho cero).
  c_ws constant text := '[ \t\n\v\f\r   -     　]';
  v_norm text;
begin
  -- 1100: reingreso (accept_invitation reactiva la fila: left_at NOT NULL -> NULL y profile_completed -> false).
  if old.left_at is not null and new.left_at is null and new.profile_completed = false then
    return new;
  end if;
  if new.profile_completed is distinct from old.profile_completed then
    if not (old.profile_completed = false and new.profile_completed = true) then
      raise exception 'invalid_profile_transition' using errcode = 'check_violation',
        hint = 'profile_completed solo puede pasar de false a true';
    end if;
  end if;

  -- Validar el nombre al completar el perfil o al renombrar un perfil ya completo.
  if new.profile_completed = true
     and (new.profile_completed is distinct from old.profile_completed
          or new.display_name is distinct from old.display_name) then
    -- Normalizacion espejo de normalizeNameForCheck: NFKC, ancho cero (U+200B-U+200D, U+2060, U+FEFF), espacios Unicode.
    v_norm := lower(
                regexp_replace(
                  regexp_replace(normalize(coalesce(new.display_name, ''), NFKC), '[​-‍⁠﻿]', '', 'g'),
                  '^' || c_ws || '+|' || c_ws || '+$', '', 'g'));
    if v_norm = '' or v_norm = 'pareja' then
      raise exception 'invalid_name' using errcode = '22023',
        hint = 'Escribe tu nombre: no puede quedar vacio ni ser «Pareja»';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_member_profile() from public, anon, authenticated;

-- ================================================================ 5) RPC que dependen de "miembro" => solo activos
-- create_couple: IDENTICA a 0900 salvo que already_in_couple mira solo filas activas (quien salio puede crear otra pareja).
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
  if exists (select 1 from public.couple_members where user_id = v_uid and left_at is null) then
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

-- create_invitation: IDENTICA a 0400 salvo que la pareja del usuario y el limite de 2 consideran solo miembros ACTIVOS.
-- (Sin el filtro, "select ... into" podria tomar la fila de una pareja de la que ya salio.) Quien salio => not_in_couple.
create or replace function public.create_invitation(p_ttl_hours integer default 48)
returns table (code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_couple uuid;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 32 simbolos, sin 0/O/1/I
  v_bytes bytea;
  v_code text := '';
  v_exp timestamptz;
  i int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_ttl_hours is null or p_ttl_hours < 1 or p_ttl_hours > 168 then
    raise exception 'invalid_ttl' using errcode = '22023', hint = 'p_ttl_hours entre 1 y 168';
  end if;

  select m.couple_id into v_couple
    from public.couple_members m where m.user_id = v_uid and m.left_at is null;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  perform 1 from public.couples where id = v_couple for update;  -- serializa
  if (select count(*) from public.couple_members m2 where m2.couple_id = v_couple and m2.left_at is null) >= 2 then
    raise exception 'couple_full' using errcode = 'P0001';
  end if;

  delete from public.invitations i where i.couple_id = v_couple and i.used_at is null;

  v_bytes := extensions.gen_random_bytes(10);
  for i in 0..9 loop
    -- 256 es multiplo de 32: sin sesgo de modulo
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  v_exp := now() + make_interval(hours => p_ttl_hours);

  insert into public.invitations (couple_id, code_hash, created_by, expires_at)
  values (v_couple, encode(extensions.digest(v_code, 'sha256'), 'hex'), v_uid, v_exp);

  return query select v_code, v_exp;
end;
$$;
revoke all on function public.create_invitation(integer) from public, anon;
grant execute on function public.create_invitation(integer) to authenticated;

-- accept_invitation: copia de 0900 (la ultima version que la redefinio). Contrato INTACTO: firma (p_code text) returns uuid, NULL
-- ante codigo invalido/usado/expirado/malformado (mismo resultado para todos los fallos), too_many_attempts (5 fallos / 15 min por
-- usuario, advisory lock), uso unico atomico (UPDATE ... WHERE used_at IS NULL), maximo 2 miembros ACTIVOS (trigger).
-- Cambios (solo estos dos):
--   a) already_in_couple mira solo filas ACTIVAS (quien salio puede unirse a otra pareja).
--   b) Reingreso: si el usuario ya tiene fila en ESA pareja (salio antes) se REACTIVA (left_at = NULL, profile_completed = false)
--      en vez de insertar (la PK (couple_id, user_id) lo impediria). display_name e ingreso no se tocan. Si no la tiene, INSERT
--      como antes ('Pareja', 0, profile_completed = false). Ambas rutas pasan por el trigger de max 2 activos: si la pareja
--      esta llena lanza couple_full y TODO (incl. used_at) hace rollback.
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

  if exists (select 1 from public.couple_members where user_id = v_uid and left_at is null) then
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

  -- Reingreso a la misma pareja: reactivar la fila (la pareja llena lo detiene el trigger max2).
  update public.couple_members m
     set left_at = null, profile_completed = false
   where m.couple_id = v_inv.couple_id
     and m.user_id = v_uid
     and m.left_at is not null;
  if not found then
    -- Si la pareja ya esta llena, el trigger lanza check_violation y TODO (incl. used_at) hace rollback.
    insert into public.couple_members (couple_id, user_id, display_name, monthly_income, profile_completed)
    values (v_inv.couple_id, v_uid, 'Pareja', 0, false);
  end if;

  -- Exito: se limpian los fallos del usuario.
  delete from private.invitation_attempts a where a.user_id = v_uid;

  return v_inv.couple_id;
end;
$$;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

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

-- ================================================================ 7) v_member_monthly_income: ingreso del que salio
-- Igual a la de 0800 (con least(..., 9999999999.99)) salvo la condicion del join con couple_members: un miembro con left_at solo
-- aparece en meses ANTERIORES a date_trunc('month', left_at). Mismas columnas, orden y tipos (CREATE OR REPLACE valido).
-- security_invoker: lo ve quien sea miembro ACTIVO de la pareja (RLS); el que salio no ve nada.
create or replace view public.v_member_monthly_income
with (security_invoker = true) as
with months as (
  select e.couple_id, date_trunc('month', e.spent_on)::date as month
  from public.expenses e
  group by 1, 2
  union
  select a.couple_id, a.month from public.income_adjustments a
  union
  select c.id, date_trunc('month', current_date)::date from public.couples c
),
adj as (
  select a.couple_id, a.member_id, a.month,
         max(a.amount) filter (where a.kind = 'reemplazar')               as replace_amount,  -- <= 1 fila (indice unico)
         coalesce(sum(a.amount) filter (where a.kind = 'sumar'), 0)       as added,
         coalesce(sum(a.amount) filter (where a.kind = 'restar'), 0)      as subtracted
  from public.income_adjustments a
  group by a.couple_id, a.member_id, a.month
)
select mo.couple_id,
       mo.month,
       m.user_id                                                       as member_id,
       m.display_name,
       m.monthly_income::numeric(12,2)                                 as base_income,
       x.replace_amount::numeric(12,2)                                 as replace_amount,   -- NULL = sin reemplazo
       least(coalesce(x.added, 0), 9999999999.99)::numeric(12,2)       as added,
       least(coalesce(x.subtracted, 0), 9999999999.99)::numeric(12,2)  as subtracted,
       least(greatest(coalesce(x.replace_amount, m.monthly_income)
                      + coalesce(x.added, 0) - coalesce(x.subtracted, 0), 0),
             9999999999.99)::numeric(12,2)                             as effective_income
from months mo
join public.couple_members m
  on m.couple_id = mo.couple_id
 and (m.left_at is null or mo.month < date_trunc('month', m.left_at)::date)
left join adj x on x.couple_id = mo.couple_id and x.member_id = m.user_id and x.month = mo.month;

revoke all on public.v_member_monthly_income from public, anon, authenticated;
grant select on public.v_member_monthly_income to authenticated;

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
