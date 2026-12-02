import { APP_TIME_ZONE } from './budget';

/**
 * Fechas "de calendario" (YYYY-MM-DD) en hora de Republica Dominicana.
 * La BD usa `current_date` (UTC) como default de expenses.spent_on: a las 8 pm de RD
 * (00:00 UTC) ya seria "manana". Por eso la app SIEMPRE calcula y envia spent_on.
 * RD no tiene horario de verano (UTC-4 fijo), pero se usa la zona IANA por claridad.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** Fecha de hoy en RD como YYYY-MM-DD, calculada desde un instante UTC cualquiera. */
export function todayInRD(now: Date = new Date(), timeZone: string = APP_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** true solo para fechas reales (rechaza 2026-02-30, 2026-13-01, formatos distintos). */
export function isValidIsoDate(value: string): boolean {
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Suma (o resta) dias a una fecha YYYY-MM-DD sin depender de la zona horaria del equipo. */
export function addDays(iso: string, days: number): string {
  const m = ISO_DATE.exec(iso);
  if (!m) throw new Error('Fecha no valida');
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Primer dia (Date local, dia 1) del mes de una fecha YYYY-MM-DD. */
export function monthOfDate(iso: string): Date {
  const m = ISO_DATE.exec(iso);
  if (!m) throw new Error('Fecha no valida');
  return new Date(Number(m[1]), Number(m[2]) - 1, 1);
}

const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'] as const;
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const;

/** "Hoy", "Ayer" o "mié 12 nov". */
export function dayLabel(iso: string, today: string): string {
  if (iso === today) return 'Hoy';
  if (iso === addDays(today, -1)) return 'Ayer';
  const m = ISO_DATE.exec(iso);
  if (!m) return iso;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${WEEKDAYS[date.getUTCDay()]} ${Number(m[3])} ${MONTHS_SHORT[Number(m[2]) - 1]}`;
}

/** "jue 26 nov" (siempre fecha corta, sin Hoy/Ayer). */
export function shortDate(iso: string): string {
  const m = ISO_DATE.exec(iso);
  if (!m) return iso;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${WEEKDAYS[date.getUTCDay()]} ${Number(m[3])} ${MONTHS_SHORT[Number(m[2]) - 1]}`;
}
