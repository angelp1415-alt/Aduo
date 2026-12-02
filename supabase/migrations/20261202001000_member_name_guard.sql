-- 1000: endurece el guard del nombre de miembro (docs/seguridad/auditoria-03.md, L-1).
-- Se aplica ENCIMA de 0900 (requiere private.guard_member_profile y profile_completed). NO edita migraciones previas.
-- Idempotente (create or replace + drop/create trigger). Escrita SIN BD disponible: NO ejecutada todavia.
--
-- Problema (0900): el guard comparaba lower(btrim(display_name)) = 'pareja'. btrim() sin segundo argumento solo quita
-- el espacio ASCII (U+0020); la app recorta con String.prototype.trim (tab, NBSP, U+2000-U+200A, U+3000, ...).
-- Llamando a PostgREST directo (anon key + JWT propio) se podia completar el perfil con 'Pareja' + NBSP/tab/ancho cero
-- o 'Ｐａｒｅｊａ' (ancho completo). Ademas el guard solo miraba la transicion false->true: un miembro YA completo
-- podia renombrarse a 'Pareja' (Presupuesto o PostgREST) y volver a parecer "pendiente" para su pareja.
-- Impacto: integridad/presentacion (confusion en la UI), no acceso a datos de otros.
--
-- Fix:
--   * Normalizacion ESPEJO de src/lib/profile.ts normalizeNameForCheck: NFKC, quitar ancho cero (U+200B-U+200D,
--     U+2060, U+FEFF), recortar el mismo conjunto de espacios que String.prototype.trim, lower().
--   * El nombre reservado/vacio se rechaza en la transicion false->true (igual que antes) Y en cualquier cambio de
--     display_name de una fila con profile_completed = true. Una fila pendiente puede seguir llamandose 'Pareja'
--     (es su valor provisional). Filas antiguas que ya se llamen 'Pareja' NO se tocan ni se bloquean salvo que
--     cambien su nombre (el WHEN del trigger exige que display_name cambie).
--   * Expresion INLINE en el guard (sin funcion helper): el guard no es SECURITY DEFINER y corre con el rol del que
--     actualiza; un helper en 'private' necesitaria EXECUTE para authenticated (regla A1: no se concede).
-- Requisitos: BD en UTF8 (Supabase lo es) para normalize(..., NFKC) (PG13+).
-- Impacto operativo: solo CREATE OR REPLACE FUNCTION y DROP/CREATE TRIGGER sobre couple_members (lock breve). Sin datos.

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

drop trigger if exists trg_couple_members_profile_guard on public.couple_members;
create trigger trg_couple_members_profile_guard
  before update of profile_completed, display_name on public.couple_members
  for each row
  when (old.profile_completed is distinct from new.profile_completed
        or old.display_name is distinct from new.display_name)
  execute function private.guard_member_profile();

-- DOWN (manual): reaplicar la seccion 1 (guard + trigger) de 20261201000900_realtime_and_member_profile.sql.
