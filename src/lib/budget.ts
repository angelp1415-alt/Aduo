import type { Cents } from './money';

/**
 * Logica de totales del presupuesto. Equivalente en TS de:
 *  - categories.monthly_amount (columna generada): anual => round(planned / 12, 2)
 *  - v_monthly_group_totals / v_monthly_totals (solo categorias activas)
 * Todo en centavos enteros.
 */

export type Frequency = 'mensual' | 'anual';
export type GroupKind = 'fijo' | 'variable' | 'hijo';
/** 'noplan' = plan en 0: no hay porcentaje que mostrar (espejo de pct_used NULL en las vistas). */
export type UsageStatus = 'ok' | 'warn' | 'over' | 'noplan';

export const WARN_THRESHOLD_PCT = 80;

export interface BudgetGroupInput {
  id: string;
  name: string;
  kind: GroupKind;
  sortOrder: number;
}

export interface BudgetCategoryInput {
  id: string;
  groupId: string;
  name: string;
  plannedCents: Cents;
  frequency: Frequency;
  isActive: boolean;
  /** 1300: gasto compartido (valor vigente, no historico). Opcional: ausente = false. */
  isShared?: boolean;
  sortOrder: number;
}

export interface BudgetCategory extends BudgetCategoryInput {
  /** Cuota mensual efectiva (anual prorrateada / 12). */
  monthlyCents: Cents;
  spentCents: Cents;
  /** null = sin plan (plan 0). Nunca NaN/Infinity. */
  pct: number | null;
  status: UsageStatus;
}

export interface BudgetGroup extends BudgetGroupInput {
  plannedCents: Cents;
  spentCents: Cents;
  pct: number | null;
  status: UsageStatus;
  categories: BudgetCategory[];
}

export interface BudgetTotals {
  /** Suma de los ingresos efectivos del mes. */
  incomeCents: Cents;
  /**
   * Disponible para gastos (1300): suma de los aportes al fondo comun. Es la base de "Quedan" y del sobrante.
   * Sin fondo configurado (100 %) es igual a incomeCents.
   */
  availableCents: Cents;
  fixedCents: Cents;
  variableCents: Cents;
  childCents: Cents;
  /** Suma de cuotas mensuales de todas las categorias activas. */
  planCents: Cents;
  /** Disponible - plan (puede ser negativo). Con el fondo al 100 % equivale a ingreso - plan. */
  surplusCents: Cents;
  /** Parte del plan que viene de rubros anuales prorrateados. */
  annualProratedCents: Cents;
  spentCents: Cents;
  overIncome: boolean;
}

export interface Budget {
  groups: BudgetGroup[];
  totals: BudgetTotals;
}

/** Cuota mensual: igual que la columna generada (round half away from zero, 2 decimales). */
export function monthlyAmount(plannedCents: Cents, frequency: Frequency): Cents {
  if (frequency === 'anual') return Math.round(plannedCents / 12);
  return plannedCents;
}

/** Porcentaje usado (real / plan), entero redondeado. Plan 0 => null ("sin plan"), sin division por cero. */
export function usagePct(spentCents: Cents, plannedCents: Cents): number | null {
  if (plannedCents <= 0) return null;
  return Math.round((spentCents * 100) / plannedCents);
}

/** <80% ok, 80-99% cerca del limite, >=100% excedido; plan 0 = sin plan. Comparacion exacta, sin redondeo. */
export function usageStatus(spentCents: Cents, plannedCents: Cents): UsageStatus {
  if (plannedCents <= 0) return 'noplan';
  if (spentCents >= plannedCents) return 'over';
  if (spentCents * 100 >= plannedCents * WARN_THRESHOLD_PCT) return 'warn';
  return 'ok';
}

export function computeBudget(input: {
  incomesCents: Cents[];
  /** Disponible para gastos (suma de aportes). Omitido => todo el ingreso (fondo al 100 %). */
  availableCents?: Cents;
  groups: BudgetGroupInput[];
  categories: BudgetCategoryInput[];
  /** Gasto real del mes por category_id (opcional). */
  spentByCategory?: Record<string, Cents>;
}): Budget {
  const spentBy = input.spentByCategory ?? {};
  const bySort = <T extends { sortOrder: number; name: string }>(a: T, b: T) =>
    a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'es');

  const incomeCents = input.incomesCents.reduce((acc, c) => acc + c, 0);
  const totals: BudgetTotals = {
    incomeCents,
    availableCents: input.availableCents ?? incomeCents,
    fixedCents: 0,
    variableCents: 0,
    childCents: 0,
    planCents: 0,
    surplusCents: 0,
    annualProratedCents: 0,
    spentCents: 0,
    overIncome: false,
  };

  const groups: BudgetGroup[] = [...input.groups].sort(bySort).map((group) => {
    const categories: BudgetCategory[] = input.categories
      .filter((c) => c.groupId === group.id)
      .sort(bySort)
      .map((c) => {
        const monthlyCents = monthlyAmount(c.plannedCents, c.frequency);
        const spentCents = spentBy[c.id] ?? 0;
        return {
          ...c,
          monthlyCents,
          spentCents,
          pct: usagePct(spentCents, monthlyCents),
          status: usageStatus(spentCents, monthlyCents),
        };
      });

    let plannedCents = 0;
    let spentCents = 0;
    for (const c of categories) {
      // Igual que las vistas: el gasto real cuenta siempre; el plan solo de activas.
      spentCents += c.spentCents;
      if (!c.isActive) continue;
      plannedCents += c.monthlyCents;
      if (c.frequency === 'anual') totals.annualProratedCents += c.monthlyCents;
    }

    if (group.kind === 'fijo') totals.fixedCents += plannedCents;
    else if (group.kind === 'variable') totals.variableCents += plannedCents;
    else totals.childCents += plannedCents;
    totals.planCents += plannedCents;
    totals.spentCents += spentCents;

    return {
      ...group,
      plannedCents,
      spentCents,
      pct: usagePct(spentCents, plannedCents),
      status: usageStatus(spentCents, plannedCents),
      categories,
    };
  });

  totals.surplusCents = totals.availableCents - totals.planCents;
  totals.overIncome = totals.surplusCents < 0;

  return { groups, totals };
}

