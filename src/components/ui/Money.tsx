import { formatMoney, moneyAriaLabel, type Cents } from '@/lib/money';

/** Cifra en RD$ con lectura natural para lectores de pantalla. */
export function Money({ cents, className }: { cents: Cents; className?: string }) {
  return (
    <span className={className ?? 'num'} aria-label={moneyAriaLabel(cents)}>
      <span aria-hidden="true">{formatMoney(cents)}</span>
    </span>
  );
}
