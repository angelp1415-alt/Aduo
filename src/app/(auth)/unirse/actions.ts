'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  INVITE_COOKIE,
  INVITE_INTENT_COOKIE,
  JOIN_HANDLER_PATH,
  JOIN_PAGE_PATH,
  inviteIntentCookieOptions,
  inviteIntentValue,
} from '@/lib/invite-link';
import { LOGIN_PATH } from '@/lib/routes';
import { getUser } from '@/lib/session';
import { getSupabaseEnv } from '@/lib/supabase/env';

/**
 * "Si, unirme": intencion explicita de un usuario CON sesion. Es una Server Action (POST), no un enlace:
 * Next.js la protege contra CSRF comparando Origin con Host, asi que otro sitio no puede dispararla.
 * Solo establece la intencion; la union la hace el mismo handler de siempre (/onboarding/enlace), que
 * vuelve a comprobar sesion, pareja y ambas cookies.
 */
export async function confirmJoinAction(): Promise<void> {
  if (!getSupabaseEnv()) redirect(JOIN_PAGE_PATH);
  const { user } = await getUser();
  if (!user) redirect(LOGIN_PATH);

  const jar = await cookies();
  const value = inviteIntentValue(user.id);
  if (jar.get(INVITE_COOKIE) === undefined || !value) redirect(JOIN_PAGE_PATH);
  jar.set(INVITE_INTENT_COOKIE, value, inviteIntentCookieOptions());
  redirect(JOIN_HANDLER_PATH);
}

/** "No, ahora no": borra la invitacion (y cualquier intencion) y sigue el flujo normal de onboarding. */
export async function declineJoinAction(): Promise<void> {
  const jar = await cookies();
  jar.delete(INVITE_COOKIE);
  jar.delete(INVITE_INTENT_COOKIE);
  redirect('/onboarding');
}
