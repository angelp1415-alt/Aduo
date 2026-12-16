/**
 * Gastos recurrentes ("fijos"): calculo PURO de que vencimientos faltan por confirmar. Todo con cadenas YYYY-MM-DD (sin
 * Date) para no depender de la zona horaria del equipo. `today` ya viene en la zona de la PAREJA (src/lib/dates.ts).
 *
 * Modelo: un fijo guarda la plantilla (categoria, pagador, monto, dia del mes) y un mes de inicio. Cada (fijo, mes) se
 * resuelve una sola vez: confirmado (se creo el gasto) u omitido. El dia 29..31 se ajusta al ultimo dia de meses cortos.
 */

export interface RecurringItem {
  id: string;
  isActive: boolean;
  dayOfMonth: number;
  /** Primer dia del mes desde el que aplica (YYYY-MM-01). */
  startMonth: string;
}

export interface PendingOccurrence {
  recurringId: string;
  /** YYYY-MM-01 del mes al que corresponde. */
  dueMonth: string;
  /** Fecha de vencimiento (YYYY-MM-DD), ya ajustada al largo del mes. */
  dueDate: string;
  /** Dias de atraso respecto de hoy (0 = vence hoy). */
  daysOverdue: number;
}

export interface UpcomingOccurrence {
  recurringId: string;
  dueMonth: string;
  dueDate: string;
  daysUntil: number;
}

/** Meses hacia atras que se revisan (para no inundar a quien no abrio la app en meses). */
export const LOOKBACK_MONTHS = 2;
/** Ventana de "proximos vencimientos" en dias. */
export const UPCOMING_DAYS = 7;

const pad = (n: number) => String(n).padStart(2, '0');

export function monthStartOf(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function addMonths(monthStart: string, delta: number): string {
  const y = Number(monthStart.slice(0, 4));
  const m = Number(monthStart.slice(5, 7)) - 1 + delta;
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  return `${year}-${pad(month + 1)}-01`;
}

export function daysInMonth(monthStart: string): number {
  const y = Number(monthStart.slice(0, 4));
  const m = Number(monthStart.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Fecha de vencimiento del mes: el dia pedido, o el ultimo del mes si este es mas corto (31 en abril -> 30). */
export function dueDateFor(monthStart: string, dayOfMonth: number): string {
  const day = Math.min(Math.max(1, Math.trunc(dayOfMonth)), daysInMonth(monthStart));
  return `${monthStart.slice(0, 7)}-${pad(day)}`;
}

function diffDays(a: string, b: string): number {
  const ms = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((ms(a) - ms(b)) / 86_400_000);
}

export const resolvedKey = (recurringId: string, dueMonth: string) => `${recurringId}|${dueMonth}`;

/**
 * Vencimientos que ya pasaron (due <= hoy) y siguen sin resolver, del mas viejo al mas nuevo. Solo fijos activos, desde su mes
 * de inicio y como maximo LOOKBACK_MONTHS atras.
 */
export function pendingOccurrences(
  items: RecurringItem[],
  resolved: ReadonlySet<string>,
  today: string,
): PendingOccurrence[] {
  const thisMonth = monthStartOf(today);
  const oldest = addMonths(thisMonth, -LOOKBACK_MONTHS);
  const out: PendingOccurrence[] = [];
  for (const item of items) {
    if (!item.isActive) continue;
    for (let month = oldest > item.startMonth ? oldest : item.startMonth; month <= thisMonth; month = addMonths(month, 1)) {
      const dueDate = dueDateFor(month, item.dayOfMonth);
      if (dueDate > today || resolved.has(resolvedKey(item.id, month))) continue;
      out.push({ recurringId: item.id, dueMonth: month, dueDate, daysOverdue: diffDays(today, dueDate) });
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.recurringId.localeCompare(b.recurringId));
}

/** Vencimientos de este mes que vienen en los proximos UPCOMING_DAYS dias (solo recordatorio; no se confirman todavia). */
export function upcomingOccurrences(
  items: RecurringItem[],
  resolved: ReadonlySet<string>,
  today: string,
): UpcomingOccurrence[] {
  const thisMonth = monthStartOf(today);
  const out: UpcomingOccurrence[] = [];
  for (const item of items) {
    if (!item.isActive || item.startMonth > thisMonth) continue;
    const dueDate = dueDateFor(thisMonth, item.dayOfMonth);
    const daysUntil = diffDays(dueDate, today);
    if (daysUntil < 1 || daysUntil > UPCOMING_DAYS || resolved.has(resolvedKey(item.id, thisMonth))) continue;
    out.push({ recurringId: item.id, dueMonth: thisMonth, dueDate, daysUntil });
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/** Mes de inicio de un fijo creado al repetir un gasto: el mes SIGUIENTE al del gasto (ese primer gasto ya existe). */
export function startMonthAfter(spentOn: string): string {
  return addMonths(monthStartOf(spentOn), 1);
}

/** Texto corto del dia para listas: "el 5 de cada mes" / "el ultimo dia" para 31. */
export function dayLabelOf(dayOfMonth: number): string {
  return dayOfMonth >= 31 ? 'el último día de cada mes' : `el ${dayOfMonth} de cada mes`;
}
