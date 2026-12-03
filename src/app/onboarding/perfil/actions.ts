'use server';

import { redirect } from 'next/navigation';
import type { ActionState } from '@/lib/action-state';
import { rpcErrorMessage } from '@/lib/errors';
import { freezePastMonthsBeforeIncomeChange } from '@/lib/income-freeze';
import { fromCents, toCents } from '@/lib/money';
import { getMoneyFormat } from '@/lib/money-server';
import { profilePrefill, profileRedirect } from '@/lib/profile';
import { getMembership, getUser } from '@/lib/session';
import { fieldErrors, formToObject, profileSchema } from '@/lib/validation';

type ProfileField = 'displayName' | 'income';

/**
 * Completa el perfil de quien se unio con un codigo (migracion 0900). UNA sola actualizacion de
 * display_name + monthly_income + profile_completed = true sobre la fila PROPIA: el user_id sale de la
 * sesion validada (getUser), nunca del formulario. RLS limita ademas a la fila propia; el trigger de BD
 * rechaza nombre vacio/'Pareja' (invalid_name) y volver de true a false (invalid_profile_transition).
 *
 * Reingreso (1100, G11): la fila reactivada conserva nombre e ingreso reales con profile_completed = false. Si aqui
 * cambia el ingreso base, se congelan antes los meses pasados con la misma logica que Presupuesto
 * (freezePastMonthsBeforeIncomeChange). Una fila nueva (nombre provisional) no congela nada: comportamiento de 0900.
 */
export async function completeProfileAction(
  _prev: ActionState<ProfileField>,
  form: FormData,
): Promise<ActionState<ProfileField>> {
  const raw = formToObject(form);
  const values = { displayName: raw.displayName ?? '', income: raw.income ?? '' };
  // Monto en la moneda de la pareja a la que ya pertenece + locale de la peticion (igual que el formulario).
  const parsed = profileSchema(await getMoneyFormat()).safeParse(raw);
  if (!parsed.success) return { fieldErrors: fieldErrors<ProfileField>(parsed.error), values };

  const { supabase, user } = await getUser();
  if (!user) redirect('/login');

  const membership = await getMembership();
  if (!membership) redirect('/onboarding');
  // Perfil ya completo: no se vuelve a escribir (evita pisar el ingreso y el error de transicion).
  if (profileRedirect(membership.profileCompleted, 'profile')) redirect('/');

  const { me, coupleId, couple } = membership;
  if (profilePrefill(me)) {
    const freezeError = await freezePastMonthsBeforeIncomeChange(supabase, {
      coupleId,
      userId: user.id,
      oldCents: toCents(me.monthly_income),
      newCents: parsed.data.income,
      timeZone: couple.timeZone,
    });
    if (freezeError) return { error: freezeError, values };
  }

  const { data, error } = await supabase
    .from('couple_members')
    .update({
      display_name: parsed.data.displayName,
      monthly_income: fromCents(parsed.data.income),
      profile_completed: true,
    })
    .eq('couple_id', coupleId)
    .eq('user_id', user.id)
    .is('left_at', null)
    .select('user_id');
  if (error) return { error: rpcErrorMessage(error), values };
  // RLS puede devolver 0 filas sin error: no dar por guardado algo que no se escribio.
  if (!data || data.length === 0) return { error: rpcErrorMessage(null), values };

  redirect('/');
}
