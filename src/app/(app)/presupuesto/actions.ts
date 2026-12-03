'use server';

import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/lib/action-state';
import { dbErrorMessage } from '@/lib/errors';
import { freezePastMonthsBeforeIncomeChange } from '@/lib/income-freeze';
import {
  adjustmentsToCopy,
  previousMonthIso,
  type AdjustmentKind,
  type AdjustmentLike,
} from '@/lib/income';
import { fromCents, toCents } from '@/lib/money';
import { getMoneyFormat } from '@/lib/money-server';
import { requireMembership } from '@/lib/session';
import {
  createCategorySchema,
  fieldErrors,
  formToObject,
  incomeAdjustmentSchema,
  monthFirstField,
  setCategorySharedSchema,
  setGroupSharedSchema,
  updateCategorySchema,
  updateIncomeAdjustmentSchema,
  updateIncomeSchema,
  uuidField,
} from '@/lib/validation';

export type IncomeField = 'displayName' | 'income';
export type CategoryField = 'id' | 'groupId' | 'name' | 'planned' | 'frequency' | 'isShared';

/**
 * Todas las acciones revalidan en servidor (zod) y filtran por couple_id del usuario
 * ademas de RLS (defensa en profundidad). Nunca confiar en couple_id enviado por el cliente.
 * Los montos se interpretan con getMoneyFormat() (moneda de la pareja + locale de la peticion): el mismo formato
 * con que el cliente los muestra y valida (MoneyProvider).
 */

export async function updateMyIncomeAction(
  _prev: ActionState<IncomeField>,
  form: FormData,
): Promise<ActionState<IncomeField>> {
  const parsed = updateIncomeSchema(await getMoneyFormat()).safeParse(formToObject(form));
  if (!parsed.success) return { fieldErrors: fieldErrors<IncomeField>(parsed.error) };

  // member = SIEMPRE el usuario de la sesion (nunca un id del formulario).
  const { supabase, user, coupleId, couple } = await requireMembership();

  const { data: me, error: meError } = await supabase
    .from('couple_members')
    .select('monthly_income')
    .eq('couple_id', coupleId)
    .eq('user_id', user.id)
    .is('left_at', null)
    .maybeSingle();
  if (meError) return { error: dbErrorMessage(meError) };
  if (!me) return { error: 'No encontramos tu perfil en la pareja.' };

  const oldCents = toCents(me.monthly_income);

  // Cambio de ingreso BASE: se congelan primero los meses pasados (logica compartida con el perfil de reingreso).
  const freezeError = await freezePastMonthsBeforeIncomeChange(supabase, {
    coupleId,
    userId: user.id,
    oldCents,
    newCents: parsed.data.income,
    timeZone: couple.timeZone,
  });
  if (freezeError) return { error: freezeError };

  const { error } = await supabase
    .from('couple_members')
    .update({ display_name: parsed.data.displayName, monthly_income: fromCents(parsed.data.income) })
    .eq('couple_id', coupleId)
    .eq('user_id', user.id)
    .is('left_at', null);
  if (error) return { error: dbErrorMessage(error) };

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Ingreso actualizado' };
}

/* ------------------------------------------------------------------ Ajustes de ingreso del mes */

export type AdjustmentField = 'id' | 'month' | 'kind' | 'amount' | 'label' | 'note';

const DUPLICATE_REPLACE = 'Ya tienes un ajuste "Reemplazar" en este mes. Edítalo o bórralo antes de crear otro.';

