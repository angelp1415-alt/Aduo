'use server';

import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/lib/action-state';
import { dbErrorMessage } from '@/lib/errors';
import { fromCents } from '@/lib/money';
import { requireMembership } from '@/lib/session';
import {
  createCategorySchema,
  fieldErrors,
  formToObject,
  updateCategorySchema,
  updateIncomeSchema,
  uuidField,
} from '@/lib/validation';

export type IncomeField = 'displayName' | 'income';
export type CategoryField = 'id' | 'groupId' | 'name' | 'planned' | 'frequency';

/**
 * Todas las acciones revalidan en servidor (zod) y filtran por couple_id del usuario
 * ademas de RLS (defensa en profundidad). Nunca confiar en couple_id enviado por el cliente.
 */

export async function updateMyIncomeAction(
  _prev: ActionState<IncomeField>,
  form: FormData,
): Promise<ActionState<IncomeField>> {
  const parsed = updateIncomeSchema.safeParse(formToObject(form));
  if (!parsed.success) return { fieldErrors: fieldErrors<IncomeField>(parsed.error) };

  const { supabase, user, coupleId } = await requireMembership();
  const { error } = await supabase
    .from('couple_members')
    .update({ display_name: parsed.data.displayName, monthly_income: fromCents(parsed.data.income) })
    .eq('couple_id', coupleId)
    .eq('user_id', user.id);
  if (error) return { error: dbErrorMessage(error) };

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Ingreso actualizado' };
}

export async function updateCategoryAction(
  _prev: ActionState<CategoryField>,
  form: FormData,
): Promise<ActionState<CategoryField>> {
  const parsed = updateCategorySchema.safeParse(formToObject(form));
  if (!parsed.success) return { fieldErrors: fieldErrors<CategoryField>(parsed.error) };

  const { supabase, coupleId } = await requireMembership();
  const { data, error } = await supabase
    .from('categories')
    .update({
      name: parsed.data.name,
      planned_amount: fromCents(parsed.data.planned),
      frequency: parsed.data.frequency,
    })
    .eq('id', parsed.data.id)
    .eq('couple_id', coupleId)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!data || data.length === 0) return { error: 'No encontramos esa categoría.' };

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Categoría guardada' };
}

export async function createCategoryAction(
  _prev: ActionState<CategoryField>,
  form: FormData,
): Promise<ActionState<CategoryField>> {
  const parsed = createCategorySchema.safeParse(formToObject(form));
  if (!parsed.success) return { fieldErrors: fieldErrors<CategoryField>(parsed.error) };

  const { supabase, coupleId } = await requireMembership();

  // El grupo debe ser de la pareja (la FK compuesta tambien lo garantiza).
  const { data: group, error: groupError } = await supabase
    .from('budget_groups')
    .select('id')
    .eq('id', parsed.data.groupId)
    .eq('couple_id', coupleId)
    .maybeSingle();
  if (groupError) return { error: dbErrorMessage(groupError) };
  if (!group) return { fieldErrors: { groupId: 'Elige un grupo válido' } };

  const { data: last } = await supabase
    .from('categories')
    .select('sort_order')
    .eq('couple_id', coupleId)
    .eq('group_id', group.id)
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from('categories').insert({
    couple_id: coupleId,
    group_id: group.id,
    name: parsed.data.name,
    planned_amount: fromCents(parsed.data.planned),
    frequency: parsed.data.frequency,
    sort_order: Math.min((last?.sort_order ?? 0) + 1, 32_767),
  });
  if (error) {
    if (error.code === '23505') return { fieldErrors: { name: 'Ya tienen una categoría con ese nombre' } };
    return { error: dbErrorMessage(error) };
  }

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Categoría agregada' };
}

/**
 * Borra la categoria. Si ya tiene gastos (FK on delete restrict) se desactiva en vez de borrar:
 * sale del plan y se conservan los gastos anteriores.
 */
export async function deleteCategoryAction(id: string): Promise<ActionState> {
  const parsedId = uuidField.safeParse(id);
  if (!parsedId.success) return { error: 'Categoría no válida.' };

  const { supabase, coupleId } = await requireMembership();
  const { data: deleted, error } = await supabase
    .from('categories')
    .delete()
    .eq('id', parsedId.data)
    .eq('couple_id', coupleId)
    .select('id');

  if (error?.code === '23503') {
    const { error: deactivateError } = await supabase
      .from('categories')
      .update({ is_active: false })
      .eq('id', parsedId.data)
      .eq('couple_id', coupleId);
    if (deactivateError) return { error: dbErrorMessage(deactivateError) };
  } else if (error) {
    return { error: dbErrorMessage(error) };
  } else if (!deleted || deleted.length === 0) {
    return { error: 'No encontramos esa categoría.' };
  }

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Categoría eliminada' };
}
