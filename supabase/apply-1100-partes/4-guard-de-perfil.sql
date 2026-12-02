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

