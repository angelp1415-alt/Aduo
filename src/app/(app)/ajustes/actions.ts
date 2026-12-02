'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { INVITE_COOKIE, INVITE_INTENT_COOKIE } from '@/lib/invite-link';
import { LEFT_REDIRECT_PATH, leaveDecision } from '@/lib/leave-couple';
import { getUser } from '@/lib/session';

/**
 * Salir de la pareja (migracion 1100, caso A). La identidad sale SIEMPRE de la sesion validada (getUser):
 * leave_couple() no recibe parametros y el cliente nunca manda un user_id.
 *
 * - No usa requireMembership(): un doble clic o una segunda pestana llegan aqui cuando la fila ya no esta activa
 *   y deben terminar igual (not_in_couple = "ya saliste"), no rebotar por el gate.
 * - Borra las cookies de invitacion e intencion igual que logoutAction: una invitacion pendiente no debe sobrevivir
 *   a la pareja de la que se salio ni pasar a otra cuenta de este navegador.
 * - Exito: revalida y redirige a /onboarding con un aviso (clave corta en la URL, sin datos).
 * Devuelve un error solo si la salida fallo; en ese caso no se borra nada ni se navega.
 */
export async function leaveCoupleAction(): Promise<{ error: string } | void> {
  const { supabase, user } = await getUser();
  if (!user) redirect('/login');

  const { error } = await supabase.rpc('leave_couple');
  const decision = leaveDecision(error);
  if (decision.kind === 'login') redirect('/login');
  if (decision.kind === 'error') return { error: decision.message };

  const jar = await cookies();
  jar.delete(INVITE_COOKIE);
  jar.delete(INVITE_INTENT_COOKIE);
  revalidatePath('/', 'layout');
  redirect(LEFT_REDIRECT_PATH);
}
