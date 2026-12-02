/**
 * Salir de la pareja (migracion 1100, caso A). Logica pura: sin cookies, red ni DOM.
 *
 * El destino y el aviso viajan como una CLAVE corta en la URL (`?salio=1`): nunca se refleja texto recibido ni
 * se incluyen nombres, ids o correos.
 */
import { rpcErrorMessage } from './errors';

export const LEFT_NOTICE_PARAM = 'salio';
export const LEFT_NOTICE_VALUE = '1';
/** Adonde va quien salio: sin pareja activa, /onboarding le deja crear otra o unirse con un codigo. */
export const LEFT_REDIRECT_PATH = `/onboarding?${LEFT_NOTICE_PARAM}=${LEFT_NOTICE_VALUE}`;
export const LEFT_NOTICE_MESSAGE = 'Saliste de la pareja. Puedes crear una pareja nueva o unirte a otra.';

/** Mensaje para ?salio=<valor>; cualquier valor distinto de "1" se ignora (nunca se refleja). */
export function leftNoticeMessage(value: string | string[] | undefined): string | null {
  return value === LEFT_NOTICE_VALUE ? LEFT_NOTICE_MESSAGE : null;
}

export const LEAVE_CONFIRM_TITLE = '¿Salir de la pareja?';
const LEAVE_CONFIRM_BASE =
  'Dejarás de ver los gastos, ingresos y metas de esta pareja. Tu pareja conserva todo. Podrás crear otra pareja o unirte a otra con un código.';
const LEAVE_CONFIRM_ONLY_MEMBER =
  ' Eres la única persona que queda: la pareja quedará sin acceso para nadie y sus datos no se podrán recuperar desde la app.';

/** Texto del dialogo de confirmacion; con un unico miembro activo suma la advertencia de pareja huerfana. */
export function leaveConfirmText(activeMemberCount: number): string {
  return activeMemberCount <= 1 ? `${LEAVE_CONFIRM_BASE}${LEAVE_CONFIRM_ONLY_MEMBER}` : LEAVE_CONFIRM_BASE;
}

export type LeaveDecision =
  /** Salio ahora, o ya habia salido (not_in_couple: doble clic / otra pestana): se trata igual. */
  | { kind: 'left' }
  /** Sin sesion: volver a entrar. */
  | { kind: 'login' }
  | { kind: 'error'; message: string };

/** Resultado de rpc('leave_couple') -> que hacer. `not_in_couple` es exito silencioso (la 2da llamada). */
export function leaveDecision(error: { message?: string; code?: string } | null | undefined): LeaveDecision {
  if (!error) return { kind: 'left' };
  const key = error.message?.trim();
  if (key === 'not_in_couple') return { kind: 'left' };
  if (key === 'not_authenticated') return { kind: 'login' };
  return { kind: 'error', message: rpcErrorMessage(error) };
}
