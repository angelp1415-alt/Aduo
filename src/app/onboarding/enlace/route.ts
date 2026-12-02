import { NextResponse, type NextRequest } from 'next/server';
import {
  INVITE_COOKIE,
  INVITE_INTENT_COOKIE,
  classifyJoinResult,
  hasInviteIntent,
  inviteCookiesToClear,
  inviteFlowDecision,
  joinRedirectPath,
  nonJoinRedirectPath,
  parseInviteCode,
  type JoinOutcome,
} from '@/lib/invite-link';
import { PROFILE_PATH } from '@/lib/profile';
import { getMembership, getUser } from '@/lib/session';
import { getSupabaseEnv } from '@/lib/supabase/env';

/**
 * Union por enlace. Es el UNICO lugar que consume las cookies de invitacion e intencion.
 *
 * El enlace por si solo NO une: accept_invitation solo se llama si estan AMBAS cookies
 * (`pareja_invite` + `pareja_invite_intent`), hay sesion y no hay pareja (inviteFlowDecision). La intencion
 * la establecen unicamente los formularios de /unirse (signup/login) y el boton "Si, unirme".
 *
 * Es un route handler (no la pagina) porque un Server Component no puede borrar cookies. Al intentar la
 * union (exito o fallo) se borran las dos cookies: un intento por intencion, sin bucles de redirect.
 * Ruta privada: el proxy exige sesion. Nunca se registra el codigo.
 */
export async function GET(request: NextRequest) {
  const rawCode = request.cookies.get(INVITE_COOKIE)?.value;
  const rawIntent = request.cookies.get(INVITE_INTENT_COOKIE)?.value;

  let hasSession = false;
  let hasIntent = false;
  let hasMembership = false;
  let lookupFailed = false;
  if (getSupabaseEnv()) {
    try {
      const { user } = await getUser();
      hasSession = user !== null;
      // La intencion solo cuenta si la expreso el usuario de ESTA sesion (auditoria-04 L-1).
      hasIntent = hasInviteIntent(rawIntent, user?.id);
      hasMembership = hasSession && (await getMembership()) !== null;
    } catch {
      lookupFailed = true;
    }
  }

  const decision = inviteFlowDecision({
    hasInvite: rawCode !== undefined,
    hasIntent,
    hasSession,
    hasMembership,
  });

  let target: string;
  if (decision === 'join-now') {
    let outcome: JoinOutcome = { kind: 'failed', reason: 'invalid' };
    const code = parseInviteCode(rawCode);
    // Formato invalido: no se llama a la RPC (no gasta intentos del limite anti fuerza bruta).
    if (code) {
      try {
        const { supabase } = await getUser();
        const { data, error } = await supabase.rpc('accept_invitation', { p_code: code });
        outcome = classifyJoinResult(data, error);
      } catch {
        outcome = { kind: 'failed', reason: 'error' };
      }
    }
    target = joinRedirectPath(outcome, PROFILE_PATH);
  } else {
    target = nonJoinRedirectPath(decision);
  }

  // Fallo al consultar sesion/pareja: no se intenta unir; se limpian las cookies y se vuelve a /onboarding.
  const clear = lookupFailed ? { invite: true, intent: true } : inviteCookiesToClear(decision);
  const response = NextResponse.redirect(new URL(lookupFailed ? '/onboarding?enlace=error' : target, request.nextUrl));
  if (clear.invite) response.cookies.delete(INVITE_COOKIE);
  if (clear.intent) response.cookies.delete(INVITE_INTENT_COOKIE);
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
