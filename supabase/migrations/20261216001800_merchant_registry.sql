-- 1800 (v0.5.0): registro de comercios para sugerir la categoria desde la primera factura. ENCIMA de 0100..1700. Idempotente. ASCII.
--
-- Fuente: listado publico de contribuyentes de la DGII (DGII_RNC.zip). El cargador (scripts/rnc/) deja aqui SOLO comercios de
-- 9 digitos, activos, cuyo nombre/actividad menciona un tipo de gasto conocido (farmacia, combustible, supermercado...):
-- nada de cedulas ni de personas sin nombre comercial (minimizacion de datos).
--
-- Seguridad: la tabla es PRIVADA (RLS sin politicas + REVOKE a clientes), igual que private.time_zone_names. Los clientes solo
-- pueden preguntar por UN RNC con public.merchant_lookup(), que exige sesion y pertenecer a una pareja activa (limita el
-- sondeo casual del listado) y valida el formato. SECURITY DEFINER, search_path vacio, sin EXECUTE para anon/public.
-- Sin backfill: la tabla nace vacia y se llena con el cargador. Aditiva: no toca expenses ni politicas existentes.

create table if not exists private.merchant_registry (
  rnc        text primary key,
  label      text not null default '',
  activity   text not null default '',
  updated_at timestamptz not null default now(),
  constraint ck_merchant_registry_rnc check (rnc ~ '^[0-9]{9}$'),
  constraint ck_merchant_registry_label check (char_length(label) <= 60),
  constraint ck_merchant_registry_activity check (char_length(activity) <= 30)
);
alter table private.merchant_registry enable row level security;   -- sin politicas: deny all para clientes
revoke all on private.merchant_registry from public, anon, authenticated;

create or replace function public.merchant_lookup(p_rnc text)
returns table (label text, activity text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_rnc is null or p_rnc !~ '^[0-9]{9}$' then
    return;   -- formato invalido: sin filas (la app ya lo valida; no se filtra nada)
  end if;
  if not exists (select 1 from public.couple_members m where m.user_id = v_uid and m.left_at is null) then
    return;   -- solo quien pertenece a una pareja activa
  end if;
  return query
    select r.label, r.activity
      from private.merchant_registry r
     where r.rnc = p_rnc;
end $$;

revoke all on function public.merchant_lookup(text) from public, anon;
grant execute on function public.merchant_lookup(text) to authenticated;

notify pgrst, 'reload schema';
