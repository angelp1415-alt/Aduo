-- ================================================================ 2) RPC set_finance_settings
-- Identidad SOLO por auth.uid(): la pareja se deduce de la membresia ACTIVA (sin couple_id del cliente => sin IDOR).
-- Parametros: ambos opcionales (DEFAULT NULL). NULL = "conservar el valor vigente de ESE campo" (la app envia siempre ambos; si solo
-- cambia uno, el otro conserva el valor que rige hoy: el de la fila del mes actual, o el ultimo anterior, o 100/'off' si no hay).
-- Ambos NULL => nothing_to_change (no crea una fila sin cambio).
-- effective_from = primer dia del mes ACTUAL en America/Santo_Domingo, calculado AQUI (nunca confia en fecha del cliente). UPSERT:
-- mismo mes = actualiza la fila; mes nuevo = fila nueva (el pasado no se toca). Un cambio sin diferencias en el mismo mes no emite evento.
-- profile_completed = false => profile_incomplete: quien entro por codigo y aun no puso nombre/ingreso no decide el aporte de la pareja
-- (su % se aplicaria a un ingreso que todavia no declaro). Al completar el perfil ya puede.
-- Concurrencia: couples FOR UPDATE (mismo orden de locks que leave_couple/create_invitation), luego se REVALIDA la membresia
-- (una salida simultanea => not_in_couple) y se lee el valor vigente con snapshot fresco.
-- Errores: not_authenticated (28000), not_in_couple (P0001), profile_incomplete (P0001), nothing_to_change / invalid_contribution_pct /
-- invalid_split_mode (22023). El pct se redondea a 2 decimales (half away from zero); 100.004 se rechaza, 99.996 queda en 100.00.
-- Devuelve void (el cliente relee la tabla; evita ambiguedad de OUT con ON CONFLICT).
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
  v_month    date := date_trunc('month', now() at time zone 'America/Santo_Domingo')::date;
  v_cur_pct  numeric(5,2);
  v_cur_mode text;
  v_pct      numeric(5,2);
  v_mode     text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select m.couple_id, m.profile_completed into v_couple, v_profile
    from public.couple_members m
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

