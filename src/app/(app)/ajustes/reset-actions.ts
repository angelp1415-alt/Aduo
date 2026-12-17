'use server';

import { revalidatePath } from 'next/cache';
import { dbErrorMessage } from '@/lib/errors';
import { isResetConfirmation } from '@/lib/reset-space';
import { requireMembership } from '@/lib/session';

export interface ResetResult {
  ok?: boolean;
  error?: string;
}

/**
 * Empezar de cero: borra todos los datos del espacio de la SESION y lo deja como nuevo. Solo si la persona esta sola (modo Personal
 * o su pareja ya salio). Doble guarda: se valida aqui (sesion, "solo yo" y confirmacion escrita) y la BD lo exige otra vez
 * (reset_my_space lanza not_alone). La identidad sale de la sesion; no hay ningun id que el cliente pueda manipular.
 */
export async function resetMySpaceAction(confirmation: string): Promise<ResetResult> {
  const s = await requireMembership();
  if (!s.isPersonal) return { error: 'Solo puedes empezar de cero cuando eres la única persona en el espacio.' };
  if (typeof confirmation !== 'string' || !isResetConfirmation(confirmation)) {
    return { error: 'Escribe REINICIAR para confirmar.' };
  }
  const { error } = await s.supabase.rpc('reset_my_space');
  if (error) return { error: dbErrorMessage(error) };
  revalidatePath('/', 'layout');
  return { ok: true };
}