/** Crea un ajuste del mes PARA MI (member_id sale de la sesion; RLS tambien lo exige). */
export async function createIncomeAdjustmentAction(
  _prev: ActionState<AdjustmentField>,
  form: FormData,
): Promise<ActionState<AdjustmentField>> {
  const parsed = incomeAdjustmentSchema(await getMoneyFormat()).safeParse(formToObject(form));
  if (!parsed.success) return { fieldErrors: fieldErrors<AdjustmentField>(parsed.error) };

  const { supabase, user, coupleId } = await requireMembership();
  const { error } = await supabase.from('income_adjustments').insert({
    couple_id: coupleId,
    member_id: user.id,
    month: parsed.data.month,
    kind: parsed.data.kind,
    amount: fromCents(parsed.data.amount),
    label: parsed.data.label,
    note: parsed.data.note,
  });
  if (error) {
    if (error.code === '23505') return { fieldErrors: { kind: DUPLICATE_REPLACE } };
    return { error: dbErrorMessage(error) };
  }

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Ajuste guardado' };
}

export async function updateIncomeAdjustmentAction(
  _prev: ActionState<AdjustmentField>,
  form: FormData,
): Promise<ActionState<AdjustmentField>> {
  const parsed = updateIncomeAdjustmentSchema(await getMoneyFormat()).safeParse(formToObject(form));
  if (!parsed.success) return { fieldErrors: fieldErrors<AdjustmentField>(parsed.error) };

  const { supabase, user, coupleId } = await requireMembership();
  const { data, error } = await supabase
    .from('income_adjustments')
    .update({
      month: parsed.data.month,
      kind: parsed.data.kind,
      amount: fromCents(parsed.data.amount),
      label: parsed.data.label,
      note: parsed.data.note,
    })
    .eq('id', parsed.data.id)
    .eq('couple_id', coupleId)
    .eq('member_id', user.id)
    .select('id');
  if (error) {
    if (error.code === '23505') return { fieldErrors: { kind: DUPLICATE_REPLACE } };
    return { error: dbErrorMessage(error) };
  }
  if (!data || data.length === 0) return { error: 'No encontramos ese ajuste (solo puedes editar los tuyos).' };

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Ajuste actualizado' };
}

export async function deleteIncomeAdjustmentAction(id: string): Promise<ActionState> {
  const parsedId = uuidField.safeParse(id);
  if (!parsedId.success) return { error: 'Ajuste no válido.' };

  const { supabase, user, coupleId } = await requireMembership();
  const { data, error } = await supabase
    .from('income_adjustments')
    .delete()
    .eq('id', parsedId.data)
    .eq('couple_id', coupleId)
    .eq('member_id', user.id)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!data || data.length === 0) return { error: 'No encontramos ese ajuste (solo puedes borrar los tuyos).' };

  revalidatePath('/', 'layout');
  return { ok: true, message: 'Ajuste eliminado' };
}

/** Copia MIS ajustes del mes anterior al mes indicado (omite repetidos y un segundo 'reemplazar'). */
export async function copyPreviousAdjustmentsAction(month: string): Promise<ActionState> {
  const parsedMonth = monthFirstField.safeParse(month);
  if (!parsedMonth.success) return { error: 'Mes no válido.' };

  const { supabase, user, coupleId } = await requireMembership();
  const target = parsedMonth.data;
  const previous = previousMonthIso(target);

  const { data, error } = await supabase
    .from('income_adjustments')
    .select('month, kind, amount, label, note')
    .eq('couple_id', coupleId)
    .eq('member_id', user.id)
    .in('month', [previous, target]);
  if (error) return { error: dbErrorMessage(error) };

  const toLike = (r: { kind: string; amount: number; label: string; note: string | null }): AdjustmentLike => ({
    kind: r.kind as AdjustmentKind,
    amountCents: toCents(r.amount),
    label: r.label,
    note: r.note,
  });
  const rows = data ?? [];
  const toCopy = adjustmentsToCopy(
    rows.filter((r) => r.month === previous).map(toLike),
    rows.filter((r) => r.month === target).map(toLike),
  );
  if (toCopy.length === 0) {
    return { error: 'No hay ajustes del mes anterior para copiar (o ya los tienes en este mes).' };
  }

  const { error: insertError } = await supabase.from('income_adjustments').insert(
    toCopy.map((a) => ({
      couple_id: coupleId,
      member_id: user.id,
      month: target,
      kind: a.kind,
      amount: fromCents(a.amountCents),
      label: a.label,
      note: a.note,
    })),
  );
  if (insertError) {
    if (insertError.code === '23505') return { error: DUPLICATE_REPLACE };
    return { error: dbErrorMessage(insertError) };
  }

  revalidatePath('/', 'layout');
  return { ok: true, message: toCopy.length === 1 ? 'Copiamos 1 ajuste' : `Copiamos ${toCopy.length} ajustes` };
}

