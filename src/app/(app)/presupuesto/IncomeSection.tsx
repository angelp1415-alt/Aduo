'use client';

import { useMoney } from '@/components/money/MoneyProvider';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { CircleMinus, CirclePlus, Copy, History, Lock, Pencil, Plus, Replace, Trash2, type LucideIcon } from 'lucide-react';
import { Money } from '@/components/ui/Money';
import { appAlert, appConfirm, appToast } from '@/lib/dialogs';
import { KIND_LABELS, type AdjustmentKind, type IncomeHistoryMonth, type MemberMonthIncome } from '@/lib/income';
import { copyPreviousAdjustmentsAction, deleteIncomeAdjustmentAction } from './actions';
import { AdjustmentSheet, type AdjustmentTarget } from './AdjustmentSheet';
import { IncomeSheet } from './IncomeSheet';

export interface AdjustmentItem {
  id: string;
  kind: AdjustmentKind;
  amountCents: number;
  label: string;
  note: string | null;
}

export interface IncomeMemberView extends MemberMonthIncome {
  isMe: boolean;
  adjustments: AdjustmentItem[];
}

export interface HistoryView extends IncomeHistoryMonth {
  label: string;
  /** Valor de ?mes= (YYYY-MM). */
  param: string;
}

const KIND_ICON: Record<AdjustmentKind, LucideIcon> = { sumar: CirclePlus, restar: CircleMinus, reemplazar: Replace };
const KIND_SIGN: Record<AdjustmentKind, string> = { sumar: '+', restar: '−', reemplazar: '=' };

/**
 * "Ingresos del mes": por persona, ingreso base, ajustes del mes y efectivo. Cada quien edita SOLO lo suyo;
 * lo de la pareja es de solo lectura. Meses pasados se pueden editar con aviso (SweetAlert2).
 */
