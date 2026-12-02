-- ================================================================ 5) tiempo real: settings_changed
-- Mismo sistema que 0900/1100: topic 'couple:<couple_id>', Broadcast privado, realtime.send desde un trigger SECURITY DEFINER.
--   settings_changed {op, couple_id, effective_from, contribution_pct, split_mode, actor_id, actor_name}
--   op = 'INSERT' (primera fila del mes) | 'UPDATE' (cambio dentro del mes). effective_from = 'YYYY-MM-01'; contribution_pct = numero
--   (p.ej. 50.00); actor = auth.uid() de quien llamo a la RPC (si no hay JWT, created_by); actor_name = su display_name.
--   Un UPDATE que no cambia ni el pct ni el modo NO emite. El emisor tambien recibe el mensaje: la app ignora actor_id propio y,
--   ante el evento, relee couple_finance_settings (RLS) en vez de fiarse del payload. Nada mas viaja (sin created_at/updated_at,
--   ingresos, categorias ni datos de otra pareja). Un fallo de Realtime se captura (WARNING) y NO revierte el cambio.
create or replace function private.rt_finance_settings_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_actor_name text;
begin
  if tg_op = 'UPDATE' then   -- (OLD solo se toca en UPDATE: en INSERT no esta asignado)
    if old.contribution_pct = new.contribution_pct and old.split_mode = new.split_mode then
      return null;   -- sin cambio real: nada que avisar
    end if;
  end if;
  begin
    v_actor := coalesce(auth.uid(), new.created_by);
    select m.display_name into v_actor_name
      from public.couple_members m where m.couple_id = new.couple_id and m.user_id = v_actor;
    perform realtime.send(
      jsonb_build_object('op', tg_op, 'couple_id', new.couple_id, 'effective_from', new.effective_from,
                         'contribution_pct', new.contribution_pct, 'split_mode', new.split_mode,
                         'actor_id', v_actor, 'actor_name', v_actor_name),
      'settings_changed', 'couple:' || new.couple_id::text, true);
  exception when others then
    raise warning 'rt_finance_settings_changed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function private.rt_finance_settings_changed() from public, anon, authenticated;

drop trigger if exists trg_couple_finance_settings_realtime on public.couple_finance_settings;
create trigger trg_couple_finance_settings_realtime
  after insert or update on public.couple_finance_settings
  for each row execute function private.rt_finance_settings_changed();

-- DOWN (manual, en este orden; DESTRUCTIVO en los pasos marcados: confirmar antes):
--   drop trigger if exists trg_couple_finance_settings_realtime on public.couple_finance_settings;
--   drop function if exists private.rt_finance_settings_changed();
--   drop view if exists public.v_monthly_shared_paid;
--   revoke update (is_shared) on public.categories from authenticated;
--   -- DESTRUCTIVO (pierde que categorias eran compartidas): alter table public.categories drop column is_shared;
--   drop function if exists public.set_finance_settings(numeric, text);
--   -- DESTRUCTIVO (pierde el historial de aportes y modos): drop table public.couple_finance_settings;
