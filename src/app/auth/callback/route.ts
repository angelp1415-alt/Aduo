import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { safeNextPath } from '@/lib/routes';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';

/**
 * Solo los tipos que esta app envia. La app NO usa magic link, OTP por correo, invitaciones de admin,
 * recuperacion ni cambio de correo: aceptarlos aqui permitia "login CSRF" (auditoria-04 M-1). Cualquiera puede
 * pedir con la anon key un magic link / reset para SU propia cuenta, copiar el token_hash de su correo y mandar
 * a la victima `/auth/callback?token_hash=...&type=magiclink`: un GET en NUESTRO dominio que la dejaba con la
 * sesion del atacante (lo que anote despues lo lee el atacante). 'signup' se conserva por si se reactiva
 * "Confirm email" con una plantilla token_hash (la plantilla por defecto usa PKCE: rama ?code=, que exige el
 * code_verifier guardado en el navegador que se registro, asi que un code ajeno no sirve).
 * Si algun dia se agrega recuperacion de contrasena, anadir 'recovery' junto con una confirmacion explicita.
 */
const OTP_TYPES: readonly EmailOtpType[] = ['signup'];

/**
 * Destino del enlace de confirmacion de correo. Soporta PKCE (?code=) y token_hash (?token_hash=&type=signup).
 * Agregar <origen>/auth/callback a "Redirect URLs" en Supabase Auth.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const next = safeNextPath(searchParams.get('next'));
  const fail = () => NextResponse.redirect(new URL('/login?error=enlace', request.url));

  if (!getSupabaseEnv()) return fail();
  const supabase = await createClient();

  const code = searchParams.get('code');
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return error ? fail() : NextResponse.redirect(new URL(next, request.url));
  }

  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  if (tokenHash && type && (OTP_TYPES as readonly string[]).includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: type as EmailOtpType });
    return error ? fail() : NextResponse.redirect(new URL(next, request.url));
  }

  return fail();
}
