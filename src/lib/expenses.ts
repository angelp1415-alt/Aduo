import { dashboardStatus, paidLabel, usagePct, type DisplayStatus } from './budget';
import type { Cents, MoneyFormat } from './money';

/** Logica pura de gastos (testeada en expenses.test.ts). Todo en centavos. */

export interface ExpenseItem {
  id: string;
  categoryId: string;
  paidBy: string;
  amountCents: Cents;
  /** YYYY-MM-DD */
  spentOn: string;
  note: string | null;
}

export interface ExpenseFilters {
  paidBy?: string | null;
  categoryId?: string | null;
}

export function filterExpenses(items: ExpenseItem[], filters: ExpenseFilters): ExpenseItem[] {
  return items.filter(
    (e) => (!filters.paidBy || e.paidBy === filters.paidBy) && (!filters.categoryId || e.categoryId === filters.categoryId),
  );
}

export function sumCents(items: ExpenseItem[]): Cents {
  return items.reduce((acc, e) => acc + e.amountCents, 0);
}

export function sumByKey(items: ExpenseItem[], key: 'paidBy' | 'categoryId'): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const e of items) out[e[key]] = (out[e[key]] ?? 0) + e.amountCents;
  return out;
}

/** Agrupa por dia (mas reciente primero); dentro del dia conserva el orden recibido. */
export function groupByDay(items: ExpenseItem[]): { date: string; items: ExpenseItem[]; totalCents: Cents }[] {
  const map = new Map<string, ExpenseItem[]>();
  for (const e of items) {
    const list = map.get(e.spentOn);
    if (list) list.push(e);
    else map.set(e.spentOn, [e]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([date, list]) => ({ date, items: list, totalCents: sumCents(list) }));
}

/**
 * Orden de chips de categoria: las usadas recientemente primero (recentIds viene del gasto
 * mas nuevo al mas viejo, con repetidos), luego el resto en su orden original.
 */
export function orderByRecency<T extends { id: string }>(categories: T[], recentIds: string[]): T[] {
  const rank = new Map<string, number>();
  for (const id of recentIds) if (!rank.has(id)) rank.set(id, rank.size);
  const recent = categories.filter((c) => rank.has(c.id)).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  const rest = categories.filter((c) => !rank.has(c.id));
  return [...recent, ...rest];
}

/** Texto del toast tras guardar: "Gasto guardado · Alimentación 84%" + aviso de umbral. */
export function expenseToastMessage(
  categoryName: string,
  spentCents: Cents,
  plannedCents: Cents,
  /** Formato de la pareja (moneda) para quien guarda (locale). */
  money: Pick<MoneyFormat, 'format'>,
): { text: string; status: DisplayStatus } {
  const status = dashboardStatus(spentCents, plannedCents);
  const pct = usagePct(spentCents, plannedCents);
  if (pct === null) {
    return { status, text: `Gasto guardado · ${categoryName} (sin plan todavía)` };
  }
  const base = `Gasto guardado · ${categoryName} ${pct}%`;
  switch (status) {
    case 'over':
      return { status, text: `${base}. Superaste el plan por ${money.format(spentCents - plannedCents)}` };
    case 'paid':
      return { status, text: `${base}. ${paidLabel(categoryName)}` };
    case 'warn':
      return { status, text: `${base}. Cerca del límite (80%)` };
    default:
      return { status, text: base };
  }
}

/**
 * Quien pago un gasto debe ser un miembro ACTIVO de la pareja (1100, G10: la BD no lo impide; lo impide la app).
 * Al EDITAR se permite conservar el pagador que ya tenia el gasto aunque ya haya salido (`currentPaidBy`), pero
 * no elegir a otro que haya salido ni a alguien ajeno a la pareja.
 */
export function isAllowedPayer(paidBy: string, activeMemberIds: string[], currentPaidBy?: string | null): boolean {
  if (activeMemberIds.includes(paidBy)) return true;
  return currentPaidBy != null && paidBy === currentPaidBy;
}
