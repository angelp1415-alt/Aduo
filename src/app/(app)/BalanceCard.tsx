import Link from 'next/link';
import { ArrowRight, Handshake, Info, Scale, UserMinus } from 'lucide-react';
import { Money } from '@/components/ui/Money';
import { SPLIT_MODE_LABELS, formatPct } from '@/lib/finance';
import type { SplitView } from '@/lib/finance-data';
import type { MoneyFormat } from '@/lib/money';

/**
 * "Balance del mes" (1300). Solo se pinta con modo != off y exactamente 2 miembros con perfil completo ese mes.
 * Server Component: solo muestra el resultado de computeSplit (lib/finance.ts). Sin pagos entre ustedes en esta version.
 */
export function BalanceCard({
  view,
  monthLabel,
  planHref,
  money,
}: {
  view: SplitView;
  monthLabel: string;
  planHref: string;
  /** Formato de la pareja (Server Component: lo pasa la pagina desde getMoneyFormat). */
  money: Pick<MoneyFormat, 'format'>;
}) {
  const { outcome, names, outsiderNames } = view;
  if (outcome.status !== 'ready') return null;

  const nameOf = (id: string) => names[id] ?? 'Tu pareja';
  const { sharedTotalCents, outsiderPaidCents, members, transfer } = outcome;
  const empty = sharedTotalCents === 0 && outsiderPaidCents === 0;

  return (
    <section className="card grid gap-3" aria-labelledby="h-balance">
      <div className="flex items-center gap-3">
        <span className="icon-box" aria-hidden="true">
          <Scale size={24} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="h-balance">Balance del mes</h2>
          <p className="text-[13px] font-semibold text-muted">
            {monthLabel} · Reparto: {SPLIT_MODE_LABELS[outcome.mode]}
          </p>
        </div>
      </div>

      {empty ? (
        <p className="rounded-md bg-surface-2 px-3 py-2 text-muted">
          Todavía no hay gastos compartidos este mes. Marca como &ldquo;Compartida&rdquo; las categorías que pagan entre los dos.{' '}
          <Link href={planHref} className="inline-flex min-h-tap items-center font-bold text-accent">
            Ir al presupuesto
          </Link>
        </p>
      ) : (
        <>
          <p className="text-[13px] font-semibold text-muted">
            Total compartido <Money cents={sharedTotalCents} className="text-xl font-extrabold text-ink" />
          </p>

          <ul className="grid gap-2">
            {members.map((m) => (
              <li key={m.userId} className="rounded-md border border-border p-3">
                <h3 className="text-[17px] font-bold">{m.displayName}</h3>
                <dl className="mt-1 grid gap-1 text-[15px]">
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted">Pagó</dt>
                    <dd>
                      <Money cents={m.paidCents} className="font-bold" />
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted">Le toca ({formatPct(m.shareHundredths)} %)</dt>
                    <dd>
                      <Money cents={m.owesCents} className="font-bold" />
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          <p
            className={`flex items-start gap-2 rounded-md px-3 py-3 font-bold ${transfer ? 'bg-warn-soft text-ink' : 'bg-accent-soft text-ink'}`}
            role="status"
          >
            {transfer ? (
              <>
                <ArrowRight size={22} className="mt-0.5 flex-none text-accent" aria-hidden="true" />
                <span>
                  {nameOf(transfer.fromUserId)} le debe {money.format(transfer.amountCents)} a {nameOf(transfer.toUserId)}
                </span>
              </>
            ) : (
              <>
                <Handshake size={22} className="mt-0.5 flex-none text-accent" aria-hidden="true" />
                <span>Están a mano</span>
              </>
            )}
          </p>
        </>
      )}

      {outsiderPaidCents > 0 ? (
        <p className="flex items-start gap-2 text-[13px] font-semibold text-muted">
          <UserMinus size={18} className="mt-0.5 flex-none" aria-hidden="true" />
          <span>
            {money.format(outsiderPaidCents)} de gastos compartidos los pagó{' '}
            {outsiderNames.length > 0 ? outsiderNames.join(' y ') : 'alguien que ya no está'}; no entra en este balance.
          </span>
        </p>
      ) : null}

      <p className="flex items-start gap-2 text-[13px] font-semibold text-muted">
        <Info size={18} className="mt-0.5 flex-none" aria-hidden="true" />
        <span>Cuenta solo las categorías marcadas como Compartida. Este balance no registra pagos entre ustedes.</span>
      </p>
    </section>
  );
}