/**
 * Primer dia del mes actual en la zona horaria de la PAREJA (1500: couples.time_zone, de la sesion). El servidor
 * de Vercel corre en UTC: sin esto, el 30 a las 21:00 en Santo Domingo ya seria "el mes siguiente".
 * La zona es obligatoria: ningun calculo usa una zona fija.
 */
export function currentMonth(timeZone: string, now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric' }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  return new Date(year, month - 1, 1);
}

/** "Noviembre 2026" -> rango [inicio, fin) en formato YYYY-MM-DD para filtrar expenses.spent_on. */
export function monthRange(date: Date): { start: string; end: string } {
  const y = date.getFullYear();
  const m = date.getMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = `${y}-${pad(m + 1)}-01`;
  const next = new Date(y, m + 1, 1);
  const end = `${next.getFullYear()}-${pad(next.getMonth() + 1)}-01`;
  return { start, end };
}

const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;

export function monthName(date: Date): string {
  return MONTHS[date.getMonth()] ?? '';
}

export function monthLabel(date: Date): string {
  const name = monthName(date);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${date.getFullYear()}`;
}

/* ------------------------------------------------------------------ Dashboard */

/**
 * Estado para MOSTRAR (Dashboard y toast de gasto). Regla del producto:
 *   < 80%        -> 'ok'    En orden
 *   80% .. <100% -> 'warn'  Cerca del limite
 *   EXACTAMENTE 100% -> 'paid' Pagado / Aportado (se cumplio el plan: NO es un exceso)
 *   > 100%       -> 'over'  Excedido (solo cuando realmente se paso del plan)
 *   plan 0       -> 'noplan' Sin plan (un gasto sin plan no es "0%" ni "excedido": falta definir el monto)
 * Comparacion exacta en centavos, sin redondear: 99.6% sigue siendo 'warn' aunque muestre "100%".
 *
 * OJO: `usageStatus` (arriba, usado por Presupuesto) conserva la regla anterior
 * (>=100% = 'over'). Ver docs/arquitectura.md "Estados de uso".
 */
export type DisplayStatus = UsageStatus | 'paid';

export function dashboardStatus(spentCents: Cents, plannedCents: Cents): DisplayStatus {
  if (plannedCents <= 0) return 'noplan';
  if (spentCents > plannedCents) return 'over';
  if (spentCents === plannedCents) return 'paid';
  if (spentCents * 100 >= plannedCents * WARN_THRESHOLD_PCT) return 'warn';
  return 'ok';
}

/** "Aportado" para rubros de ahorro, "Pagado" para el resto. */
export function paidLabel(name: string): 'Pagado' | 'Aportado' {
  const n = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  return n.startsWith('ahorro') ? 'Aportado' : 'Pagado';
}

/**
 * Sobrante proyectado = disponible para gastos (ingreso completo si no hay fondo) - suma por categoria de max(planeado, real).
 * Asi nunca se promete dinero ya comprometido: si una categoria se paso, el exceso resta;
 * si aun no llega al plan, se reserva el plan completo. Una categoria inactiva ya no tiene
 * plan (0) pero su gasto real del mes si cuenta. Puede ser negativo.
 */
export function projectedSurplusCents(budget: Budget): Cents {
  let committed = 0;
  for (const group of budget.groups) {
    for (const c of group.categories) {
      committed += Math.max(c.isActive ? c.monthlyCents : 0, c.spentCents);
    }
  }
  return budget.totals.availableCents - committed;
}

export interface CategoryAlert {
  categoryId: string;
  name: string;
  kind: 'over' | 'warn';
  pct: number;
  /** Solo para 'over': cuanto se paso del plan. */
  excessCents: Cents;
  /** Solo para 'warn': cuanto queda del plan. */
  remainingCents: Cents;
}

/** Alertas del mes: primero las excedidas (mayor exceso primero), luego las cercanas al limite. */
export function categoryAlerts(budget: Budget): CategoryAlert[] {
  const alerts: CategoryAlert[] = [];
  for (const group of budget.groups) {
    for (const c of group.categories) {
      const planned = c.isActive ? c.monthlyCents : 0;
      const status = dashboardStatus(c.spentCents, planned);
      if (status !== 'over' && status !== 'warn') continue;
      alerts.push({
        categoryId: c.id,
        name: c.name,
        kind: status,
        pct: usagePct(c.spentCents, planned) ?? 0,
        excessCents: Math.max(0, c.spentCents - planned),
        remainingCents: Math.max(0, planned - c.spentCents),
      });
    }
  }
  return alerts.sort((a, b) =>
    a.kind === b.kind
      ? a.kind === 'over'
        ? b.excessCents - a.excessCents
        : b.pct - a.pct
      : a.kind === 'over'
        ? -1
        : 1,
  );
}
