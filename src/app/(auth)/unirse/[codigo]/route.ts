import { NextResponse, type NextRequest } from 'next/server';
import {
  INVITE_COOKIE,
  INVITE_INTENT_COOKIE,
  JOIN_PAGE_PATH,
  inviteCookieOptions,
  parseInviteCode,
} from '@/lib/invite-link';

/**
 * Entrada del enlace de invitacion: GET /unirse/<CODIGO>.
 *
 * - Valida el formato (10 simbolos del alfabeto de create_invitation) y guarda el codigo SOLO en una
 *   cookie httpOnly; no consume la invitacion (un GET de una vista previa de WhatsApp no la gasta).
 * - Redirige a /unirse SIN el codigo en la URL: no queda en el historial, capturas ni Referer.
 * - Formato invalido -> /unirse sin cookie y sin eco del valor.
 * - La cabecera global Referrer-Policy de next.config.ts pisaba el 'no-referrer' de abajo; se corrige con una regla
 *   especifica para /unirse/:codigo en headers() (ver next.config.ts y docs/despliegue.md). El codigo no esta en la URL final.
 * - Nunca se registra el codigo en logs.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  const code = parseInviteCode(codigo);

  const url = request.nextUrl.clone();
  url.pathname = JOIN_PAGE_PATH;
  url.search = '';
  const response = NextResponse.redirect(url);

  // Abrir un enlace NUNCA conserva una intencion previa: un enlace ajeno no puede reutilizarla.
  response.cookies.delete(INVITE_INTENT_COOKIE);
  if (code) {
    response.cookies.set(INVITE_COOKIE, code, inviteCookieOptions());
  } else {
    // Un enlace manipulado no debe dejar una invitacion anterior "a medias" ni confundir al usuario.
    response.cookies.delete(INVITE_COOKIE);
  }

  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
