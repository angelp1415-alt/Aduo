-- 0100: extensiones, schema privado y utilidades comunes.
-- Idempotente. Impacto: sin locks relevantes (BD vacia).

create extension if not exists pgcrypto with schema extensions;

-- Schema privado: funciones helper NO expuestas por PostgREST (no esta en "exposed schemas").
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- Trigger generico updated_at.
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- DOWN (manual): drop function private.set_updated_at(); drop schema private;
