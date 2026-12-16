-- 2100 (v0.8.0): avisos push a la pareja (Web Push). ENCIMA de 0100..2000. Idempotente. ASCII.
--
--  * push_subscriptions: un dispositivo (endpoint) por fila, de UN usuario. SIN couple_id: la pareja se deduce al enviar, con la
--    membresia ACTIVA de ese momento (si la persona cambia de pareja, nada queda apuntando a la anterior). endpoint UNICO.
--  * notification_prefs: preferencias de cada usuario (tipos de aviso, mostrar montos, monto minimo). Sin fila = todo activado.
--  * RPC (SECURITY DEFINER, search_path vacio, solo authenticated):
--      save_push_subscription   alta/actualizacion de un dispositivo. Si el navegador ya estaba registrado por OTRA cuenta (equipo
--                               compartido), el dispositivo pasa a la cuenta actual: nunca recibe avisos de dos cuentas.
--      partner_push_targets     dispositivos de la(s) OTRA(s) persona(s) ACTIVA(s) de MI pareja que aceptan ese evento y ese monto.
--                               Nunca devuelve dispositivos propios ni de otras parejas.
--      prune_push_subscription  retira un dispositivo caducado (404/410 del servicio push) propio o de mi pareja activa.
-- Seguridad: las claves del dispositivo (p256dh/auth) solo sirven con la clave VAPID PRIVADA, que vive solo en el servidor.
-- Aditiva: no toca tablas ni politicas existentes.

create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint      text not null,
  p256dh        text not null,
  auth          text not null,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  constraint uq_push_endpoint unique (endpoint),
  constraint ck_push_endpoint check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  constraint ck_push_keys check (char_length(p256dh) between 20 and 200 and char_length(auth) between 8 and 100),
  constraint ck_push_ua check (user_agent is null or char_length(user_agent) <= 300)
);
create index if not exists idx_push_user on public.push_subscriptions (user_id);

create table if not exists public.notification_prefs (
  user_id       uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  on_expense    boolean not null default true,
  on_recurring  boolean not null default true,
  on_goal       boolean not null default true,
  show_amounts  boolean not null default true,
  min_amount    numeric(12,2) not null default 0,
  updated_at    timestamptz not null default now(),
  constraint ck_prefs_min_amount check (min_amount >= 0 and min_amount <> 'NaN'::numeric)
);

drop trigger if exists trg_prefs_updated_at on public.notification_prefs;
create trigger trg_prefs_updated_at before update on public.notification_prefs
  for each row execute function private.set_updated_at();

alter table public.push_subscriptions enable row level security;
alter table public.notification_prefs enable row level security;

grant select, delete on public.push_subscriptions to authenticated;
grant select, insert on public.notification_prefs to authenticated;
grant update (on_expense, on_recurring, on_goal, show_amounts, min_amount) on public.notification_prefs to authenticated;

drop policy if exists push_select_own on public.push_subscriptions;
create policy push_select_own on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists push_delete_own on public.push_subscriptions;
create policy push_delete_own on public.push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists prefs_select_own on public.notification_prefs;
create policy prefs_select_own on public.notification_prefs for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists prefs_insert_own on public.notification_prefs;
create policy prefs_insert_own on public.notification_prefs for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists prefs_update_own on public.notification_prefs;
create policy prefs_update_own on public.notification_prefs for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- RPC
create or replace function public.save_push_subscription(
  p_endpoint   text,
  p_p256dh     text,
  p_auth       text,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = v_uid, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, last_seen_at = now();
end $$;

create or replace function public.partner_push_targets(p_event text, p_amount numeric default 0)
returns table (endpoint text, p256dh text, auth text, show_amounts boolean)
language plpgsql
stable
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
  if p_event is null or p_event not in ('expense', 'recurring', 'goal') then
    raise exception 'invalid_event' using errcode = '22023';
  end if;
  select m.couple_id into v_couple
    from public.couple_members m
   where m.user_id = v_uid and m.left_at is null
   limit 1;
  if v_couple is null then
    return;
  end if;
  return query
    select s.endpoint, s.p256dh, s.auth, coalesce(p.show_amounts, true)
      from public.couple_members m
      join public.push_subscriptions s on s.user_id = m.user_id
      left join public.notification_prefs p on p.user_id = m.user_id
     where m.couple_id = v_couple
       and m.left_at is null
       and m.user_id <> v_uid
       and case p_event
             when 'expense'   then coalesce(p.on_expense, true)
             when 'recurring' then coalesce(p.on_recurring, true)
             else                  coalesce(p.on_goal, true)
           end
       and coalesce(p.min_amount, 0) <= coalesce(p_amount, 0);
end $$;

create or replace function public.prune_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  delete from public.push_subscriptions s
   where s.endpoint = p_endpoint
     and (
       s.user_id = v_uid
       or exists (
         select 1
           from public.couple_members me
           join public.couple_members other on other.couple_id = me.couple_id and other.left_at is null
          where me.user_id = v_uid and me.left_at is null and other.user_id = s.user_id
       )
     );
end $$;

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke all on function public.partner_push_targets(text, numeric) from public, anon;
revoke all on function public.prune_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.partner_push_targets(text, numeric) to authenticated;
grant execute on function public.prune_push_subscription(text) to authenticated;

notify pgrst, 'reload schema';
