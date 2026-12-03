'use client';

import { useMoney } from '@/components/money/MoneyProvider';
import type { DisplayStatus } from '@/lib/budget';
import { fromCents, type Cents } from '@/lib/money';

const FILL: Record<DisplayStatus, string> = { ok: 'fill-ok', paid: 'fill-ok', warn: 'fill-warn', over: 'fill-over', noplan: 'fill-ok' };

/**
 * Barra real/plan con marca al 80% (CSS ::after). role=progressbar con etiqueta completa.
 * Sin plan (plan 0 / pct null) NO se dibuja: una barra vacia al 0% mentiria sobre el avance.
 * La etiqueta nombra la moneda de la pareja (1500), no una fija.
 */
export function ProgressBar({
  label,
  spentCents,
  plannedCents,
  pct,
  status,
  thin = false,
}: {
  label: string;
  spentCents: Cents;
  plannedCents: Cents;
  pct: number | null;
  status: DisplayStatus;
  thin?: boolean;
}) {
  const money = useMoney();
  if (pct === null || plannedCents <= 0) return null;
  const width = Math.min(100, Math.max(0, pct));
  const spent = fromCents(spentCents);
  const planned = fromCents(plannedCents);
  return (
    <div
      className={`bar${thin ? ' bar-thin' : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={planned}
      aria-valuenow={Math.min(spent, planned)}
      aria-label={`${label}: ${money.ariaLabel(spentCents)} de ${money.ariaLabel(plannedCents)}, ${pct} por ciento`}
    >
      <i className={FILL[status]} style={{ width: `${width}%` }} />
    </div>
  );
}
