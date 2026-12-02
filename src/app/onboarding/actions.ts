'use server';

import { redirect } from 'next/navigation';
import type { ActionState } from '@/lib/action-state';
import { rpcErrorMessage } from '@/lib/errors';
import { fromCents } from '@/lib/money';
import { PROFILE_PATH } from '@/lib/profile';
import { getUser } from '@/lib/session';
import { createCoupleSchema, fieldErrors, formToObject, joinCoupleSchema } from '@/lib/validation';

type CreateField = 'coupleName' | 'displayName' | 'income';
type JoinField = 'code';

export async function createCoupleAction(
  _prev: ActionState<CreateField>,
  form: FormData,
): Promise<ActionState<CreateField>> {
  const raw = formToObject(form);
  const values = { coupleName: raw.coupleName ?? '', displayName: raw.displayName ?? '', income: raw.income ?? '' };
  const parsed = createCoupleSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: fieldErrors<CreateField>(parsed.error), values };

  const { supabase, user } = await getUser();
  if (!user) redirect('/login');

  const { error } = await supabase.rpc('create_couple', {
    p_name: parsed.data.coupleName,
    p_display_name: parsed.data.displayName,
    p_monthly_income: fromCents(parsed.data.income),
  });
  if (error) {
    if (error.message === 'already_in_couple') redirect('/');
    return { error: rpcErrorMessage(error), values };
  }
  redirect('/pareja/invitar?nuevo=1');
}

export async function joinCoupleAction(_prev: ActionState<JoinField>, form: FormData): Promise<ActionState<JoinField>> {
  const raw = formToObject(form);
  const values = { code: raw.code ?? '' };
  const parsed = joinCoupleSchema.safeParse(raw);
  if (!parsed.success) return { fieldErrors: fieldErrors<JoinField>(parsed.error), values };

  const { supabase, user } = await getUser();
  if (!user) redirect('/login');

  const { data: coupleId, error } = await supabase.rpc('accept_invitation', { p_code: parsed.data.code });
  if (error) {
    if (error.message === 'already_in_couple') redirect('/');
    return { error: rpcErrorMessage(error), values };
  }
  // Desde la migracion 0600 un codigo invalido/usado/expirado devuelve NULL (el intento
  // fallido queda registrado para el limite anti fuerza bruta) en vez de lanzar.
  if (!coupleId) return { error: rpcErrorMessage({ message: 'invalid_or_expired_invitation' }), values };

  // Desde 0900 accept_invitation crea la fila con profile_completed = false: nombre e ingreso son
  // un paso obligatorio aparte (/onboarding/perfil), y el gate del layout (app) lo exige.
  redirect(PROFILE_PATH);
}
