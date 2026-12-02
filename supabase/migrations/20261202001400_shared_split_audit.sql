-- 1400: QUIEN CAMBIO QUE en el reparto (auditoria-06). Se aplica ENCIMA de 0100..1100 + 1300 (requiere la 1300: usa
-- categories.is_shared y couple_finance_settings). Independiente de la 1200. NO edita migraciones previas. Idempotente.
-- Escrita SIN BD disponible: NO ejecutada. Prueba: tests/10_shared_split_audit.test.sql; verify.sql chequeos 46-48.
--
-- PROBLEMA (auditoria-06 M-1): categories.is_shared NO es historico (REVISION H3): marcar/desmarcar una categoria reescribe el
-- balance de TODOS los meses (tambien los ya "cerrados" de palabra). Hoy ese cambio no avisa a la otra persona (1300, limite c)
-- ni deja rastro de quien lo hizo: un miembro puede mover deudas pasadas a su favor sin que el otro se entere. Tampoco queda
-- quien hizo el ULTIMO cambio de aporte/modo de un mes (created_by = quien creo la fila; H6).
--
-- MITIGACION PROPORCIONADA (no cambia el modelo ni el calculo; congelar el pasado sigue siendo decision de producto):
--  1) categories.shared_changed_by / shared_changed_at: quien y cuando cambio is_shared por ultima vez. Los pone un trigger
--     BEFORE (INVOKER); los clientes NO pueden escribirlos (sin grant de UPDATE por columna; en INSERT el trigger los pisa).
--  2) couple_finance_settings.updated_by: quien hizo el ultimo cambio REAL (pct o modo) de la fila del mes. Trigger BEFORE.
--  3) Evento realtime `category_shared_changed` (UN mensaje por sentencia UPDATE y pareja, no uno por fila: marcar un grupo
--     entero = 1 aviso). Payload minimo: {op:'UPDATE', couple_id, shared_count, unshared_count, category (solo si cambio
--     exactamente 1; si no NULL), actor_id, actor_name}. Sin ids de categoria, montos, ingresos ni datos de otra pareja.
--     Un UPDATE que no cambia is_shared (o que RLS deja en 0 filas) no emite. Fallo de Realtime => WARNING, no revierte.
--
-- Triggers con lista de columnas (`update of ...`) a proposito: el ON DELETE SET NULL de las FK nuevas hace un UPDATE interno
-- solo de esa columna y NO debe disparar el sello (si lo disparara podria restaurar el uuid borrado y violar la FK).
-- El trigger de evento es FOR EACH STATEMENT con tablas de transicion (no admite lista de columnas): corre en todo UPDATE de
-- categories pero solo emite si alguna fila cambio is_shared.
-- Impacto: ADD COLUMN nullable sin default (sin reescritura, ACCESS EXCLUSIVE breve); indices parciales sobre columnas nuevas
-- (todas NULL => vacios); sin CONCURRENTLY. Regla A1: funciones nuevas en private sin EXECUTE para clientes; nada nuevo en public
-- salvo columnas (SELECT de tabla ya concedido: las ven los miembros activos por la RLS existente).
-- Aplicacion: apply-1400.sql (identico) en el SQL Editor, sin BEGIN/COMMIT. Si se reaplica la 1300 despues, no pasa nada (no
-- toca estas columnas ni triggers).

-- ================================================================ 1) categories: quien/cuando cambio is_shared
alter table public.categories
  add column if not exists shared_changed_by uuid references auth.users (id) on delete set null,
  add column if not exists shared_changed_at timestamptz;
comment on column public.categories.shared_changed_by is
  'Quien cambio is_shared por ultima vez (auth.uid(); NULL = nunca, o sin JWT). Lo pone trg_categories_stamp_shared; clientes sin UPDATE.';
comment on column public.categories.shared_changed_at is
  'Cuando cambio is_shared por ultima vez. Lo pone trg_categories_stamp_shared.';
create index if not exists idx_categories_shared_changed_by
  on public.categories (shared_changed_by) where shared_changed_by is not null;

create or replace function private.stamp_category_shared()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Un INSERT de cliente no puede fijar el sello (INSERT de tabla concedido en 0300): se recalcula siempre.
    if new.is_shared then
      new.shared_changed_by := (select auth.uid());
      new.shared_changed_at := now();
    else
      new.shared_changed_by := null;
      new.shared_changed_at := null;
    end if;
  elsif new.is_shared is distinct from old.is_shared then
    new.shared_changed_by := (select auth.uid());
    new.shared_changed_at := now();
  end if;
  return new;