export function IncomeSection({
  month,
  monthLabel,
  isPast,
  members,
  history,
  frozenMonthsCount,
}: {
  /** YYYY-MM-01 */
  month: string;
  monthLabel: string;
  isPast: boolean;
  members: IncomeMemberView[];
  history: HistoryView[];
  frozenMonthsCount: number;
}) {
  const money = useMoney();
  const [baseOpen, setBaseOpen] = useState(false);
  const [adjustment, setAdjustment] = useState<{ target: AdjustmentTarget | null } | null>(null);
  // Remonta las hojas en cada apertura para limpiar el estado del formulario.
  const [sheetKey, setSheetKey] = useState(0);
  const [busy, startTransition] = useTransition();
  const me = members.find((m) => m.isMe);
  const total = members.reduce((acc, m) => acc + m.effectiveCents, 0);
  const allZero = total === 0 && members.every((m) => m.adjustments.length === 0);

  const pastWarning = async (action: string): Promise<boolean> =>
    !isPast ||
    appConfirm(
      `Estás editando ${monthLabel}`,
      `Es un mes que ya pasó. ${action} cambia el sobrante y los totales de ese mes. ¿Quieres continuar?`,
      { confirmText: 'Sí, continuar', cancelText: 'Cancelar' },
    );

  const openAdjustment = (target: AdjustmentTarget | null) => {
    setSheetKey((k) => k + 1);
    setAdjustment({ target });
  };

  const onDelete = async (item: AdjustmentItem) => {
    const ok = await appConfirm(
      `¿Borrar "${item.label}"?`,
      isPast
        ? `Es de ${monthLabel}, un mes que ya pasó: tu ingreso de ese mes y su sobrante van a cambiar.`
        : 'Tu ingreso de este mes se recalcula sin este ajuste.',
      { danger: true },
    );
    if (!ok) return;
    startTransition(async () => {
      const res = await deleteIncomeAdjustmentAction(item.id);
      if (res.ok) await appToast(res.message ?? 'Eliminado');
      else await appAlert('No se pudo borrar', res.error ?? 'Intenta de nuevo.', 'danger');
    });
  };

  const onCopy = async () => {
    if (!(await pastWarning('Copiar ajustes'))) return;
    startTransition(async () => {
      const res = await copyPreviousAdjustmentsAction(month);
      if (res.ok) await appToast(res.message ?? 'Copiado');
      else await appAlert('No se copió nada', res.error ?? 'Intenta de nuevo.', 'info');
    });
  };

  return (
    <section className="card grid gap-3" aria-labelledby="ingresos" id="ingresos-seccion">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="ingresos">Ingresos de {monthLabel}</h2>
        <span className="text-[13px] font-semibold text-muted">
          Total <Money cents={total} className="font-extrabold text-ink" />
        </span>
      </div>

      {isPast ? (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-[13px] font-bold text-warn">
          Mes pasado: puedes editar tus ajustes, pero te avisaremos antes de guardar.
        </p>
      ) : null}

      {allZero ? (
        <p className="rounded-md bg-accent-soft px-3 py-2 font-semibold">
          Todavía no hay ingresos. Toca &ldquo;Editar ingreso base&rdquo; y escribe cuánto ganas cada mes.
        </p>
      ) : null}

      {members.map((m) => (
        <article key={m.userId} className="grid gap-2 rounded-md border border-border p-3" aria-label={`Ingreso de ${m.displayName}`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[17px] font-bold">
              {m.displayName}
              {m.isMe ? <span className="text-[13px] font-semibold text-muted"> (tú)</span> : null}
            </h3>
            {!m.isMe ? (
              <span className="tag">
                <Lock size={14} aria-hidden="true" />
                Solo lectura
              </span>
            ) : null}
          </div>

          <dl className="grid gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <dt>Ingreso base</dt>
              <dd>
                <Money cents={m.baseCents} />
              </dd>
            </div>
          </dl>

          {m.adjustments.length === 0 ? (
            <p className="text-[13px] font-semibold text-muted">Sin ajustes este mes.</p>
          ) : (
            <ul className="grid gap-1" aria-label={`Ajustes de ${m.displayName}`}>
              {m.adjustments.map((a) => {
                const Icon = KIND_ICON[a.kind];
                return (
                  <li key={a.id} className="flex items-center gap-2">
                    <Icon size={20} className="flex-none text-accent" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-semibold">
                          <span className="sr-only">{KIND_LABELS[a.kind]}: </span>
                          {a.label}
                        </span>
                        <span className="flex-none">
                          <span aria-hidden="true">{KIND_SIGN[a.kind]} </span>
                          <Money cents={a.amountCents} />
                        </span>
                      </div>
                      {a.note ? <p className="truncate text-[13px] font-semibold text-muted">{a.note}</p> : null}
                    </div>
                    {m.isMe ? (
                      <>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Editar ajuste ${a.label}`}
                          disabled={busy}
                          onClick={() =>
                            // El aviso de mes pasado se muestra al guardar (AdjustmentSheet).
                            openAdjustment({
                              id: a.id,
                              kind: a.kind,
                              amountCents: a.amountCents,
                              label: a.label,
                              note: a.note,
                            })
                          }
                        >
                          <Pencil size={20} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="icon-btn text-danger"
                          aria-label={`Borrar ajuste ${a.label}`}
                          disabled={busy}
                          onClick={() => void onDelete(a)}
                        >
                          <Trash2 size={20} aria-hidden="true" />
                        </button>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex items-baseline justify-between gap-2 border-t border-border pt-2 font-bold">
            <span>Ingreso efectivo de {monthLabel}</span>
            <Money cents={m.effectiveCents} className="num text-[17px]" />
          </div>

          {m.isMe ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSheetKey((k) => k + 1);
                  setBaseOpen(true);
                }}
              >
                <Pencil size={20} aria-hidden="true" />
                Editar ingreso base
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => openAdjustment(null)}
              >
                <Plus size={20} aria-hidden="true" />
                Agregar ajuste
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void onCopy()}>
                <Copy size={20} aria-hidden="true" />
                Copiar ajustes del mes anterior
              </button>
            </div>
          ) : null}
        </article>
      ))}

      <p className="text-[13px] font-semibold text-muted">
        Ajustes: <strong>sumar</strong> un ingreso extra, <strong>restar</strong> un descuento o <strong>reemplazar</strong> tu
        ingreso base solo ese mes.{members.length > 1 ? ' Cada quien edita solo lo suyo.' : ''}
      </p>

      {history.length > 0 ? (
        <details className="rounded-md bg-surface-2">
          <summary className="flex min-h-tap cursor-pointer items-center gap-2 px-3 font-bold">
            <History size={20} aria-hidden="true" />
            Historial de meses
          </summary>
          <ul className="grid gap-1 px-3 pb-3">
            {history.map((h) => (
              <li key={h.month} className="flex items-baseline justify-between gap-2">
                <Link href={`?mes=${h.param}`} scroll={false} className="inline-flex min-h-tap items-center font-bold text-accent">
                  {h.label}
                </Link>
                <span className="text-right text-[13px] font-semibold text-muted">
                  {h.members.map((x) => `${x.displayName} ${money.format(x.effectiveCents)}`).join(' · ')} ·{' '}
                  <Money cents={h.totalCents} className="font-extrabold text-ink" />
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {me ? (
        <IncomeSheet
          key={`income-${sheetKey}`}
          open={baseOpen}
          onClose={() => setBaseOpen(false)}
          displayName={me.displayName}
          incomeCents={me.baseCents}
          frozenMonthsCount={frozenMonthsCount}
        />
      ) : null}
      {adjustment ? (
        <AdjustmentSheet
          key={`adj-${sheetKey}`}
          month={month}
          monthLabel={monthLabel}
          isPast={isPast}
          target={adjustment.target}
          onClose={() => setAdjustment(null)}
        />
      ) : null}
    </section>
  );
}
