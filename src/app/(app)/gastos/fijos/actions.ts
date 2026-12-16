'use server';

import { revalidatePath } from 'next/cache';
import { isValidIsoDate, todayIn } from '@/lib/dates';
import { dbErrorMessage } from '@/lib/errors';
import { isAllowedPayer } from '@/lib/expenses';
import { fromCents, toCents } from '@/lib/money';
import { getMoneyFormat } from '@/lib/money-server';
import { addMonths, dueDateFor, monthStartOf, pendingOccurrences, startMonthAfter } from '@/lib/recurring';
import { loadRecurring } from '@/lib/recurring-data';
import { scheduleNotify } from '@/lib/push-schedule';
import { requireMembership } from '@/lib/session';
import { EXPENSE_MIN_DATE, fieldErrors, moneyField, recurringSchema, updateRecurringSchema, uuidField } from '@/lib/validation';

export type RecurringField = 'amount' | 'categoryId' | 'paidBy' | 'dayOfMonth' | 'note' | 'id';

export interface RecurringResult {
  ok?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<RecurringField, string>>;
}

export interface RecurringInput {
  amount: string;
  categoryId: string;
  paidBy: string;
  dayOfMonth: number | string;
  note?: string;
  /** Solo al repetir un gasto recien guardado: fecha de ESE gasto; el fijo empieza el mes siguiente. */
  startAfterSpentOn?: string;
}

type Session = Awaited<ReturnType<typeof requireMembership>>;

/** La categoria debe ser de la pareja de la SESION y estar activa; el pagador, miembro ACTIVO. */
async function checkRefs(s: Session, categoryId: string, paidBy: string): Promise<RecurringResult | null> {
  if (!isAllowedPayer(paidBy, s.members.map((m) => m.user_id))) return { fieldErrors: { paidBy: 'Elige quién paga' } };
  const { data: category, error } = await s.supabase
    .from('categories')
    .select('id, is_active')
    .eq('id', categoryId)
    .eq('couple_id', s.coupleId)
    .maybeSingle();
  if (error) return { error: dbErrorMessage(error) };
  if (!category || !category.is_active) return { fieldErrors: { categoryId: 'Elige una categoría válida' } };
  return null;
}