end;
$$;
revoke all on function private.stamp_category_shared() from public, anon, authenticated;

drop trigger if exists trg_categories_stamp_shared on public.categories;
create trigger trg_categories_stamp_shared
  before insert or update of is_shared on public.categories
  for each row execute function private.stamp_category_shared();

-- ================================================================ 2) couple_finance_settings: ultimo que cambio pct/modo
alter table public.couple_finance_settings
  add column if not exists updated_by uuid references auth.users (id) on delete set null;
comment on column public.couple_finance_settings.updated_by is
  'Quien hizo el ultimo cambio REAL (pct o modo) de la fila del mes (auth.uid()). Lo pone trg_couple_finance_settings_stamp.';
create index if not exists idx_couple_finance_settings_updated_by
  on public.couple_finance_settings (updated_by) where updated_by is not null;

create or replace function private.stamp_finance_settings()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.updated_by := coalesce((select auth.uid()), new.updated_by, new.created_by);
  elsif old.contribution_pct is distinct from new.contribution_pct or old.split_mode is distinct from new.split_mode then
    new.updated_by := coalesce((select auth.uid()), new.updated_by);
  end if;
  -- UPDATE sin cambio real (la RPC repite los mismos valores): updated_by no se toca.
  return new;
end;
$$;
revoke all on function private.stamp_finance_settings() from public, anon, authenticated;

drop trigger if exists trg_couple_finance_settings_stamp on public.couple_finance_settings;
create trigger trg_couple_finance_settings_stamp
  before insert or update of contribution_pct, split_mode on public.couple_finance_settings
  for each row execute function private.stamp_finance_settings();

-- ================================================================ 3) evento realtime category_shared_changed
-- Mismo sistema que 0900/1300: topic 'couple:<couple_id>', Broadcast privado, realtime.send desde trigger SECURITY DEFINER.
-- actor = auth.uid() (sin JWT: NULL; la app muestra "Tu pareja"). El emisor tambien lo recibe: la app ignora su actor_id.
create or replace function private.rt_categories_shared_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_actor uuid := auth.uid();
  v_actor_name text;
begin
  begin
    for r in
      select n.couple_id,
             (count(*) filter (where n.is_shared))::int     as shared_count,
             (count(*) filter (where not n.is_shared))::int as unshared_count,
             case when count(*) = 1 then min(n.name) end     as category
        from new_rows n
        join old_rows o on o.id = n.id
       where o.is_shared is distinct from n.is_shared
       group by n.couple_id
    loop
      v_actor_name := null;
      if v_actor is not null then
        select m.display_name into v_actor_name
          from public.couple_members m where m.couple_id = r.couple_id and m.user_id = v_actor;
      end if;
      perform realtime.send(
        jsonb_build_object('op', 'UPDATE', 'couple_id', r.couple_id,
                           'shared_count', r.shared_count, 'unshared_count', r.unshared_count,
                           'category', r.category, 'actor_id', v_actor, 'actor_name', v_actor_name),
        'category_shared_changed', 'couple:' || r.couple_id::text, true);
    end loop;
  exception when others then
    raise warning 'rt_categories_shared_changed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function private.rt_categories_shared_changed() from public, anon, authenticated;

drop trigger if exists trg_categories_shared_realtime on public.categories;
create trigger trg_categories_shared_realtime
  after update on public.categories
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.rt_categories_shared_changed();

-- DOWN (manual, en este orden; DESTRUCTIVO en los pasos marcados: confirmar antes):
--   drop trigger if exists trg_categories_shared_realtime on public.categories;
--   drop function if exists private.rt_categories_shared_changed();
--   drop trigger if exists trg_couple_finance_settings_stamp on public.couple_finance_settings;
--   drop function if exists private.stamp_finance_settings();
--   drop trigger if exists trg_categories_stamp_shared on public.categories;
--   drop function if exists private.stamp_category_shared();
--   -- DESTRUCTIVO (pierde el rastro de quien cambio): alter table public.couple_finance_settings drop column updated_by;
--   -- DESTRUCTIVO (pierde el rastro de quien cambio): alter table public.categories drop column shared_changed_by, drop column shared_changed_at;
