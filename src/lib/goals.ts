/**
 * Metas de ahorro: calculo PURO del progreso. Todo en centavos enteros y fechas YYYY-MM-DD (sin Date) para no depender de la
 * zona horaria del equipo. `today` ya viene en la zona de la PAREJA (src/lib/dates.ts).
 *
 * La verdad del ahorro es la SUMA de los aportes (goal_contributions); la columna goals.accumulated no se usa.
 */
import type { Cents } from './money';

export interface GoalProgressInput {
  targetCents: Cents;
  contributedCents: Cents;
  /** YYYY-MM-DD o null (sin fecha limite). */
  targetDate: string | null;
  /** Aporte mensual que la pareja planeo (0 = sin plan). */
  plannedMonthlyCents: Cents;
  today: string;
}

export interface GoalProgress {
  /** 0..100 entero (se queda en 100 al lograrla). */
  pct: number;
  remainingCents: Cents;
  achieved: boolean;
  /** Meses que quedan hasta la fecha, contando el actual (0 = la fecha ya paso). null = sin fecha. */
  monthsLeft: number | null;
  /** La fecha limite ya paso y falta dinero. */
  overdue: boolean;
  /** Aporte mensual necesario para llegar a tiempo (redondeado hacia arriba). null = sin fecha o ya paso. */
  suggestedMonthlyCents: Cents | null;
  /** Mes estimado de logro (YYYY-MM) segun el aporte planeado; null si no hay plan o ya esta lograda. */
  projectedMonth: string | null;
  /** Con el plan actual, llega antes de la fecha limite. null si falta fecha o plan. */
  onTrack: boolean | null;
}

const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + (Number(iso.slice(5, 7)) - 1);

export function monthsBetweenInclusive(today: string, targetDate: string): number {
  return Math.max(0, monthIndex(targetDate) - monthIndex(today) + 1);
}

export function addMonthsToYm(today: string, months: number): string {
  const idx = monthIndex(today) + months;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

export function goalProgress(i: GoalProgressInput): GoalProgress {
  const target = Math.max(1, i.targetCents);
  const contributed = Math.max(0, i.contributedCents);
  const achieved = contributed >= target;
  const remainingCents = Math.max(0, target - contributed);
  const pct = achieved ? 100 : Math.min(99, Math.floor((contributed * 100) / target));

  const monthsLeft = i.targetDate ? monthsBetweenInclusive(i.today, i.targetDate) : null;
  const overdue = !achieved && monthsLeft === 0;
  const suggestedMonthlyCents =
    !achieved && monthsLeft !== null && monthsLeft > 0 ? Math.ceil(remainingCents / monthsLeft) : null;

  let projectedMonth: string | null = null;
  if (!achieved && i.plannedMonthlyCents > 0) {
    projectedMonth = addMonthsToYm(i.today, Math.ceil(remainingCents / i.plannedMonthlyCents) - 1);
  }
  let onTrack: boolean | null = null;
  if (!achieved && i.targetDate && i.plannedMonthlyCents > 0 && monthsLeft !== null) {
    onTrack = monthsLeft > 0 && i.plannedMonthlyCents * monthsLeft >= remainingCents;
  }
  return { pct, remainingCents, achieved, monthsLeft, overdue, suggestedMonthlyCents, projectedMonth, onTrack };
}

/** Total aportado por cada persona (para mostrar quien aporto cuanto). */
export function contributionsByMember(items: { contributedBy: string; amountCents: Cents }[]): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const c of items) out[c.contributedBy] = (out[c.contributedBy] ?? 0) + c.amountCents;
  return out;
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "2027-06" -> "jun 2027". */
export function ymLabel(ym: string): string {
  const m = Number(ym.slice(5, 7));
  return `${MONTHS[m - 1] ?? ''} ${ym.slice(0, 4)}`.trim();
}
