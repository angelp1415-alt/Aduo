import Link from 'next/link';
import { ChevronRight, Lightbulb, Plus, Receipt, UserPlus } from 'lucide-react';
import { LogoutButton } from '@/components/layout/LogoutButton';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { Money } from '@/components/ui/Money';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/StatusBadge';
import {
  categoryAlerts,
  computeBudget,
  dashboardStatus,
  monthLabel,
  monthRange,
  paidLabel,
  projectedSurplusCents,
  usagePct,
  type GroupKind,
} from '@/lib/budget';
import { todayInRD } from '@/lib/dates';
import { GROUP_ICONS } from '@/lib/icons';
import { formatMoney, toCents } from '@/lib/money';
import { requireMembership } from '@/lib/session';
import { MOTTO, tipOfDay } from '@/lib/tips';
import { AlertList } from './AlertList';
import { MonthNav, parseMonthParam } from './presupuesto/MonthNav';

/**
 * Dashboard (docs/diseno/01-pantallas.md "Pantalla 1").
 *
 * Estados de uso (tarjetas, alertas): <80% En orden; 80%..<100% Cerca del limite;
 * EXACTAMENTE 100% = Pagado/Aportado (plan cumplido); SOLO >100% = Excedido.
 * Ver `dashboardStatus` en lib/budget.ts. Presupuesto aun usa `usageStatus` (>=100% = excedido).
 */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const [{ supabase, coupleId, members, coupleName }, params] = await Promise.all([requireMembership(), searchParams]);
  const month = parseMonthParam(params.mes);
  const { start, end } = monthRange(month);

  const [groupsRes, categoriesRes, expensesRes] = await Promise.all([
    supabase.from('budget_groups').select('id, name, kind, sort_order').eq('couple_id', coupleId),
    supabase
      .from('categories')
      .select('id, group_id, name, planned_amount, frequency, is_active, sort_order')
      .eq('couple_id', coupleId),
    supabase
      .from('expenses')
      .select('category_id, amount')
      .eq('couple_id', coupleId)
      .gte('spent_on', start)
      .lt('spent_on', end),
  ]);
  if (groupsRes.error || categoriesRes.error || expensesRes.error) {
    throw new Error('No se pudo cargar el resumen');
  }

  const spentByCategory: Record<string, number> = {};
  for (const e of expensesRes.data) {
    spentByCategory[e.category_id] = (spentByCategory[e.category_id] ?? 0) + toCents(e.amount);
  }

  const budget = computeBudget({
    incomesCents: members.map((m) => toCents(m.monthly_income)),
    groups: groupsRes.data.map((g) => ({ id: g.id, name: g.name, kind: g.kind as GroupKind, sortOrder: g.sort_order })),
    categories: categoriesRes.data.map((c) => ({
      id: c.id,
      groupId: c.group_id,
      name: c.name,
      plannedCents: toCents(c.planned_amount),
      frequency: c.frequency,
      isActive: c.is_active,
      sortOrder: c.sort_order,
    })),
    spentByCategory,
  });

  const { totals, groups } = budget;
  const surplus = projectedSurplusCents(budget);
  const alerts = categoryAlerts(budget);
  const isEmpty = expensesRes.data.length === 0;
  const names = members.map((m) => m.display_name).join(' y ');
  const monthParam = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const tip = tipOfDay(todayInRD());

  return (
    <>
      <PageHeader
        title={`Hola, ${names}`}
        subtitle={`${coupleName} · ${monthLabel(month)}`}
        actions={
          <>
            <MonthNav month={month} label={monthLabel(month)} />
            <LogoutButton />
          </>
        }
      />
      <PageMain>
        <section className="rounded-lg bg-accent-soft px-4 py-5" aria-labelledby="h-hero">
          <h2 id="h-hero" className="text-[13px] font-semibold text-muted">
            Ingreso conjunto <Money cents={totals.incomeCents} className="text-xl font-extrabold text-ink" />
          </h2>
          <ul className="mt-1 flex flex-wrap gap-x-4 text-[13px] font-semibold text-muted">
            {members.map((m) => (
              <li key={m.user_id}>
                {m.display_name} {formatMoney(toCents(m.monthly_income))}
              </li>
            ))}
          </ul>
          {surplus >= 0 ? (
            <p className="mt-4 text-[17px]">
              Quedan{' '}
              <Money cents={surplus} className="text-4xl font-extrabold leading-none" />
            </p>
          ) : (
            <p className="mt-4 text-[17px] font-bold text-danger">
              Te pasas <Money cents={-surplus} className="text-4xl font-extrabold leading-none" /> del ingreso
            </p>
          )}
          <p className="mt-1 text-muted">
            {surplus >= 0 ? 'para otros gastos, viajes o aumentar el ahorro.' : 'Revisa el presupuesto o los gastos del mes.'}
          </p>
        </section>

        {members.length < 2 ? (
          <Link href="/pareja/invitar" className="card flex items-center gap-3 no-underline">
            <span className="icon-box" aria-hidden="true">
              <UserPlus size={24} />
            </span>
            <span className="min-w-0 flex-1">
              <strong className="block">Invita a tu pareja</strong>
              <span className="text-[13px] font-semibold text-muted">Genera un código para que se una.</span>
            </span>
          </Link>
        ) : null}

        <AlertList alerts={alerts} monthKey={monthParam} />

        {isEmpty ? (
          <div className="card grid justify-items-center gap-2 py-6 text-center">
            <Receipt size={40} className="text-accent" aria-hidden="true" />
            <p className="font-bold">Anota tu primer gasto; todo suma.</p>
            <Link href="/gastos/nuevo" className="btn btn-primary mt-2">
              <Plus size={24} aria-hidden="true" />
              Agregar el primer gasto
            </Link>
          </div>
        ) : null}

        <section aria-labelledby="h-g" className="grid gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="h-g">Planeado vs real</h2>
            <span className="text-[13px] font-semibold text-muted">
              {formatMoney(totals.spentCents)} de {formatMoney(totals.planCents)}
            </span>
          </div>
          {groups.map((g) => {
            const Icon = GROUP_ICONS[g.kind];
            const status = dashboardStatus(g.spentCents, g.plannedCents);
            const pct = usagePct(g.spentCents, g.plannedCents);
            return (
              <Link
                key={g.id}
                href={`/presupuesto?mes=${monthParam}`}
                className="card block text-ink no-underline"
              >
                <div className="flex items-center gap-3">
                  <span className="icon-box" aria-hidden="true">
                    <Icon size={24} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[17px] font-bold">{g.name}</h3>
                    <div className="text-[13px] font-semibold text-muted">
                      <Money cents={g.spentCents} className="font-extrabold text-ink" /> de {formatMoney(g.plannedCents)} · {pct}%
                    </div>
                  </div>
                  <StatusBadge status={status} label={status === 'paid' ? paidLabel(g.name) : undefined} />
                  <ChevronRight size={20} className="flex-none text-muted" aria-hidden="true" />
                </div>
                <ProgressBar
                  label={g.name}
                  spentCents={g.spentCents}
                  plannedCents={g.plannedCents}
                  pct={pct}
                  status={status}
                />
              </Link>
            );
          })}
          <p className="text-[13px] font-semibold text-muted">La línea marca el 80% del plan.</p>
        </section>

        <Link href={`/gastos?mes=${monthParam}`} className="card flex items-center gap-3 text-ink no-underline">
          <span className="icon-box" aria-hidden="true">
            <Receipt size={24} />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block">Gastos de {monthLabel(month)}</strong>
            <span className="text-[13px] font-semibold text-muted">
              Ver, editar o borrar · total {formatMoney(totals.spentCents)}
            </span>
          </span>
          <ChevronRight size={20} className="flex-none text-muted" aria-hidden="true" />
        </Link>

        <aside className="flex items-center gap-3 rounded-md bg-surface-2 px-4 py-3" aria-label="Tip del día">
          <Lightbulb size={24} className="flex-none text-accent" aria-hidden="true" />
          <div>
            <div className="text-[13px] font-semibold text-muted">Tip del día</div>
            <p>
              <strong>{tip.title}</strong> {tip.body}{' '}
              <Link href="/gastos/nuevo" className="inline-flex min-h-tap items-center font-bold text-accent">
                Agregar gasto
              </Link>
            </p>
          </div>
        </aside>
        <p className="footer-motto">{MOTTO}</p>
      </PageMain>
    </>
  );
}
