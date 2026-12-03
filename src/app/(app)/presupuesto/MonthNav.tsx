import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * "?mes=2026-11" -> Date (dia 1). Invalido o ausente -> `now` = mes actual EN LA ZONA DE LA PAREJA
 * (el llamador pasa currentMonth(couple.timeZone): aqui no hay zona fija).
 */
export function parseMonthParam(value: string | undefined, now: Date): Date {
  const match = value ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value) : null;
  if (!match) return new Date(now.getFullYear(), now.getMonth(), 1);
  const year = Number(match[1]);
  if (year < 2000 || year > 2100) return new Date(now.getFullYear(), now.getMonth(), 1);
  return new Date(year, Number(match[2]) - 1, 1);
}

function toParam(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** Selector de mes accesible (chevrons de 44px). */
export function MonthNav({ month, label }: { month: Date; label: string }) {
  const prev = new Date(month.getFullYear(), month.getMonth() - 1, 1);
  const next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  return (
    <div className="flex items-center" role="group" aria-label="Mes">
      <Link href={`?mes=${toParam(prev)}`} className="icon-btn" aria-label="Mes anterior" scroll={false}>
        <ChevronLeft size={24} aria-hidden="true" />
      </Link>
      <span className="sr-only">{label}</span>
      <Link href={`?mes=${toParam(next)}`} className="icon-btn" aria-label="Mes siguiente" scroll={false}>
        <ChevronRight size={24} aria-hidden="true" />
      </Link>
    </div>
  );
}