export async function createRecurringAction(input: RecurringInput): Promise<RecurringResult> {
  const s = await requireMembership();
  const money = await getMoneyFormat();
  const parsed = recurringSchema(money).safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors<RecurringField>(parsed.error) };
  const d = parsed.data;
  const bad = await checkRefs(s, d.categoryId, d.paidBy);
  if (bad) return bad;

  // Mes de inicio (lo decide el servidor): al repetir un gasto recien guardado, el mes siguiente; si se crea desde la pagina de
  // fijos, este mes solo si su dia todavia no llego (si ya paso, empieza el mes que viene para no pedir un gasto ya ocurrido).
  const today = todayIn(s.couple.timeZone);
  let startMonth: string;
  // La fecha del gasto recien guardado debe ser una fecha valida, no futura y no demasiado antigua (mismas reglas que un gasto).
  const after = input.startAfterSpentOn;
  if (after && isValidIsoDate(after) && after >= EXPENSE_MIN_DATE && after <= today) {
    startMonth = startMonthAfter(after);
  } else {
    const thisMonth = monthStartOf(today);
    startMonth = dueDateFor(thisMonth, d.dayOfMonth) > today ? thisMonth : addMonths(thisMonth, 1);
  }

  const { error } = await s.supabase.from('recurring_expenses').insert({
    couple_id: s.coupleId,
    category_id: d.categoryId,
    paid_by: d.paidBy,
    amount: fromCents(d.amount),
    day_of_month: d.dayOfMonth,
    note: d.note,
    start_month: startMonth,
  });
  if (error) return { error: dbErrorMessage(error) };
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function updateRecurringAction(input: RecurringInput & { id: string; isActive: boolean }): Promise<RecurringResult> {
  const s = await requireMembership();
  const money = await getMoneyFormat();
  const parsed = updateRecurringSchema(money).safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors<RecurringField>(parsed.error) };
  const d = parsed.data;
  const bad = await checkRefs(s, d.categoryId, d.paidBy);
  if (bad) return bad;

  const { data, error } = await s.supabase
    .from('recurring_expenses')
    .update({
      category_id: d.categoryId,
      paid_by: d.paidBy,
      amount: fromCents(d.amount),
      day_of_month: d.dayOfMonth,
      note: d.note,
      is_active: d.isActive,
    })
    .eq('id', d.id)
    .eq('couple_id', s.coupleId)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!data || data.length === 0) return { error: 'No encontramos ese gasto fijo.' };
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function deleteRecurringAction(id: string): Promise<RecurringResult> {
  const s = await requireMembership();
  const parsed = uuidField.safeParse(id);
  if (!parsed.success) return { error: 'No encontramos ese gasto fijo.' };
  const { error } = await s.supabase.from('recurring_expenses').delete().eq('id', parsed.data).eq('couple_id', s.coupleId);
  if (error) return { error: dbErrorMessage(error) };
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Confirma un vencimiento PENDIENTE (recalculado aqui con los datos de la pareja de la sesion; nunca se confia en el cliente). */
export async function confirmRecurringAction(input: { recurringId: string; dueMonth: string; amount?: string }): Promise<RecurringResult> {
  const s = await requireMembership();
  const money = await getMoneyFormat();
  const today = todayIn(s.couple.timeZone);
  const data = await loadRecurring(s.supabase, s.coupleId, today);
  const target = pendingOccurrences(data.items, data.resolved, today).find(
    (p) => p.recurringId === input.recurringId && p.dueMonth === input.dueMonth,
  );
  if (!target) return { error: 'Ese gasto fijo ya no está pendiente.' };

  let amount: number | null = null;
  if (input.amount !== undefined && input.amount.trim() !== '') {
    const parsedAmount = moneyField({ positive: true }, money).safeParse(input.amount);
    if (!parsedAmount.success) return { fieldErrors: { amount: parsedAmount.error.issues[0]?.message ?? 'Monto no válido' } };
    amount = fromCents(parsedAmount.data);
  }

  const { error } = await s.supabase.rpc('confirm_recurring', {
    p_recurring_id: target.recurringId,
    p_due_month: target.dueMonth,
    p_spent_on: target.dueDate,
    p_amount: amount,
  });
  if (error) return { error: dbErrorMessage(error) };

  // Aviso a la pareja: el monto confirmado (el habitual o el cambiado) y la categoria del fijo.
  const row = data.rows.find((r) => r.id === target.recurringId);
  if (row) {
    const { data: cat } = await s.supabase.from('categories').select('name').eq('id', row.category_id).eq('couple_id', s.coupleId).maybeSingle();
    scheduleNotify(s, { event: 'recurring', amountCents: amount === null ? toCents(row.amount) : toCents(amount), subject: cat?.name ?? 'Gasto fijo' });
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function skipRecurringAction(input: { recurringId: string; dueMonth: string }): Promise<RecurringResult> {
  const s = await requireMembership();
  const today = todayIn(s.couple.timeZone);
  const data = await loadRecurring(s.supabase, s.coupleId, today);
  const target = pendingOccurrences(data.items, data.resolved, today).find(
    (p) => p.recurringId === input.recurringId && p.dueMonth === input.dueMonth,
  );
  if (!target) return { error: 'Ese gasto fijo ya no está pendiente.' };
  const { error } = await s.supabase.rpc('skip_recurring', { p_recurring_id: target.recurringId, p_due_month: target.dueMonth });
  if (error) return { error: dbErrorMessage(error) };
  revalidatePath('/', 'layout');
  return { ok: true };
}
