import type { Cents } from './money';
import { toCents } from './money';

/**
 * Ingreso efectivo por persona y mes (espejo en TS de la vista v_member_monthly_income, migracion 0700):
 *   base      = couple_members.monthly_income
 *   si hay 'reemplazar' ese mes: base := su monto
 *   efectivo  = max(base + sumar - restar, 0)      (nunca negativo)
 * Todo en centavos enteros.
 */

export type AdjustmentKind = 'sumar' | 'restar' | 'reemplazar';

export const KIND_LABELS: Record<AdjustmentKind, string> = {
  sumar: 'Sumar',
  restar: 'Restar',
  reemplazar: 'Reemplazar',
};

/** Nombre del ajuste que crea la app al congelar meses pasados (cambio de ingreso base). */
export const FROZEN_BASE_LABEL = 'Ingreso base anterior';

export function effectiveIncomeCents(input: {
  baseCents: Cents;
  /** Monto del 'reemplazar' del mes, o null si no hay. */
  replaceCents: Cents | null;
  addedCents: Cents;
  subtractedCents: Cents;
}): Cents {
  const base = input.replaceCents ?? input.baseCents;
  return Math.max(0, base + input.addedCents - input.subtractedCents);
}

/** Fila de v_member_monthly_income tal como llega de PostgREST. */
export interface IncomeViewRow {
  month: string;
  member_id: string;
  display_name: string;
  base_income: number | string;
  replace_amount: number | string | null;
  added: number | string;
  subtracted: number | string;
  effective_income: number | string;
}

export interface MemberMonthIncome {
  userId: string;
  displayName: string;
  baseCents: Cents;
  replaceCents: Cents | null;
  addedCents: Cents;
  subtractedCents: Cents;
  effectiveCents: Cents;
}

/**
 * Ingreso de cada miembro en un mes (YYYY-MM-01). Si la vista no trae fila (mes sin gastos ni
 * ajustes que no es el actual) no hay ajustes por definicion: el efectivo es el base vigente.
 * Los miembros salen de `members` (fuente de nombres); la vista aporta los ajustes.
 */
export function incomesForMonth(
  members: { user_id: string; display_name: string; monthly_income: number | string }[],
  rows: IncomeViewRow[],
  month: string,
): MemberMonthIncome[] {
  return members.map((m) => {
    const row = rows.find((r) => r.month === month && r.member_id === m.user_id);
    const baseCents = toCents(row ? row.base_income : m.monthly_income);
    const replaceCents = row && row.replace_amount !== null ? toCents(row.replace_amount) : null;
    const addedCents = row ? toCents(row.added) : 0;
    const subtractedCents = row ? toCents(row.subtracted) : 0;
    return {
      userId: m.user_id,
      displayName: m.display_name,
      baseCents,
      replaceCents,
      addedCents,
      subtractedCents,
      effectiveCents: effectiveIncomeCents({ baseCents, replaceCents, addedCents, subtractedCents }),
    };
  });
}

export function totalIncomeCents(items: MemberMonthIncome[]): Cents {
  return items.reduce((acc, i) => acc + i.effectiveCents, 0);
}

/** YYYY-MM-01 de una fecha local (dia 1). */
export function monthIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

/** Mes anterior de un YYYY-MM-01. */
export function previousMonthIso(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return monthIso(new Date(y, m - 2, 1));
}

/** true si `month` es anterior al mes actual (ambos YYYY-MM-01; orden lexicografico = cronologico). */
export function isPastMonth(month: string, currentMonth: string): boolean {
  return month < currentMonth;
}

/**
 * Meses pasados de UNA persona que deben "congelarse" antes de cambiar su ingreso base:
 * anteriores al mes actual y sin 'reemplazar' propio. Orden ascendente, sin repetidos.
 */
export function monthsToFreeze(
  rows: { month: string; member_id: string; replace_amount: number | string | null }[],
  memberId: string,
  currentMonth: string,
): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.member_id === memberId && r.replace_amount === null && isPastMonth(r.month, currentMonth)) out.add(r.month);
  }
  return [...out].sort();
}

export interface AdjustmentLike {
  kind: AdjustmentKind;
  amountCents: Cents;
  label: string;
  note: string | null;
}

/**
 * Que copiar del mes anterior al mes destino: omite lo ya presente (mismo tipo, monto y nombre)
 * y no copia un 'reemplazar' si el destino ya tiene uno (indice unico: un solo reemplazo por mes).
 */
export function adjustmentsToCopy(previous: AdjustmentLike[], existing: AdjustmentLike[]): AdjustmentLike[] {
  const sameKey = (a: AdjustmentLike) => `${a.kind}|${a.amountCents}|${a.label.trim().toLowerCase()}`;
  const present = new Set(existing.map(sameKey));
  let hasReplace = existing.some((a) => a.kind === 'reemplazar');
  const out: AdjustmentLike[] = [];
  for (const a of previous) {
    if (present.has(sameKey(a))) continue;
    if (a.kind === 'reemplazar') {
      if (hasReplace) continue;
      hasReplace = true;
    }
    present.add(sameKey(a));
    out.push(a);
  }
  return out;
}

export interface IncomeHistoryMonth {
  /** YYYY-MM-01 */
  month: string;
  totalCents: Cents;
  members: { memberId: string; displayName: string; effectiveCents: Cents }[];
}

/** Historial: un item por mes (mas reciente primero) con el ingreso efectivo de cada persona. */
export function incomeHistory(rows: IncomeViewRow[], limit = 24): IncomeHistoryMonth[] {
  const byMonth = new Map<string, IncomeHistoryMonth>();
  for (const r of rows) {
    const entry = byMonth.get(r.month) ?? { month: r.month, totalCents: 0, members: [] };
    const effectiveCents = toCents(r.effective_income);
    entry.members.push({ memberId: r.member_id, displayName: r.display_name, effectiveCents });
    entry.totalCents += effectiveCents;
    byMonth.set(r.month, entry);
  }
  return [...byMonth.values()]
    .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0))
    .slice(0, limit)
    .map((m) => ({ ...m, members: [...m.members].sort((a, b) => a.displayName.localeCompare(b.displayName, 'es')) }));
}