export async function updateCategoryAction(
  _prev: ActionState<CategoryField>,
  form: FormData,
): Promise<ActionState<CategoryField>> {
  const parsed = updateCategorySchema(await getMoneyFormat()).safeParse(formToObject(form));
  if (!parsed.success) return { fieldErrors: fieldErrors<CategoryField>(parsed.error) };

  const { supabase, coupleId } = await requireMembership();
  // is_shared SOLO si la persona lo cambio en este formulario (ver updateCategorySchema.isSharedPrev).
  const sharedChanged = parsed.data.isShared !== parsed.data.isSharedPrev;
  const { data, error } = await supabase
    .from('categories')
    .update({
      name: parsed.data.name,
      planned_amount: fromCents(parsed.data.planned),
      frequency: parsed.data.frequency,
      ...(sharedChanged ? { is_shared: parsed.data.isShared } : {}),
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
  const parsed = createCategorySchema(await getMoneyFormat()).safeParse(formToObject(form));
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
    is_shared: parsed.data.isShared,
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

/* ------------------------------------------------------------------ Categorias compartidas (1300) */

/**
 * Marca/desmarca UNA categoria como compartida. Actualiza SOLO is_shared, filtrando por la pareja de la sesion (y RLS).
 * OJO: is_shared es un valor vigente, NO historico: cambia el calculo de TODOS los meses. Sin evento realtime (la otra
 * persona lo ve al refrescar).
 */
export async function setCategorySharedAction(id: string, isShared: boolean): Promise<ActionState> {
  const parsed = setCategorySharedSchema.safeParse({ id, isShared });
  if (!parsed.success) return { error: 'Categoría no válida.' };

  const { supabase, coupleId } = await requireMembership();
  const { data, error } = await supabase
    .from('categories')
    .update({ is_shared: parsed.data.isShared })
    .eq('id', parsed.data.id)
    .eq('couple_id', coupleId)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!data || data.length === 0) return { error: 'No encontramos esa categoría.' };

  revalidatePath('/', 'layout');
  return { ok: true, message: parsed.data.isShared ? 'Categoría compartida' : 'Categoría ya no es compartida' };
}

/**
 * Marca/desmarca TODAS las categorias ACTIVAS de un grupo (las que se ven en la lista). Solo is_shared; filtra por la
 * pareja de la sesion. Las categorias desactivadas no se tocan (no se ven y cambiarlas alteraria meses pasados sin aviso).
 */
export async function setGroupSharedAction(groupId: string, isShared: boolean): Promise<ActionState> {
  const parsed = setGroupSharedSchema.safeParse({ groupId, isShared });
  if (!parsed.success) return { error: 'Grupo no válido.' };

  const { supabase, coupleId } = await requireMembership();
  const { data, error } = await supabase
    .from('categories')
    .update({ is_shared: parsed.data.isShared })
    .eq('group_id', parsed.data.groupId)
    .eq('couple_id', coupleId)
    .eq('is_active', true)
    .select('id');
  if (error) return { error: dbErrorMessage(error) };
  if (!data || data.length === 0) return { error: 'No encontramos categorías en ese grupo.' };

  revalidatePath('/', 'layout');
  const n = data.length;
  const message = parsed.data.isShared
    ? n === 1
      ? '1 categoría marcada como compartida'
      : `${n} categorías marcadas como compartidas`
    : n === 1
      ? '1 categoría ya no es compartida'
      : `${n} categorías ya no son compartidas`;
  return { ok: true, message };
}
