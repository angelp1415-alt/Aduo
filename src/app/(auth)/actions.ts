'use server';

import { redirect } from 'next/navigation';
import type { ActionState } from '@/lib/action-state';
import { authErrorMessage } from '@/lib/errors';
import { safeNextPath } from '@/lib/routes';
import { authCallbackUrl } from '@/lib/site-url';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';
import { fieldErrors, formToObject, loginSchema, signupSchema } from '@/lib/validation';

const NOT_CONFIGURED = 'La app aún no está conectada a Supabase (falta .env.local).';

type LoginField = 'email' | 'password';
type SignupField = 'email' | 'password' | 'confirm';

export async function loginAction(_prev: ActionState<LoginField>, form: FormData): Promise<ActionState<LoginField>> {
  const raw = formToObject(form);
  const parsed = loginSchema.safeParse(raw);
  const values = { email: raw.email ?? '' };
  if (!parsed.success) return { fieldErrors: fieldErrors<LoginField>(parsed.error), values };
  if (!getSupabaseEnv()) return { error: NOT_CONFIGURED, values };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: authErrorMessage(error), values };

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

export async function logoutAction(): Promise<void> {
  if (getSupabaseEnv()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
  }
  redirect('/login');
}
