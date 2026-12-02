/**
 * Logica pura de la invitacion por ENLACE (sin cookies ni red: testeable).
 *
 * Flujo: A comparte `${origen}/unirse/<CODIGO>`; el handler GET valida el formato, guarda el codigo en una
 * cookie httpOnly y redirige a /unirse (sin codigo en la URL). El enlace por si solo NUNCA une: hace falta una
 * INTENCION explicita (cookie `pareja_invite_intent`, con el id del usuario que la expreso) que solo se
 * establece al crear cuenta / iniciar sesion desde /unirse o al pulsar "Si, unirme" en la pantalla de
 * confirmacion. /onboarding/enlace exige ambas cookies (y que la intencion sea del usuario de la sesion) para
 * llamar a accept_invitation y las borra siempre.
 *
 * El codigo NO es una credencial de sesion: sigue siendo de un solo uso y de 48 h (lo impone la BD).
 */
import { z } from 'zod';
import { siteOrigin } from './site-url';
import { INVITATION_ALPHABET, INVITATION_CODE_LENGTH } from './validation';

export const INVITE_COOKIE = 'pareja_invite';
/** ~1 h: tiempo de sobra para crear la cuenta; el codigo en BD sigue vigente 48 h. */
export const INVITE_COOKIE_MAX_AGE = 60 * 60;

export const INVITE_INTENT_COOKIE = 'pareja_invite_intent';
/** 15 min: ventana para confirmar el correo en el mismo navegador tras registrarse desde /unirse. */
export const INVITE_INTENT_COOKIE_MAX_AGE = 15 * 60;

/**
 * La intencion queda ATADA al usuario que la expreso: el valor de la cookie es su id (uuid de Supabase Auth).
 * Asi una intencion que sobrevive (p. ej. quien ya tenia pareja entro desde /unirse y luego cerro sesion en un
 * telefono compartido) no une a OTRA cuenta que inicie sesion despues en ese navegador (auditoria-04 L-1).
 * El id no es secreto; la cookie es httpOnly y solo la fija el servidor tras una accion del propio usuario.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Valor de la cookie de intencion para `userId`, o null si no es un uuid (no se fija nada). */
export function inviteIntentValue(userId: string | null | undefined): string | null {
  return typeof userId === 'string' && UUID_RE.test(userId) ? userId.toLowerCase() : null;
}

/** true solo si la cookie de intencion pertenece al usuario de la sesion actual. */
export function hasInviteIntent(cookieValue: string | undefined, userId: string | null | undefined): boolean {
  const expected = inviteIntentValue(userId);
  return expected !== null && typeof cookieValue === 'string' && cookieValue.toLowerCase() === expected;
}
/** Campo oculto de los formularios embebidos en /unirse (signup/login). Solo cuenta si ademas hay cookie de invitacion. */
export const INVITE_FORM_FIELD = 'fromInvite';

export const JOIN_PAGE_PATH = '/unirse';
export const JOIN_HANDLER_PATH = '/onboarding/enlace';

/**
 * Formato estricto del codigo en el enlace: exactamente 10 simbolos del alfabeto de create_invitation.
 * Se tolera minuscula (apps de mensajeria) pero NINGUN otro caracter: guiones, espacios, %xx, etc. se
 * rechazan. Devuelve el codigo en mayusculas o null.
 */
const linkCodeSchema = z
  .string()
  .max(INVITATION_CODE_LENGTH)
  .transform((v) => v.toUpperCase())
  .pipe(z.string().length(INVITATION_CODE_LENGTH).regex(new RegExp(`^[${INVITATION_ALPHABET}]+$`)));

export function parseInviteCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const parsed = linkCodeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Enlace de invitacion. Se construye en SERVIDOR con el origen configurado (NEXT_PUBLIC_SITE_URL),
 * nunca con cabeceras Host/Origin (host header injection). Devuelve null si el codigo no tiene el
 * formato esperado o si no hay origen confiable (produccion sin NEXT_PUBLIC_SITE_URL).
 */
export function buildInviteLink(code: string, origin: string | null = siteOrigin()): string | null {
  const valid = parseInviteCode(code);
  if (!valid || !origin) return null;
  return new URL(`${JOIN_PAGE_PATH}/${encodeURIComponent(valid)}`, origin).toString();
}

/** Atributos de la cookie de invitacion (secure solo en produccion para poder probar en http://localhost). */
export function inviteCookieOptions(nodeEnv: string | undefined = process.env.NODE_ENV) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: nodeEnv === 'production',
    path: '/',
    maxAge: INVITE_COOKIE_MAX_AGE,
  };
}

/** Intencion: cookie corta, httpOnly, mismos atributos que la de invitacion pero 15 min. */
export function inviteIntentCookieOptions(nodeEnv: string | undefined = process.env.NODE_ENV) {
  return { ...inviteCookieOptions(nodeEnv), maxAge: INVITE_INTENT_COOKIE_MAX_AGE };
}

/* ---------------------------------------------------------------- decision del flujo de union */

