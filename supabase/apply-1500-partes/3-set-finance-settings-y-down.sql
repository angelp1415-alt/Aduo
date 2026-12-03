-- ================================================================ 5) set_finance_settings: el mes actual segun la zona de LA PAREJA
-- IDENTICA a 1300 (firma, errores, bloqueos, UPSERT) salvo el calculo de v_month: antes usaba una zona fija; ahora la de
-- couples.time_zone de la pareja del miembro activo, leida en la misma consulta de membresia y aplicada tras el bloqueo FOR UPDATE.
-- effective_from = primer dia del mes ACTUAL en la zona de la pareja, calculado AQUI (nunca confia en fecha del cliente).
-- Errores: not_authenticated (28000), not_in_couple (P0001), profile_incomplete (P0001), nothing_to_change / invalid_contribution_pct /
-- invalid_split_mode (22023).
create or replace function public.set_finance_settings(
  p_contribution_pct numeric default null,
  p_split_mode       text    default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_couple   uuid;
  v_profile  boolean;
  v_tz       text;
  v_month    date;
  v_cur_pct  numeric(5,2);
  v_cur_mode text;
  v_pct      numeric(5,2);
  v_mode     text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select m.couple_id, m.profile_completed, c.time_zone into v_couple, v_profile, v_tz
    from public.couple_members m
    join public.couples c on c.id = m.couple_id
   where m.user_id = v_uid and m.left_at is null;
  if v_couple is null then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;
  if v_profile is not true then
    raise exception 'profile_incomplete' using errcode = 'P0001',
      hint = 'Completa tu perfil (nombre e ingreso) antes de cambiar el fondo comun';
  end if;

  if p_contribution_pct is null and p_split_mode is null then
    raise exception 'nothing_to_change' using errcode = '22023',
      hint = 'Envia p_contribution_pct, p_split_mode o ambos';
  end if;
  if p_contribution_pct is not null
     and (p_contribution_pct = 'NaN'::numeric or p_contribution_pct < 0 or p_contribution_pct > 100) then
    raise exception 'invalid_contribution_pct' using errcode = '22023',
      hint = 'El porcentaje debe estar entre 0 y 100';
  end if;
  if p_split_mode is not null and p_split_mode not in ('off', '50_50', 'proporcional') then
    raise exception 'invalid_split_mode' using errcode = '22023',
      hint = 'Modo: off, 50_50 o proporcional';
  end if;

  perform 1 from public.couples c where c.id = v_couple for update;   -- serializa cambios (y con salir/invitar)

  -- Revalida tras el bloqueo: si salio mientras esperaba, no escribe.
  perform 1 from public.couple_members m
   where m.couple_id = v_couple and m.user_id = v_uid and m.left_at is null and m.profile_completed;
  if not found then
    raise exception 'not_in_couple' using errcode = 'P0001';
  end if;

  v_month := date_trunc('month', now() at time zone v_tz)::date;

  -- Valor vigente: fila con mayor effective_from <= mes actual; sin fila => 100 / off.
  select s.contribution_pct, s.split_mode into v_cur_pct, v_cur_mode
    from public.couple_finance_settings s
   where s.couple_id = v_couple and s.effective_from <= v_month
   order by s.effective_from desc
   limit 1;
  if not found then
    v_cur_pct := 100;
    v_cur_mode := 'off';
  end if;

  v_pct := coalesce(round(p_contribution_pct, 2), v_cur_pct);
  v_mode := coalesce(p_split_mode, v_cur_mode);

  insert into public.couple_finance_settings (couple_id, effective_from, contribution_pct, split_mode, created_by)
  values (v_couple, v_month, v_pct, v_mode, v_uid)
  on conflict (couple_id, effective_from)
  do update set contribution_pct = excluded.contribution_pct,
                split_mode       = excluded.split_mode;
end;
$$;
revoke all on function public.set_finance_settings(numeric, text) from public, anon;
grant execute on function public.set_finance_settings(numeric, text) to authenticated;

-- ================================================================ DOWN (comentado; solo valido si TODAS las parejas siguen en DOP; si no, hay que migrar datos antes)
-- drop trigger if exists trg_couples_locale_immutable on public.couples;
-- drop function if exists private.guard_couple_locale_immutable();
-- drop function if exists public.create_couple(text, text, numeric, text, text);
-- -- recrear create_couple(text,text,numeric) con la definicion de 20261202001100 (+ revoke/grant) y set_finance_settings de 20261202001300
-- -- (zona fija 'America/Santo_Domingo'), reaplicando esas dos funciones desde sus archivos.
-- alter table public.couples drop constraint if exists ck_couples_time_zone_shape;
-- alter table public.couples drop column if exists time_zone;
-- alter table public.couples drop constraint if exists ck_couples_currency;
-- alter table public.couples add constraint ck_couples_currency check (currency = 'DOP');
