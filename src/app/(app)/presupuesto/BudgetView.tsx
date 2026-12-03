'use client';

import { useMoney } from '@/components/money/MoneyProvider';
import { usePersonal } from '@/components/personal/PersonalProvider';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { CalendarRange, ChevronDown, ClipboardList, OctagonAlert, Plus, Users } from 'lucide-react';
import { PageMain } from '@/components/layout/PageHeader';
import { Money } from '@/components/ui/Money';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { Budget, BudgetCategory, BudgetGroup } from '@/lib/budget';
import { appAlert, appConfirm, appToast } from '@/lib/dialogs';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { GROUP_ICONS } from '@/lib/icons';
import { CategorySheet, type CategorySheetTarget } from './CategorySheet';
import { setGroupSharedAction } from './actions';
import { IncomeSection, type HistoryView, type IncomeMemberView } from './IncomeSection';

export interface BudgetIncomeProps {
  /** YYYY-MM-01 */
  month: string;
  monthLabel: string;
  isPast: boolean;
  members: IncomeMemberView[];
  history: HistoryView[];
  frozenMonthsCount: number;
}

/** Fondo comun activo (aporte < 100 %): el "disponible" reemplaza al ingreso en el resumen. null = como siempre. */
export interface BudgetFundProps {
  /** "50 % de sus ingresos" */
  description: string;
  /** Suma de los ingresos efectivos (para mostrar de donde sale el disponible). */
  incomeCents: number;
}

export function BudgetView({
  budget,
  income,
  fund,
}: {
  budget: Budget;
  income: BudgetIncomeProps;
  fund: BudgetFundProps | null;
}) {
  const money = useMoney();
  const [category, setCategory] = useState<CategorySheetTarget | null>(null);
  // Remonta la hoja en cada apertura para limpiar el estado del formulario.
  const [sheetKey, setSheetKey] = useState(0);
  const { totals, groups } = budget;
  const groupOptions = groups.map((g) => ({ value: g.id, label: g.name }));

  const openCategory = (target: CategorySheetTarget) => {
    setSheetKey((k) => k + 1);
    setCategory(target);
  };

  return (
    <PageMain>
      <SummaryBar
        planCents={totals.planCents}
        incomeCents={fund ? totals.availableCents : totals.incomeCents}
        incomeLabel={fund ? 'Disponible' : 'Ingreso'}
        surplusCents={totals.surplusCents}
        overLabel={fund ? 'del disponible' : 'del ingreso'}
      />

      {fund ? (
        <p className="rounded-md bg-accent-soft px-3 py-2 text-[13px] font-semibold">
          Disponible para gastos ({fund.description}): {money.format(totals.availableCents)} de {money.format(fund.incomeCents)} de
          ingresos.{' '}
          <Link href="/ajustes#fondo-comun" className="inline-flex min-h-tap items-center font-bold text-accent">
            Cambiar en Ajustes
          </Link>
        </p>
      ) : null}

      <IncomeSection {...income} />

      {totals.planCents === 0 ? (
        <section className="card flex items-start gap-3" aria-labelledby="h-vacio">
          <span className="icon-box" aria-hidden="true">
            <ClipboardList size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="h-vacio">Define tu presupuesto</h2>
            <p className="text-muted">
              Todas las categorías están en {money.format(0)}. Abre un grupo, toca una categoría y escribe cuánto planean gastar al mes.
            </p>
          </div>
        </section>
      ) : null}

      {groups.map((g) => (
        <GroupAccordion key={g.id} group={g} onEdit={(c) => openCategory({ mode: 'edit', category: c })} />
      ))}

      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => openCategory({ mode: 'create', groupId: groups[0]?.id ?? '' })}
        disabled={groups.length === 0}
      >
        <Plus size={24} aria-hidden="true" />
        Agregar categoría
      </button>

      <TotalsCard budget={budget} fundActive={fund !== null} />

      <p className="text-[13px] font-semibold text-muted">
        Los rubros anuales se dividen entre 12 y se acumulan mes a mes. Toca una categoría para editar su monto.
      </p>
      <p className="footer-motto">Disciplina hoy, tranquilidad mañana</p>

      {category ? (
        <CategorySheet
          key={`cat-${sheetKey}`}
          target={category}
          groups={groupOptions}
          onClose={() => setCategory(null)}
        />
      ) : null}
    </PageMain>
  );
}

