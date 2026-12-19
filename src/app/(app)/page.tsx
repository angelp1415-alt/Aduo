import Link from 'next/link';
import {
  ChevronRight,
  ClipboardList,
  Hourglass,
  Lightbulb,
  Plus,
  Receipt,
  Settings,
  Tag,
  UserMinus,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { LogoutButton } from '@/components/layout/LogoutButton';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { Money } from '@/components/ui/Money';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/StatusBadge';
import {
  categoryAlerts,
  computeBudget,
  currentMonth,
  dashboardStatus,
  monthLabel,
  monthRange,
  paidLabel,
  projectedSurplusCents,
  usagePct,
  type GroupKind,
} from '@/lib/budget';
import { todayIn } from '@/lib/dates';
import { computeFund, fundDescription, isNeutralSettings, PCT_SCALE } from '@/lib/finance';
import { loadSettingsForMonth, loadSplitForMonth } from '@/lib/finance-data';
import { GROUP_ICONS } from '@/lib/icons';
import { incomesForMonth, monthIso } from '@/lib/income';
import { toCents } from '@/lib/money';
import { getMoneyFormat } from '@/lib/money-server';
import { completedMembers, incomeHeading, leftPartnerText, partnerState, pendingPartnerText } from '@/lib/profile';
import { requireMembership } from '@/lib/session';
import { MOTTO, tipOfDay } from '@/lib/tips';
import { pendingOccurrences } from '@/lib/recurring';
import { loadRecurring } from '@/lib/recurring-data';
import { AlertList } from './AlertList';
import { BalanceCard } from './BalanceCard';
import { PendingList } from './gastos/fijos/PendingList';
import type { PendingView } from './gastos/fijos/types';
import { MonthNav, parseMonthParam } from './presupuesto/MonthNav';

/**
 * Dashboard (docs/diseno/01-pantallas.md "Pantalla 1").
 *
 * Estados de uso (tarjetas, alertas): <80% En orden; 80%..<100% Cerca del limite;
 * EXACTAMENTE 100% = Pagado/Aportado (plan cumplido); SOLO >100% = Excedido.
 * Ver `dashboardStatus` en lib/budget.ts. Presupuesto aun usa `usageStatus` (>=100% = excedido).
 */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const [{ supabase, coupleId, couple, members, formerMembers, coupleName, user, isPersonal }, params, money] = await Promise.all([
    requireMembership(),
    searchParams,
    getMoneyFormat(),
  ]);
  const month = parseMonthParam(params.mes, currentMonth(couple.timeZone));
  const { start, end } = monthRange(month);

  const monthStr = monthIso(month);

  const todayStr = todayIn(couple.timeZone);
  const [groupsRes, categoriesRes, expensesRes, incomeRes, recurring] = await Promise.all([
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
    // Ingreso efectivo del mes por persona (0700): base + ajustes del mes.
    supabase
      .from('v_member_monthly_income')
      .select('month, member_id, display_name, base_income, replace_amount, added, subtracted, effective_income')
      .eq('couple_id', coupleId)
      .eq('month', monthStr),
    // 1900: gastos fijos por confirmar (si la tabla falla, el inicio sigue funcionando sin esa tarjeta).
    loadRecurring(supabase, coupleId, todayStr).catch(() => null),
  ]);
  if (groupsRes.error || categoriesRes.error || expensesRes.error || incomeRes.error) {
    throw new Error('No se pudo cargar el resumen');
  }

  const spentByCategory: Record<string, number> = {};
  for (const e of expensesRes.data) {
    spentByCategory[e.category_id] = (spentByCategory[e.category_id] ?? 0) + toCents(e.amount);
  }

  // Solo perfiles completos suman al total y dan nombre (el provisional "Pareja" no es un dato real).
  const doneMembers = completedMembers(members);
  const incomes = incomesForMonth(doneMembers, incomeRes.data, monthStr);
  const partner = partnerState(members, user.id, formerMembers);

  // Fondo comun (1300): configuracion vigente EN ESE MES. Sin configurar = 100 % y off (la pantalla queda como siempre).
  const settings = await loadSettingsForMonth(supabase, coupleId, monthStr);
  const fund = computeFund(
    incomes.map((i) => ({ userId: i.userId, displayName: i.displayName, incomeCents: i.effectiveCents })),
    settings.pctHundredths,
  );
  const fundActive = settings.pctHundredths < PCT_SCALE;
  const myShare = fund.members.find((m) => m.userId === user.id);
  const splitView = isNeutralSettings(settings)
    ? null
    : await loadSplitForMonth(supabase, {
        coupleId,
        month: monthStr,
        settings,
        incomeRows: incomeRes.data,
        activeIncomes: incomes,
        knownMembers: [...members, ...formerMembers],
      });

  const budget = computeBudget({
    incomesCents: incomes.map((i) => i.effectiveCents),
    availableCents: fund.poolCents,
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
  const hasExpenses = expensesRes.data.length > 0;
  // Orden guiado cuando todo parte en cero: 1) ingresos, 2) presupuesto, 3) primer gasto.
  const needsIncome = totals.incomeCents === 0;
  const needsPlan = !needsIncome && totals.planCents === 0;
  const needsExpense = !needsIncome && !needsPlan && !hasExpenses;
  const names = doneMembers.map((m) => m.display_name).join(' y ');
  const monthParam = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const tip = tipOfDay(todayStr);
  const categoryNames = new Map(categoriesRes.data.map((c) => [c.id, c.name]));
  const recurringById = new Map((recurring?.rows ?? []).map((r) => [r.id, r]));
  const pendingAll: PendingView[] = recurring
    ? pendingOccurrences(recurring.items, recurring.resolved, todayStr).map((p) => {
        const r = recurringById.get(p.recurringId);
        return {
          ...p,
          categoryName: categoryNames.get(r?.category_id ?? '') ?? 'Gasto fijo',
          note: r?.note ?? null,
          amountCents: toCents(r?.amount ?? 0),
        };
      })
    : [];
  const pendingShown = pendingAll.slice(0, 3);

  return (
    <>
      <PageHeader
        title={`Hola, ${names}`}
        subtitle={`${isPersonal ? 'Personal' : coupleName} · ${monthLabel(month)}`}
        actions={
          <>
            <MonthNav month={month} label={monthLabel(month)} />
            <Link href="/ajustes" className="icon-btn" aria-label="Ajustes">
              <Settings size={22} aria-hidden="true" />
            </Link>
            <LogoutButton />
          </>
        }
      />
      <PageMain>
        <section className="rounded-lg bg-accent-soft px-4 py-5" aria-labelledby="h-hero">
          <h2 id="h-hero" className="text-[13px] font-semibold text-muted">
            {incomeHeading(members)} <Money cents={totals.incomeCents} className="text-xl font-extrabold text-ink" />
          </h2>
          <ul className="mt-1 flex flex-wrap gap-x-4 text-[13px] font-semibold text-muted">
            {incomes.map((m) => (
              <li key={m.userId}>
                {m.displayName} {money.format(m.effectiveCents)}
              </li>
            ))}
          </ul>
          {fundActive ? (
            <div className="mt-3 grid gap-1 rounded-md bg-surface px-3 py-2">
              <p className="text-[13px] font-semibold text-muted">
                Disponible para gastos ({fundDescription(settings.pctHundredths)}){' '}
                <Money cents={totals.availableCents} className="text-lg font-extrabold text-ink" />
              </p>
              {myShare ? (
                <p className="text-[13px] font-semibold text-muted">
                  Para ti: <Money cents={myShare.keptCents} className="font-extrabold text-ink" />
                </p>
              ) : null}
            </div>
          ) : null}
          {needsIncome && totals.planCents === 0 ? null : surplus >= 0 ? (
            <>
              <p className="mt-4 text-[17px]">
                Quedan <Money cents={surplus} className="text-4xl font-extrabold leading-none" />
              </p>
              <p className="mt-1 text-muted">para otros gastos, viajes o aumentar el ahorro.</p>
            </>
          ) : (
            <>
              <p className="mt-4 text-[17px] font-bold text-danger">
                Te pasas <Money cents={-surplus} className="text-4xl font-extrabold leading-none" /> del {fundActive ? 'disponible' : 'ingreso'}
              </p>
              <p className="mt-1 text-muted">Revisa el presupuesto o los gastos del mes.</p>
            </>
          )}
        </section>

        {pendingShown.length > 0 ? (
          <section className="grid gap-3" aria-labelledby="h-fijos-pend">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="h-fijos-pend">Gastos fijos por confirmar</h2>
              <Link href="/gastos/fijos" className="inline-flex min-h-tap items-center text-[13px] font-bold text-accent">
                {pendingAll.length > pendingShown.length ? `Ver los ${pendingAll.length}` : 'Ver fijos'}
              </Link>
            </div>
            <PendingList items={pendingShown} />
          </section>
        ) : null}

        {needsIncome ? (
          <GuideCard
            icon={<Wallet size={40} className="text-accent" aria-hidden="true" />}
            title="Empieza agregando tus ingresos"
            text={
              isPersonal
                ? `Todo está en ${money.format(0)} hasta que lo escribas tú. Primero cuéntanos cuánto ganas al mes.`
                : `Todo está en ${money.format(0)} hasta que lo escriban ustedes. Primero cuéntanos cuánto ganan al mes.`
            }
            href="/presupuesto#ingresos-seccion"
            cta="Agregar ingresos"
          />
        ) : null}
        {needsPlan ? (
          <GuideCard
            icon={<ClipboardList size={40} className="text-accent" aria-hidden="true" />}
            title="Define tu presupuesto"
            text={`Las categorías están en ${money.format(0)}. Escribe cuánto ${isPersonal ? 'planeas' : 'planean'} gastar en cada una.`}
            href={`/presupuesto?mes=${monthParam}`}
            cta="Completar categorías"
          />
        ) : null}

        {partner.kind === 'alone' && !isPersonal ? (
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
        {partner.kind === 'left' ? (
          <Link href="/pareja/invitar" className="card flex items-center gap-3 text-ink no-underline">
            <span className="icon-box" aria-hidden="true">
              <UserMinus size={24} />
            </span>
            <span className="min-w-0 flex-1">
              <strong className="block">{leftPartnerText(partner.name)}</strong>
              <span className="text-[13px] font-semibold text-accent">Invitar a otra persona</span>
            </span>
            <ChevronRight size={20} className="flex-none text-muted" aria-hidden="true" />
          </Link>
        ) : null}
        {partner.kind === 'pending' ? (
          <section className="card flex items-center gap-3" aria-label="Tu pareja">
            <span className="icon-box" aria-hidden="true">
              <Hourglass size={24} />
            </span>
            <p className="min-w-0 flex-1">
              <strong className="block">{pendingPartnerText(partner.name)}</strong>
              <span className="text-[13px] font-semibold text-muted">
                El total del mes se completa cuando ponga su ingreso.
              </span>
            </p>
          </section>
        ) : null}

        {splitView ? (
          <BalanceCard
            view={splitView}
            monthLabel={monthLabel(month)}
            planHref={`/presupuesto?mes=${monthParam}`}
            money={money}
          />
        ) : null}

        <AlertList alerts={alerts} monthKey={monthParam} />

        {needsExpense ? (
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
              {totals.planCents > 0
                ? `${money.format(totals.spentCents)} de ${money.format(totals.planCents)}`
                : totals.spentCents > 0
                  ? `${money.format(totals.spentCents)} gastados · sin plan`
                  : 'Sin plan todavía'}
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
                      <Money cents={g.spentCents} className="font-extrabold text-ink" />{' '}
                      {pct === null ? (g.spentCents > 0 ? 'gastados · sin plan' : 'Sin plan todavía') : `de ${money.format(g.plannedCents)} · ${pct}%`}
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
          {totals.planCents > 0 ? (
            <p className="text-[13px] font-semibold text-muted">La línea marca el 80% del plan.</p>
          ) : null}
        </section>

        <Link href={`/gastos?mes=${monthParam}`} className="card flex items-center gap-3 text-ink no-underline">
          <span className="icon-box" aria-hidden="true">
            <Receipt size={24} />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block">Gastos de {monthLabel(month)}</strong>
            <span className="text-[13px] font-semibold text-muted">
              Ver, editar o borrar · total {money.format(totals.spentCents)}
            </span>
          </span>
          <ChevronRight size={20} className="flex-none text-muted" aria-hidden="true" />
        </Link>

        <Link href="/precios" className="card flex items-center gap-3 text-ink no-underline">
          <span className="icon-box" aria-hidden="true">
            <Tag size={24} />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block">Compara precios</strong>
            <span className="text-[13px] font-semibold text-muted">Mira dónde sale más barato tu súper</span>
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

/** Tarjeta de siguiente paso cuando todo esta en cero (estado vacio guiado). */
function GuideCard({
  icon,
  title,
  text,
  href,
  cta,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  href: string;
  cta: string;
}) {
  return (
    <section className="card grid justify-items-center gap-2 py-6 text-center" aria-label={title}>
      {icon}
      <h2>{title}</h2>
      <p className="text-muted">{text}</p>
      <Link href={href} className="btn btn-primary mt-2">
        {cta}
      </Link>
    </section>
  );
}
