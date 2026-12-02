import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { safeNextPath } from '@/lib/routes';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';

const OTP_TYPES: readonly EmailOtpType[] = ['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email'];

/**
 * Destino del enlace de confirmacion de correo. Soporta PKCE (?code=) y token_hash (?token_hash=&type=).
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