function SummaryBar({
  planCents,
  incomeCents,
  incomeLabel,
  surplusCents,
  overLabel,
}: {
  planCents: number;
  incomeCents: number;
  incomeLabel: string;
  surplusCents: number;
  overLabel: string;
}) {
  const money = useMoney();
  const over = surplusCents < 0;
  return (
    <section
      className="card sticky z-[9] grid grid-cols-3 gap-2 px-4 py-3 text-center"
      style={{ top: 'calc(env(safe-area-inset-top) + 72px)' }}
      aria-label="Resumen del plan"
    >
      <div>
        <Money cents={planCents} className="block text-[17px] font-extrabold" />
        <span className="text-xs font-bold text-muted">Planeado</span>
      </div>
      <div>
        <Money cents={incomeCents} className="block text-[17px] font-extrabold" />
        <span className="text-xs font-bold text-muted">{incomeLabel}</span>
      </div>
      <div className={over ? 'text-danger' : 'text-ok'}>
        <Money cents={surplusCents} className="block text-[17px] font-extrabold" />
        <span className="inline-flex items-center gap-1 text-xs font-bold">
          {over ? <OctagonAlert size={14} aria-hidden="true" /> : null}
          {over ? 'Te pasas' : 'Libre'}
        </span>
      </div>
      {over ? (
        <p className="col-span-3 text-[13px] font-bold text-danger" role="alert">
          Te pasas {money.format(-surplusCents)} {overLabel}
        </p>
      ) : null}
    </section>
  );
}

function GroupAccordion({ group, onEdit }: { group: BudgetGroup; onEdit: (c: BudgetCategory) => void }) {
  const Icon = GROUP_ICONS[group.kind];
  const visible = group.categories.filter((c) => c.isActive);
  const personal = usePersonal();
  const allShared = visible.length > 0 && visible.every((c) => c.isShared === true);
  const [busy, startTransition] = useTransition();

  /** Accion masiva: avisa que NO es historico (cambia el calculo de todos los meses) y pide confirmacion. */
  const onToggleGroup = async () => {
    const next = !allShared;
    const ok = await appConfirm(
      next ? `¿Marcar todo ${group.name} como compartido?` : `¿Quitar lo compartido de ${group.name}?`,
      next
        ? 'Las categorías activas de este grupo pasarán a ser gastos compartidos. Vale para todos los meses, también los pasados: no es histórico.'
        : 'Las categorías activas de este grupo dejarán de ser gastos compartidos. Cambia el balance de todos los meses, también los pasados: no es histórico.',
      { confirmText: next ? 'Sí, marcar' : 'Sí, quitar', cancelText: 'Cancelar' },
    );
    if (!ok) return;
    startTransition(async () => {
      const res = await setGroupSharedAction(group.id, next);
      if (res.ok) await appToast(res.message ?? 'Listo');
      else await appAlert('No se pudo cambiar', res.error ?? 'Intenta de nuevo.', 'danger');
    });
  };
  const isAlert = (status: string) => status === 'warn' || status === 'over';
  const hasAlert = visible.some((c) => isAlert(c.status)) || isAlert(group.status);
  return (
    <details className="group rounded-md bg-surface shadow-1" open={hasAlert}>
      <summary className="block min-h-16 cursor-pointer list-none p-4 [&::-webkit-details-marker]:hidden">
        <div className="flex items-center gap-3">
          <span className="icon-box" aria-hidden="true">
            <Icon size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h2>{group.name}</h2>
            <p className="text-[13px] font-semibold text-muted">
              {group.plannedCents > 0 ? (
                <>
                  Plan <Money cents={group.plannedCents} className="num text-ink" /> · real <Money cents={group.spentCents} className="" />
                </>
              ) : (
                <>
                  Sin plan · real <Money cents={group.spentCents} className="" />
                </>
              )}
            </p>
          </div>
          <ChevronDown size={24} className="flex-none transition-transform duration-200 group-open:rotate-180" aria-hidden="true" />
        </div>
        <ProgressBar
          thin
          label={group.name}
          spentCents={group.spentCents}
          plannedCents={group.plannedCents}
          pct={group.pct}
          status={group.status}
        />
      </summary>
      {visible.length === 0 ? (
        <p className="border-t border-border px-4 py-3 text-muted">Sin categorías todavía.</p>
      ) : (
        <>
          <ul>
            {visible.map((c) => (
              <li key={c.id}>
                <CategoryRow category={c} onEdit={() => onEdit(c)} />
              </li>
            ))}
          </ul>
          {personal ? null : (
          <div className="border-t border-border px-4 py-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm min-h-tap"
              onClick={() => void onToggleGroup()}
              disabled={busy}
              aria-busy={busy}
            >
              <Users size={20} aria-hidden="true" />
              {allShared ? 'Quitar lo compartido de todo el grupo' : 'Marcar todo el grupo como compartido'}
            </button>
          </div>
          )}
        </>
      )}
    </details>
  );
}

