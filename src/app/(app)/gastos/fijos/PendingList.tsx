'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Check, LoaderCircle, SkipForward } from 'lucide-react';
import { useMoney } from '@/components/money/MoneyProvider';
import { Field } from '@/components/ui/Field';
import { Sheet } from '@/components/ui/Sheet';
import { shortDate } from '@/lib/dates';
import { appAlert, appToast } from '@/lib/dialogs';
import { confirmRecurringAction, skipRecurringAction } from './actions';
import type { PendingView } from './types';

function dueText(p: PendingView): string {
  if (p.daysOverdue === 0) return 'Vence hoy';
  return `Venció el ${shortDate(p.dueDate)}`;
}

/** Vencimientos de gastos fijos por confirmar: Confirmar (monto fijo), Otro monto u Omitir. Nunca se crea un gasto solo. */
export function PendingList({ items }: { items: PendingView[] }) {
  const router = useRouter();
  const money = useMoney();
  const [busy, setBusy] = useState<string | null>(null);
  const [custom, setCustom] = useState<PendingView | null>(null);
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);

  const keyOf = (p: PendingView) => `${p.recurringId}|${p.dueMonth}`;

  async function run(p: PendingView, kind: 'confirm' | 'skip', customAmount?: string): Promise<boolean> {
    setBusy(keyOf(p));
    try {
      const result =
        kind === 'confirm'
          ? await confirmRecurringAction({ recurringId: p.recurringId, dueMonth: p.dueMonth, amount: customAmount })
          : await skipRecurringAction({ recurringId: p.recurringId, dueMonth: p.dueMonth });
      if (result.ok) {
        void appToast(kind === 'confirm' ? 'Gasto registrado' : 'Omitido este mes');
        router.refresh();
        return true;
      }
      if (result.fieldErrors?.amount) {
        setAmountError(result.fieldErrors.amount);
      } else {
        await appAlert('No se pudo completar', result.error ?? 'Inténtalo de nuevo.', 'danger');
        router.refresh();
      }
      return false;
    } catch {
      await appAlert('No se pudo completar', 'Revisa tu conexión e intenta de nuevo.', 'danger');
      return false;
    } finally {
      setBusy(null);
    }
  }

  if (items.length === 0) return null;
  return (
    <>
      <ul className="grid gap-3">
        {items.map((p) => {
          const isBusy = busy === keyOf(p);
          return (
            <li key={keyOf(p)} className="card grid gap-3">
              <div className="flex items-center gap-3">
                <span className="icon-box" aria-hidden="true">
                  <CalendarClock size={24} />
                </span>
                <div className="min-w-0 flex-1">
                  <strong className="block truncate">{p.note || p.categoryName}</strong>
                  <span className="text-[13px] font-semibold text-muted">
                    {p.categoryName} · {dueText(p)}
                  </span>
                </div>
                <strong className="flex-none">{money.format(p.amountCents)}</strong>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary btn-sm" disabled={isBusy} onClick={() => void run(p, 'confirm')}>
                  {isBusy ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}
                  Confirmar
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={isBusy}
                  onClick={() => {
                    setAmount(money.input(p.amountCents));
                    setAmountError(null);
                    setCustom(p);
                  }}
                >
                  Otro monto
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={() => void run(p, 'skip')}>
                  <SkipForward size={18} aria-hidden="true" />
                  Omitir
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <Sheet open={custom !== null} onClose={() => setCustom(null)} title="Confirmar con otro monto">
        {custom ? (
          <form
            className="grid gap-3"
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              if (!amount.trim()) return setAmountError('Escribe el monto');
              if (await run(custom, 'confirm', amount)) setCustom(null);
            }}
          >
            <p className="text-muted">
              {custom.note || custom.categoryName}. El monto habitual es {money.format(custom.amountCents)}.
            </p>
            <Field
              id="recurring-custom-amount"
              name="amount"
              label={`Monto real (${money.symbol})`}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              error={amountError ?? undefined}
              autoFocus
            />
            <button type="submit" className="btn btn-primary" disabled={busy !== null}>
              Registrar gasto
            </button>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