export type InviteFlowDecision =
  /** Sesion sin pareja + invitacion + intencion: llamar a accept_invitation. */
  | 'join-now'
  /** Sesion sin pareja + invitacion SIN intencion: pedir confirmacion al usuario. */
  | 'confirm'
  /** Sesion con pareja + invitacion: avisar y limpiar. */
  | 'already-in-couple'
  /** Sin sesion + invitacion: mostrar registro / login embebidos. */
  | 'show-forms'
  /** Sin cookie de invitacion (la intencion sola no hace nada): ignorar y limpiar. */
  | 'ignore';

export interface InviteFlowInput {
  hasInvite: boolean;
  hasIntent: boolean;
  hasSession: boolean;
  hasMembership: boolean;
}

/**
 * Unica fuente de verdad. Invariante de seguridad: 'join-now' exige invitacion Y intencion Y sesion Y
 * ausencia de pareja; sin intencion NUNCA se une (el enlace por si solo no basta).
 */
export function inviteFlowDecision({
  hasInvite,
  hasIntent,
  hasSession,
  hasMembership,
}: InviteFlowInput): InviteFlowDecision {
  if (!hasInvite) return 'ignore';
  if (!hasSession) return 'show-forms';
  if (hasMembership) return 'already-in-couple';
  return hasIntent ? 'join-now' : 'confirm';
}

/**
 * Cookies a borrar segun la rama. 'confirm' conserva la invitacion (hace falta para decidir) y
 * 'show-forms' conserva ambas (la intencion cubre la confirmacion de correo durante 15 min).
 */
export function inviteCookiesToClear(decision: InviteFlowDecision): { invite: boolean; intent: boolean } {
  switch (decision) {
    case 'join-now':
    case 'already-in-couple':
    case 'ignore':
      return { invite: true, intent: true };
    case 'confirm':
    case 'show-forms':
      return { invite: false, intent: false };
  }
}

/** Clave corta de ?aviso= en /unirse (nunca se refleja el valor recibido). */
export const ALREADY_IN_COUPLE_NOTICE = 'en-pareja';

/** Destino del handler /onboarding/enlace en las ramas que NO intentan unir. */
export function nonJoinRedirectPath(decision: Exclude<InviteFlowDecision, 'join-now'>): string {
  switch (decision) {
    case 'confirm':
    case 'show-forms':
      return JOIN_PAGE_PATH;
    case 'already-in-couple':
      return `${JOIN_PAGE_PATH}?aviso=${ALREADY_IN_COUPLE_NOTICE}`;
    case 'ignore':
      return '/onboarding';
  }
}

export type JoinFailure = 'invalid' | 'rate_limited' | 'already_in_couple' | 'error';
export type JoinOutcome = { kind: 'joined' } | { kind: 'failed'; reason: JoinFailure };

/**
 * Resultado de accept_invitation -> desenlace. NULL (invalido/usado/vencido) y formato malo se
 * tratan igual: no se revela si el codigo existe.
 */
export function classifyJoinResult(
  coupleId: string | null | undefined,
  error: { message?: string } | null | undefined,
): JoinOutcome {
  if (error) {
    const key = error.message?.trim();
    if (key === 'too_many_attempts') return { kind: 'failed', reason: 'rate_limited' };
    if (key === 'already_in_couple') return { kind: 'failed', reason: 'already_in_couple' };
    return { kind: 'failed', reason: 'error' };
  }
  return coupleId ? { kind: 'joined' } : { kind: 'failed', reason: 'invalid' };
}

/** Claves cortas en ?enlace= (nunca el codigo). */
const NOTICE_KEYS = {
  invalid: 'invalido',
  rate_limited: 'espera',
  error: 'error',
} as const;

export type InviteNoticeKey = (typeof NOTICE_KEYS)[keyof typeof NOTICE_KEYS];

export const INVITE_NOTICE_MESSAGES: Record<InviteNoticeKey, string> = {
  invalido: 'El enlace no es válido o ya venció. Pídele a tu pareja uno nuevo o escribe el código a mano.',
  espera: 'Demasiados intentos con códigos incorrectos. Espera 15 minutos e inténtalo de nuevo.',
  error: 'No pudimos unirte con el enlace. Inténtalo de nuevo o escribe el código a mano.',
};

export const ALREADY_IN_COUPLE_MESSAGE = 'Ya perteneces a una pareja.';

/** Mensaje para ?enlace=<clave>; clave desconocida -> null (se ignora; nunca se refleja el valor). */
export function inviteNoticeMessage(key: string | undefined): string | null {
  if (key && Object.prototype.hasOwnProperty.call(INVITE_NOTICE_MESSAGES, key)) {
    return INVITE_NOTICE_MESSAGES[key as InviteNoticeKey];
  }
  return null;
}

/**
 * Destino tras intentar la union. Exito -> perfil obligatorio. already_in_couple -> inicio (ya tiene
 * pareja: /onboarding lo mandaria alli de todos modos). Fallos -> /onboarding con la opcion normal.
 */
export function joinRedirectPath(outcome: JoinOutcome, profilePath: string): string {
  if (outcome.kind === 'joined') return profilePath;
  if (outcome.reason === 'already_in_couple') return '/';
  return `/onboarding?enlace=${NOTICE_KEYS[outcome.reason]}`;
}
