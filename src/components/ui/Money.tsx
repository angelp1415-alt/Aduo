'use client';

import { useMoney } from '@/components/money/MoneyProvider';
import type { Cents } from '@/lib/money';

/** Cifra en la moneda de la pareja (formato del idioma de cada persona) con lectura natural para lectores de pantalla. */
export function Money({ cents, className }: { cents: Cents; className?: string }) {
  const money = useMoney();
  return (
    <span className={className ?? 'num'} aria-label={money.ariaLabel(cents)}>
      <span aria-hidden="true">{money.format(cents)}</span>
    </span>
  );
}
