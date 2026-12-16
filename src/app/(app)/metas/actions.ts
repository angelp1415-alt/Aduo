'use server';

import { revalidatePath } from 'next/cache';
import { todayIn } from '@/lib/dates';
import { dbErrorMessage } from '@/lib/errors';
import { fromCents } from '@/lib/money';
import { getMoneyFormat } from '@/lib/money-server';
import { scheduleNotify } from '@/lib/push-schedule';
import { requireMembership } from '@/lib/session';
import { contributionSchema, fieldErrors, goalSchema, updateGoalSchema, uuidField } from '@/lib/validation';

export type GoalField = 'name' | 'target' | 'targetDate' | 'monthly' | 'amount' | 'contributedOn' | 'note' | 'id' | 'goalId';

export interface GoalResult {
  ok?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<GoalField, string>>;
}

export interface GoalInput {
  name: string;
  target: string;
  targetDate?: string;
  monthly?: string;
}

/**
 * Metas de ahorro (2000). Seguridad: la identidad y la pareja salen de la SESION (nunca del cliente); toda consulta filtra por
 * couple_id y la BD aplica RLS + FK compuestas (una meta y su aportante son siempre de la misma pareja).
 */
export async function createGoalAction(input: GoalInput): Promise<GoalResult> {
  const s = await requireMembership();
  const money = await getMoneyFormat();
  const parsed = goalSchema(todayIn(s.couple.timeZone), money).safeParse({ ...input, monthly: input.monthly ?? '' });
  if (!parsed.success) return { fieldErrors: fieldErrors<GoalField>(parsed.error) };
  const d = parsed.data;
  const { error } = await s.supabase.from('goals').insert({
    couple_id: s.coupleId,
    name: d.name,
    target_total: fromCents(d.target),
    monthly_contribution: fromCents(d.monthly),
    target_date: d.targetDate ?? null,
  });
  if (error) return { error: dbErrorMessage(error) };
  revalidatePath('/metas');
  return { ok: true };
}

export async function updateGoalAction(input: GoalInput & { id: string; isPaused: boolean }): Promise<GoalResult> {
  const s = await requireMembership();
  const money = await getMoneyFormat();
  // Al editar, una fecha ya pasada se conserva si no cambio (la meta puede estar atrasada); una fecha NUEVA no puede ser pasada.
  const { data: current, error: currentError } = await s.supabase
    .from('goals')
    .select('target_date')
    .eq('id', typeof input.id === 'string' ? input.id : '')
    .eq('couple_id', s.coupleId)
    .maybeSingle();
  if (currentError) return { error: dbErrorMessage(currentError) };
  const keepsDate = !!current?.target_date && current.target_date === (input.targetDate || null);
  const parsed = updateGoalSchema(keepsDate ? '1900-01-01' : todayIn(s.couple.timeZone), money).safeParse({
    ...input,
    monthly: input.monthly ?? '',
  });
  if (!parsed.success) return { fieldErrors: fieldErrors<GoalField>(parsed.error) };
  const d = parsed.data;
  const { data, error } = await s.supabase
    .from('goals')
    .update({
      name: d.name,
      target_total: fromCents(d.target),
      monthly_contribution: fromCents(d.monthly),
      target_date: d.targetDate ?? null,
      is_paused: d.isPaused,
    })
    .eq('id', d.id)
    .eq('couple_id', s.coupleId)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!data || data.length === 0) return { error: 'No encontramos esa meta.' };
  revalidatePath('/metas');
  return { ok: true };
}

export async function deleteGoalAction(id: string): Promise<GoalResult> {
  const s = await requireMembership();
  const parsed = uuidField.safeParse(id);
  if (!parsed.success) return { error: 'No encontramos esa meta.' };
  const { error } = await s.supabase.from('goals').delete().eq('id', parsed.data).eq('couple_id', s.coupleId);
  if (error) return { error: dbErrorMessage(error) };
  revalidatePath('/metas');
  return { ok: true };
}

export async function addContributionAction(input: {
  goalId: string;
  amount: string;
  contributedOn: string;
  note?: string;
}): Promise<GoalResult> {
  const s = await requireMembership();
  const money = await getMoneyFormat();
  const parsed = contributionSchema(todayIn(s.couple.timeZone), money).safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors<GoalField>(parsed.error) };
  const d = parsed.data;

  // La meta debe ser de la pareja de la sesion.
  const { data: goal, error: goalError } = await s.supabase
    .from('goals')
    .select('id, name')
    .eq('id', d.goalId)
    .eq('couple_id', s.coupleId)
    .maybeSingle();
  if (goalError) return { error: dbErrorMessage(goalError) };
  if (!goal) return { error: 'No encontramos esa meta.' };

  // contributed_by lo pone la BD (auth.uid()); la politica RLS exige que sea quien inserta.
  const { error } = await s.supabase.from('goal_contributions').insert({
    couple_id: s.coupleId,
    goal_id: d.goalId,
    amount: fromCents(d.amount),
    contributed_on: d.contributedOn,
    note: d.note,
  });
  if (error) return { error: dbErrorMessage(error) };
  scheduleNotify(s, { event: 'goal', amountCents: d.amount, subject: goal.name });
  revalidatePath('/metas');
  return { ok: true };
}

export async function deleteContributionAction(id: string): Promise<GoalResult> {
  const s = await requireMembership();
  const parsed = uuidField.safeParse(id);
  if (!parsed.success) return { error: 'No encontramos ese aporte.' };
  const { error } = await s.supabase.from('goal_contributions').delete().eq('id', parsed.data).eq('couple_id', s.coupleId);
  if (error) return { error: dbErrorMessage(error) };
  revalidatePath('/metas');
  return { ok: true };
}