function CategoryRow({ category: c, onEdit }: { category: BudgetCategory; onEdit: () => void }) {
  const money = useMoney();
  const personal = usePersonal();
  return (
    <button
      type="button"
      onClick={onEdit}
      className="block min-h-[60px] w-full border-t border-border px-4 py-3 text-left"
      aria-label={`Editar ${c.name}${c.isShared ? ' (compartida)' : ''}`}
    >
      <div className="flex items-center gap-3">
        <span className="icon-box h-10 w-10" aria-hidden="true">
          <CategoryIcon name={c.name} size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <strong className="flex min-w-0 items-center gap-1.5">
              <span className="truncate">{c.name}</span>
              {c.isShared && !personal ? (
                <span className="tag flex-none" title="Gasto compartido: entra en el reparto entre los dos">
                  <Users size={14} aria-hidden="true" />
                  Compartida
                </span>
              ) : null}
            </strong>
            <span className="flex-none text-[13px] font-semibold">
              <Money cents={c.spentCents} /> <span className="text-muted">/ {money.format(c.monthlyCents)}</span>
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            {c.frequency === 'anual' ? (
              <span className="tag" title="El monto anual se divide entre 12 y se aparta cada mes">
                <CalendarRange size={16} aria-hidden="true" />
                Anual {money.format(c.plannedCents)} ÷ 12
              </span>
            ) : (
              <span />
            )}
            <StatusBadge status={c.status} label={c.status === 'noplan' && c.spentCents > 0 ? 'Gasto sin plan' : undefined} />
          </div>
        </div>
      </div>
      <ProgressBar thin label={c.name} spentCents={c.spentCents} plannedCents={c.monthlyCents} pct={c.pct} status={c.status} />
    </button>
  );
}

function TotalsCard({ budget: { totals }, fundActive }: { budget: Budget; fundActive: boolean }) {
  const rows: { label: string; cents: number; strong?: boolean }[] = [
    { label: 'Fijos', cents: totals.fixedCents },
    { label: 'Variables', cents: totals.variableCents },
    { label: 'Hijo(a)', cents: totals.childCents },
    { label: 'Total del plan', cents: totals.planCents, strong: true },
    { label: 'Incluye anuales prorrateadas', cents: totals.annualProratedCents },
  ];
  return (
    <section className="card" aria-labelledby="h-totales">
      <h2 id="h-totales">Totales del mes</h2>
      <dl className="mt-2 grid gap-1">
        {rows.map((r) => (
          <div key={r.label} className={`flex items-baseline justify-between gap-2 ${r.strong ? 'border-t border-border pt-1 font-bold' : ''}`}>
            <dt>{r.label}</dt>
            <dd>
              <Money cents={r.cents} />
            </dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-2 border-t border-border pt-1">
          <dt className="font-bold">{fundActive ? 'Sobrante (disponible − plan)' : 'Sobrante (ingresos − plan)'}</dt>
          <dd className={totals.overIncome ? 'text-danger' : 'text-ok'}>
            <Money cents={totals.surplusCents} />
          </dd>
        </div>
      </dl>
    </section>
  );
}
