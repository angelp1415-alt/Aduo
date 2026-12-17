/**
 * Traduce errores de Supabase (RPC, Auth, Postgres) a mensajes para el usuario.
 * Nunca mostrar el mensaje crudo: puede filtrar detalles internos.
 */
export const INVOICE_DUPLICATE_MESSAGE = 'Esa factura ya está registrada.';
export const RECURRING_RESOLVED_MESSAGE = 'Ese gasto fijo ya fue confirmado u omitido este mes.';

const RPC_MESSAGES: Record<string, string> = {
  invalid_name: 'Revisa los nombres: son obligatorios y tu nombre no puede ser «Pareja».',
  invalid_profile_transition: 'Tu perfil ya estaba completo; no se puede volver a marcar como pendiente.',
  not_authenticated: 'Tu sesión expiró. Vuelve a iniciar sesión.',
  already_in_couple: 'Ya perteneces a una pareja.',
  not_in_couple: 'Primero crea o únete a una pareja.',
  couple_full: 'Esta pareja ya tiene sus dos miembros.',
  invalid_ttl: 'Duración de invitación no válida.',
  invalid_or_expired_invitation: 'El código no es válido o ya expiró. Pide uno nuevo.',
  invalid_contribution_pct: 'El porcentaje debe estar entre 0 y 100.',
  invalid_split_mode: 'Elige cómo repartir: apagado, 50 y 50 o proporcional.',
  profile_incomplete: 'Completa tu nombre e ingreso antes de cambiar el fondo común.',
  nothing_to_change: 'No hay cambios que guardar',
  too_many_attempts: 'Demasiados intentos con códigos incorrectos. Espera 15 minutos e inténtalo de nuevo.',
  // 1500: moneda y zona horaria de la pareja (22023 / 23514).
  invalid_currency: 'Esa moneda no está disponible. Elige una moneda de la lista (con 2 decimales).',
  invalid_time_zone: 'No pudimos detectar tu zona horaria. Intenta de nuevo.',
  currency_immutable: 'La moneda de la pareja no se puede cambiar después de crearla.',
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
  // check_violation (23514) del trigger de 1500: moneda/zona inmutables
  if (key.includes('currency_immutable')) return RPC_MESSAGES.currency_immutable ?? GENERIC_ERROR;
  // check_violation (23514) del trigger de 0900 sobre profile_completed
  if (key.includes('invalid_profile_transition')) {
    return RPC_MESSAGES.invalid_profile_transition ?? GENERIC_ERROR;
  }
  return dbErrorMessage(error);
}

export function authErrorMessage(error: ErrorLike | null | undefined): string {
  if (!error) return GENERIC_ERROR;
  if (error.code && error.code in AUTH_MESSAGES) return AUTH_MESSAGES[error.code] ?? GENERIC_ERROR;
  return GENERIC_ERROR;
}

/** Trigger de la migracion 1200 (auditoria-05): el pagador de un gasto nuevo ya salio de la pareja. */
export const PAYER_NOT_ACTIVE_MESSAGE = 'Esa persona ya no está en la pareja. Elige quién pagó.';

/** Codigos SQLSTATE comunes. */
export function dbErrorMessage(error: ErrorLike | null | undefined): string {
  // check_violation (23514) con clave propia: se distingue del "valor no valido" generico.
  if (error?.message?.trim() === 'payer_not_active') return PAYER_NOT_ACTIVE_MESSAGE;
  // 1500: un UPDATE de couples que intente cambiar moneda o zona.
  if (error?.message?.includes('currency_immutable')) return RPC_MESSAGES.currency_immutable ?? GENERIC_ERROR;
  // 2200: reiniciar el espacio solo es posible estando solo.
  if (error?.message?.includes('not_alone')) return 'Solo puedes empezar de cero cuando eres la única persona en el espacio.';
  // 1900: el vencimiento de un gasto fijo ya se resolvio (otra persona lo confirmo u omitio).
  if (error?.code === '23505' && error.message?.includes('recurring_occurrences')) return RECURRING_RESOLVED_MESSAGE;
  if (error?.message?.includes('recurring_not_found')) return 'No encontramos ese gasto fijo.';
  // 1700: la misma factura (RNC + e-NCF) ya esta registrada en la pareja.
  if (error?.code === '23505' && error.message?.includes('uq_expenses_invoice')) return INVOICE_DUPLICATE_MESSAGE;
  switch (error?.code) {
    case '23505':
      return 'Ya existe un elemento con ese nombre.';
    case '23514':
      return 'Algún valor no es válido.';
    case '23503':
      return 'No se puede completar: hay datos relacionados.';
    case '22023':
      return 'Revisa los nombres: son obligatorios.';
    case '42501':
      return 'No tienes permiso para esta acción.';
    default:
      return GENERIC_ERROR;
  }
}
