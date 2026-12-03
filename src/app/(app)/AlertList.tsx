'use client';

import { useEffect, useState } from 'react';
import { OctagonAlert, TriangleAlert, X } from 'lucide-react';
import { useMoney } from '@/components/money/MoneyProvider';
import type { CategoryAlert } from '@/lib/budget';

const MAX_VISIBLE = 2;
const storageKey = (monthKey: string) => `pareja:alerts-dismissed:${monthKey}`;

/**
 * Alertas del mes: excedidas (role=alert) y cerca del limite (role=status). Maximo 2 visibles
 * + "Ver todas". Se descartan por mes (localStorage, por dispositivo; si no hay almacenamiento
 * simplemente reaparecen).
 */
export function AlertList({ alerts, monthKey }: { alerts: CategoryAlert[]; monthKey: string }) {
  const money = useMoney();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey(monthKey));
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura unica de almacenamiento del navegador tras hidratar
      setDismissed(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
    } catch {
      setDismissed([]);
    }
  }, [monthKey]);

  const keyOf = (a: CategoryAlert) => `${a.categoryId}:${a.kind}`;
  const pending = alerts.filter((a) => !dismissed.includes(keyOf(a)));
  if (pending.length === 0) return null;
  const shown = showAll ? pending : pending.slice(0, MAX_VISIBLE);

  const dismiss = (a: CategoryAlert) => {
    const next = [...dismissed, keyOf(a)];
    setDismissed(next);
    try {
      window.localStorage.setItem(storageKey(monthKey), JSON.stringify(next));
    } catch {
      /* sin almacenamiento */
    }
  };

  return (
    <section aria-label="Alertas" className="grid gap-2">
      {shown.map((a) => {
        const over = a.kind === 'over';
        const Icon = over ? OctagonAlert : TriangleAlert;
        return (
          <div
            key={keyOf(a)}
            role={over ? 'alert' : 'status'}
            className={`flex items-start gap-3 rounded-md border-l-4 p-3 ${
              over ? 'border-danger bg-danger-soft' : 'border-warn bg-warn-soft'
            }`}
          >
            <Icon size={24} className={`mt-0.5 flex-none ${over ? 'text-danger' : 'text-warn'}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <strong className="block">{over ? `${a.name} superó el 100%` : `${a.name} va en ${a.pct}%`}</strong>
              <span className="text-[15px]">
                {over
                  ? `Te pasaste ${money.format(a.excessCents)} este mes.`
                  : `Quedan ${money.format(a.remainingCents)} del mes.`}
              </span>
            </div>
            <button type="button" className="icon-btn -my-1" aria-label={`Descartar alerta de ${a.name}`} onClick={() => dismiss(a)}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      {pending.length > MAX_VISIBLE ? (
        <button type="button" className="btn btn-ghost justify-self-start" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Ver menos' : `Ver todas (${pending.length})`}
        </button>
      ) : null}
    </section>
  );
}
