'use server';

import { revalidatePath } from 'next/cache';
import { monthlyAmount, monthRange } from '@/lib/budget';
import { monthOfDate, todayInRD } from '@/lib/dates';
import { dbErrorMessage } from '@/lib/errors';
import { expenseToastMessage } from '@/lib/expenses';
import { fromCents, toCents } from '@/lib/money';
import { requireMembership } from '@/lib/session';
import { expenseSchema, fieldErrors, updateExpenseSchema, uuidField } from '@/lib/validation';

export type ExpenseField = 'amount' | 'categoryId' | 'paidBy' | 'spentOn' | 'note' | 'id';

export interface ExpenseActionResult {
  ok?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<ExpenseField, string>>;
  /** Solo al crear: datos para el toast ("Deshacer" borra `id`). */
  created?: { id: string; toast: string; status: 'ok' | 'warn' | 'over' | 'paid' };
}

export interface ExpenseInput {
  amount: string;
  categoryId: string;
  paidBy: string;
  spentOn: string;
  note?: string;
}

/**
 * Seguridad (ademas de RLS y las FK compuestas de la BD):
 *  - zod valida monto > 0 con max 2 decimales, fecha real y no futura (HOY EN RD, calculado aqui),
 *  - la categoria debe ser de la pareja de la SESION (filtro por couple_id; nunca del cliente),
 *  - quien pago debe ser uno de los 2 miembros de la pareja de la sesion.
 * `spent_on` se envia SIEMPRE explicito: el default `current_date` de la BD es UTC.
 */
async function checkOwnership(
  supabase: Awaited<ReturnType<typeof requireMembership>>['supabase'],
  coupleId: string,
  memberIds: string[],
  categoryId: string,
  paidBy: string,
  opts: { requireActive: boolean },
): Promise<{ error?: ExpenseActionResult; category?: { id: string; name: string; planned_amount: number | string; frequency: 'mensual' | 'anual' } }> {
  if (!memberIds.includes(paidBy)) return { error: { fieldErrors: { paidBy: 'Elige quién pagó' } } };

  const { data: category, error } = await supabase
    .from('categories')
    .select('id, name, planned_amount, frequency, is_active')
    .eq('id', categoryId)
    .eq('couple_id', coupleId)
    .maybeSingle();
  if (error) return { error: { error: dbErrorMessage(error) } };
  if (!category || (opts.requireActive && !category.is_active)) {
    return { error: { fieldErrors: { categoryId: 'Elige una categoría válida' } } };
  }
  return { category };
}

export async function createExpenseAction(input: ExpenseInput): Promise<ExpenseActionResult> {
  const parsed = expenseSchema(todayInRD()).safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors<ExpenseField>(parsed.error) };
  const data = parsed.data;

  const { supabase, coupleId, members } = await requireMembership();
  const checked = await checkOwnership(
    supabase,
    coupleId,
    members.map((m) => m.user_id),
    data.categoryId,
    data.paidBy,
    { requireActive: true },
  );
  if (checked.error || !checked.category) return checked.error ?? { error: 'No encontramos esa categoría.' };
  const category = checked.category;

  // created_by lo pone la BD (default auth.uid()) y la politica RLS exige que sea el usuario.
  const { data: inserted, error } = await supabase
    .from('expenses')
    .insert({
      couple_id: coupleId,
      category_id: category.id,
      paid_by: data.paidBy,
      amount: fromCents(data.amount),
      spent_on: data.spentOn,
      note: data.note,
    })
    .select('id')
    .single();
  if (error || !inserted) return { error: dbErrorMessage(error) };

  // Porcentaje de la categoria en el mes del gasto, para el aviso de umbral del toast.
  const { start, end } = monthRange(monthOfDate(data.spentOn));
  const { data: rows } = await supabase
    .from('expenses')
    .select('amount')
    .eq('couple_id', coupleId)
    .eq('category_id', category.id)
    .gte('spent_on', start)
    .lt('spent_on', end);
  const spent = (rows ?? []).reduce((acc, r) => acc + toCents(r.amount), 0);
  const planned = monthlyAmount(toCents(category.planned_amount), category.frequency);
  const toast = expenseToastMessage(category.name, spent, planned);

  revalidatePath('/', 'layout');
  return { ok: true, created: { id: inserted.id, toast: toast.text, status: toast.status } };
}

export async function updateExpenseAction(input: ExpenseInput & { id: string }): Promise<ExpenseActionResult> {
  const parsed = updateExpenseSchema(todayInRD()).safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors<ExpenseField>(parsed.error) };
  const data = parsed.data;

  const { supabase, coupleId, members } = await requireMembership();
  const checked = await checkOwnership(
    supabase,
    coupleId,
    members.map((m) => m.user_id),
    data.categoryId,
    data.paidBy,
    { requireActive: false },
  );
  if (checked.error) return checked.error;

  const { data: updated, error } = await supabase
    .from('expenses')
    .update({
      category_id: data.categoryId,
      paid_by: data.paidBy,
      amount: fromCents(data.amount),
      spent_on: data.spentOn,
      note: data.note,
    })
    .eq('id', data.id)
    .eq('couple_id', coupleId)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!updated || updated.length === 0) return { error: 'No encontramos ese gasto.' };

  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Tambien es el "Deshacer" del toast: borra el gasto recien creado. */
export async function deleteExpenseAction(id: string): Promise<ExpenseActionResult> {
  const parsedId = uuidField.safeParse(id);
  if (!parsedId.success) return { error: 'Gasto no válido.' };

  const { supabase, coupleId } = await requireMembership();
  const { data: deleted, error } = await supabase
    .from('expenses')
    .delete()
    .eq('id', parsedId.data)
    .eq('couple_id', coupleId)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!deleted || deleted.length === 0) return { error: 'No encontramos ese gasto.' };

  revalidatePath('/', 'layout');
  return { ok: true };
}

