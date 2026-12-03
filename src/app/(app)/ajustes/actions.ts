'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ActionState } from '@/lib/action-state';
import { currentMonth } from '@/lib/budget';
import { GENERIC_ERROR, rpcErrorMessage } from '@/lib/errors';
import { NO_CHANGES_MESSAGE, financeChanges, formatPct, hundredthsToPct } from '@/lib/finance';
import { loadSettingsForMonth } from '@/lib/finance-data';
import { monthIso } from '@/lib/income';
import { INVITE_COOKIE, INVITE_INTENT_COOKIE } from '@/lib/invite-link';
import { LEFT_REDIRECT_PATH, leaveDecision } from '@/lib/leave-couple';
import { getUser, requireMembership } from '@/lib/session';
import { fieldErrors, financeSettingsSchema } from '@/lib/validation';
import type { SplitModeDb } from '@/lib/supabase/database.types';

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

/* ------------------------------------------------------------------ Fondo comun y reparto (1300) */

export type FinanceField = 'contributionPct' | 'splitMode';

/**
 * Guarda el aporte % y/o el modo de reparto DESDE EL MES ACTUAL (la BD calcula el mes con la zona de la pareja, 1500).
 * - Identidad por sesion (requireMembership: sesion + pareja + perfil completo). La RPC no recibe couple_id.
 * - Revalida con zod y compara con lo vigente HOY: manda a la RPC SOLO los campos que cambiaron (NULL conserva el otro).
 * - Sin cambios => no llama a la RPC (evita nothing_to_change y filas inutiles) y avisa amablemente.
 * - Tras la RPC vuelve a leer la tabla (la RPC devuelve void) y devuelve lo que quedo guardado.
 */
export async function saveFinanceSettingsAction(input: unknown): Promise<ActionState<FinanceField>> {
  const parsed = financeSettingsSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors<FinanceField>(parsed.error) };

  const { supabase, coupleId, couple } = await requireMembership();
  const month = monthIso(currentMonth(couple.timeZone));
  let current;
  try {
    current = await loadSettingsForMonth(supabase, coupleId, month);
  } catch {
    return { error: GENERIC_ERROR };
  }

  // Solo lo que la persona cambio en el formulario (respecto de los valores con que lo abrio) Y difiere de lo vigente:
  // si tu pareja cambio el otro campo mientras tanto, NULL lo conserva en vez de revertirlo con el valor viejo.
  const changes = financeChanges(
    {
      pctHundredths: parsed.data.contributionPct,
      mode: parsed.data.splitMode,
      prevPctHundredths: parsed.data.prevContributionPct,
      prevMode: parsed.data.prevSplitMode,
    },
    current,
  );
  if (changes.pctHundredths === undefined && changes.mode === undefined) return { ok: true, message: NO_CHANGES_MESSAGE };

  const args: { p_contribution_pct?: number; p_split_mode?: SplitModeDb } = {};
  if (changes.pctHundredths !== undefined) args.p_contribution_pct = hundredthsToPct(changes.pctHundredths);
  if (changes.mode !== undefined) args.p_split_mode = changes.mode;

  const { error } = await supabase.rpc('set_finance_settings', args);
  if (error) {
    const key = error.message?.trim();
    if (key === 'invalid_contribution_pct') return { fieldErrors: { contributionPct: rpcErrorMessage(error) } };
    if (key === 'invalid_split_mode') return { fieldErrors: { splitMode: rpcErrorMessage(error) } };
    if (key === 'nothing_to_change') return { ok: true, message: NO_CHANGES_MESSAGE };
    return { error: rpcErrorMessage(error) };
  }

  revalidatePath('/', 'layout');
  // Relee lo guardado (la RPC devuelve void). Si la relectura falla, el cambio ya se hizo: se avisa igual sin valores.
  try {
    const saved = await loadSettingsForMonth(supabase, coupleId, month);
    return {
      ok: true,
      message: 'Fondo común guardado',
      values: { contributionPct: formatPct(saved.pctHundredths), splitMode: saved.mode },
    };
  } catch {
    return { ok: true, message: 'Fondo común guardado' };
  }
}
