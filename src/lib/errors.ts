/**
 * Traduce errores de Supabase (RPC, Auth, Postgres) a mensajes para el usuario.
 * Nunca mostrar el mensaje crudo: puede filtrar detalles internos.
 */
const RPC_MESSAGES: Record<string, string> = {
  not_authenticated: 'Tu sesión expiró. Vuelve a iniciar sesión.',
  already_in_couple: 'Ya perteneces a una pareja.',
  not_in_couple: 'Primero crea o únete a una pareja.',
  couple_full: 'Esta pareja ya tiene sus dos miembros.',
  invalid_ttl: 'Duración de invitación no válida.',
  invalid_or_expired_invitation: 'El código no es válido o ya expiró. Pide uno nuevo.',
  too_many_attempts: 'Demasiados intentos con códigos incorrectos. Espera 15 minutos e inténtalo de nuevo.',
};

const AUTH_MESSAGES: Record<string, string> = {
  invalid_credentials: 'Correo o contraseña incorrectos.',
  email_not_confirmed: 'Confirma tu correo antes de entrar (revisa tu bandeja).',
  user_already_exists: 'Ya existe una cuenta con ese correo.',
  email_exists: 'Ya existe una cuenta con ese correo.',
  weak_password: 'La contraseña es muy débil. Usa al menos 8 caracteres con letras y números.',
  over_email_send_rate_limit: 'Demasiados intentos. Espera unos minutos.',
  over_request_rate_limit: 'Demasiados intentos. Espera unos minutos.',
  signup_disabled: 'El registro está deshabilitado.',
};

interface ErrorLike {
  message?: string;
  code?: string;
}

export const GENERIC_ERROR = 'Algo salió mal. Intenta de nuevo.';

export function rpcErrorMessage(error: ErrorLike | null | undefined): string {
  if (!error) return GENERIC_ERROR;
  const key = error.message?.trim() ?? '';
  if (key in RPC_MESSAGES) return RPC_MESSAGES[key] ?? GENERIC_ERROR;
  // check_violation del trigger de max 2 miembros
  if (key.includes('couple_full')) return RPC_MESSAGES.couple_full ?? GENERIC_ERROR;
  return dbErrorMessage(error);
}

export function authErrorMessage(error: ErrorLike | null | undefined): string {
  if (!error) return GENERIC_ERROR;
  if (error.code && error.code in AUTH_MESSAGES) return AUTH_MESSAGES[error.code] ?? GENERIC_ERROR;
  return GENERIC_ERROR;
}

/** Codigos SQLSTATE comunes. */
export function dbErrorMessage(error: ErrorLike | null | undefined): string {
  switch (error?.code) {
    case '23505':
      return 'Ya existe un elemento con ese nombre.';
    case '23514':
      return 'Algún valor no es válido.';
    case '23503':
      return 'No se puede completar: hay datos relacionados.';
    case '42501':
      return 'No tienes permiso para esta acción.';
    default:
      return GENERIC_ERROR;
  }
}
