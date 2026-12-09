'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ActionState } from '@/lib/action-state';
import { authErrorMessage } from '@/lib/errors';
import {
  INVITE_COOKIE,
  INVITE_FORM_FIELD,
  INVITE_INTENT_COOKIE,
  inviteIntentCookieOptions,
  inviteIntentValue,
} from '@/lib/invite-link';
import { safeNextPath } from '@/lib/routes';
import { authCallbackUrl } from '@/lib/site-url';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';
import { fieldErrors, formToObject, loginSchema, signupSchema } from '@/lib/validation';

const NOT_CONFIGURED = 'La app aún no está conectada a Supabase (falta .env.local).';

/**
 * Intencion de unirse: SOLO si el formulario es el embebido en /unirse (campo oculto) Y hay cookie de
 * invitacion. Se llama justo tras un registro/login exitoso. Una cookie de intencion sin invitacion no hace nada.
 * El valor es el id del usuario que acaba de entrar: no sirve para otra cuenta en el mismo navegador.
 */
async function markJoinIntent(raw: Record<string, string>, userId: string | undefined): Promise<void> {
  if (raw[INVITE_FORM_FIELD] !== '1') return;
  const value = inviteIntentValue(userId);
  if (!value) return;
  const jar = await cookies();
  if (jar.get(INVITE_COOKIE) === undefined) return;
  jar.set(INVITE_INTENT_COOKIE, value, inviteIntentCookieOptions());
}

type LoginField = 'email' | 'password';
type SignupField = 'email' | 'password' | 'confirm';

export async function loginAction(_prev: ActionState<LoginField>, form: FormData): Promise<ActionState<LoginField>> {
  const raw = formToObject(form);
  const parsed = loginSchema.safeParse(raw);
  const values = { email: raw.email ?? '' };
  if (!parsed.success) return { fieldErrors: fieldErrors<LoginField>(parsed.error), values };
  if (!getSupabaseEnv()) return { error: NOT_CONFIGURED, values };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: authErrorMessage(error), values };

  await markJoinIntent(raw, data.user?.id);
  redirect(safeNextPath(raw.next));
}

export async function signupAction(_prev: ActionState<SignupField>, form: FormData): Promise<ActionState<SignupField>> {
  const raw = formToObject(form);
  const parsed = signupSchema.safeParse(raw);
  const values = { email: raw.email ?? '' };
  if (!parsed.success) return { fieldErrors: fieldErrors<SignupField>(parsed.error), values };
  if (!getSupabaseEnv()) return { error: NOT_CONFIGURED, values };

  // Origen desde NEXT_PUBLIC_SITE_URL, nunca desde cabeceras (host header injection).
  // Sin origen confiable se omite y Supabase usa su "Site URL" del dashboard.
  const emailRedirectTo = authCallbackUrl('/onboarding') ?? undefined;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: emailRedirectTo ? { emailRedirectTo } : undefined,
  });
  if (error) return { error: authErrorMessage(error), values };

  // La intencion se fija al enviar el formulario con exito (dura 15 min): cubre tambien la confirmacion de
  // correo si el usuario la abre en este mismo navegador; si no, caera en la pantalla de confirmacion.
  await markJoinIntent(raw, data.user?.id);

  // Con confirmacion de correo activa no hay sesion todavia.
  if (!data.session) {
    return {
      ok: true,
      message: 'Te enviamos un correo para confirmar tu cuenta. Ábrelo desde este teléfono y vuelve aquí.',
      values,
    };
  }
  redirect('/onboarding');
}

/**
 * Login/registro con Google (OAuth con PKCE). El origen del retorno sale de NEXT_PUBLIC_SITE_URL (nunca de cabeceras).
 * El navegador vuelve a /auth/callback?code=..., que canjea el codigo con el code_verifier guardado en ESTE navegador.
 * Quien llega con invitacion cae en /onboarding, que le muestra la pantalla de confirmacion para unirse (no une solo).
 */
export async function googleSignInAction(form: FormData): Promise<void> {
  if (!getSupabaseEnv()) redirect('/login?error=enlace');
  const rawNext = form.get('next');
  const next = safeNextPath(typeof rawNext === 'string' ? rawNext : undefined);
  const redirectTo = authCallbackUrl(next);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: redirectTo ? { redirectTo } : undefined,
  });
  if (error || !data.url) redirect('/login?error=google');
  redirect(data.url);
}

export async function logoutAction(): Promise<void> {
  if (getSupabaseEnv()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
  }
  // Una invitacion/intencion pendiente no debe pasar a la siguiente persona que use este navegador.
  const jar = await cookies();
  jar.delete(INVITE_COOKIE);
  jar.delete(INVITE_INTENT_COOKIE);
  redirect('/login');
}
