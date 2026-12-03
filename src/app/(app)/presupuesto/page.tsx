import type { Metadata } from 'next';
import { computeBudget, currentMonth, monthLabel, monthName, monthRange, type GroupKind } from '@/lib/budget';
import {
  incomeHistory,
  incomesForMonth,
  isPastMonth,
  monthIso,
  type AdjustmentKind,
} from '@/lib/income';
import { computeFund, fundDescription, PCT_SCALE } from '@/lib/finance';
import { loadSettingsForMonth } from '@/lib/finance-data';
import { toCents } from '@/lib/money';
import { completedMembers } from '@/lib/profile';
import { requireMembership } from '@/lib/session';
import { BudgetView } from './BudgetView';
import { MonthNav, parseMonthParam } from './MonthNav';
import { PageHeader } from '@/components/layout/PageHeader';

export const metadata: Metadata = { title: 'Presupuesto' };

/** Meses del historial de ingresos y miembros por pareja (cupo 2): limite de filas leidas de la vista. */
const HISTORY_MONTHS = 24;
const MAX_MEMBERS = 2;

export default async function BudgetPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const [{ supabase, coupleId, couple, members, user }, params] = await Promise.all([requireMembership(), searchParams]);
  // Mes actual en la zona de la PAREJA (1500), no la del servidor.
  const thisMonth = currentMonth(couple.timeZone);
  const month = parseMonthParam(params.mes, thisMonth);
  const { start, end } = monthRange(month);

  const monthStr = monthIso(month);
  const currentStr = monthIso(thisMonth);

  // Ingreso efectivo por persona y mes (0700): base + ajustes. Reemplaza al monthly_income fijo.
  // SEGURIDAD/INTEGRIDAD (auditoria-02 M-2): la vista crece con cada mes que tenga gastos o ajustes (meses 2000..2100) y
  // PostgREST corta en max-rows (1000 en Supabase). Leer la vista completa dejaba que muchos meses (p.ej. ajustes en
  // cientos de meses futuros) empujaran fuera las filas del mes visto => ingreso mostrado = base sin ajustes. Por eso:
  // mes visto por igualdad, historial acotado y el conteo de meses a congelar con count exacto.
  const incomeColumns = 'month, member_id, display_name, base_income, replace_amount, added, subtracted, effective_income';
  const [groupsRes, categoriesRes, expensesRes, incomeRes, historyRes, frozenRes, adjustmentsRes] = await Promise.all([
    supabase.from('budget_groups').select('id, name, kind, sort_order').eq('couple_id', coupleId),
    supabase
      .from('categories')
      .select('id, group_id, name, planned_amount, frequency, is_active, is_shared, sort_order')
      .eq('couple_id', coupleId),
    supabase
      .from('expenses')
      .select('category_id, amount')
      .eq('couple_id', coupleId)
      .gte('spent_on', start)
      .lt('spent_on', end),
    supabase.from('v_member_monthly_income').select(incomeColumns).eq('couple_id', coupleId).eq('month', monthStr),
    supabase
      .from('v_member_monthly_income')
      .select(incomeColumns)
      .eq('couple_id', coupleId)
      .order('month', { ascending: false })
      .limit(HISTORY_MONTHS * MAX_MEMBERS),
    supabase
      .from('v_member_monthly_income')
      .select('month', { count: 'exact', head: true })
      .eq('couple_id', coupleId)
      .eq('member_id', user.id)
      .lt('month', currentStr)
      .is('replace_amount', null),
    supabase
      .from('income_adjustments')
      .select('id, member_id, kind, amount, label, note, created_at')
      .eq('couple_id', coupleId)
      .eq('month', monthStr)
      .order('created_at'),
  ]);
  if (
    groupsRes.error ||
    categoriesRes.error ||
    expensesRes.error ||
    incomeRes.error ||
    historyRes.error ||
    frozenRes.error ||
    adjustmentsRes.error
  ) {
    throw new Error('No se pudo cargar el presupuesto');
  }

  const spentByCategory: Record<string, number> = {};
  for (const e of expensesRes.data) {
    spentByCategory[e.category_id] = (spentByCategory[e.category_id] ?? 0) + toCents(e.amount);
  }

  // Solo perfiles completos: el miembro pendiente (nombre provisional "Pareja") no es un ingreso real.
  const incomes = incomesForMonth(completedMembers(members), incomeRes.data, monthStr);

  // Fondo comun (1300): el disponible para gastos de ESE mes. Sin configurar (100 %) todo queda como siempre.
  const settings = await loadSettingsForMonth(supabase, coupleId, monthStr);
  const fund = computeFund(
    incomes.map((i) => ({ userId: i.userId, displayName: i.displayName, incomeCents: i.effectiveCents })),
    settings.pctHundredths,
  );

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
      isShared: c.is_shared,
      sortOrder: c.sort_order,
    })),
    spentByCategory,
  });

  const memberViews = incomes.map((i) => ({
    ...i,
    isMe: i.userId === user.id,
    adjustments: adjustmentsRes.data
      .filter((a) => a.member_id === i.userId)
      .map((a) => ({
        id: a.id,
        kind: a.kind as AdjustmentKind,
        amountCents: toCents(a.amount),
        label: a.label,
        note: a.note,
      })),
  }));

  const history = incomeHistory(historyRes.data, HISTORY_MONTHS).map((h) => {
    const d = new Date(Number(h.month.slice(0, 4)), Number(h.month.slice(5, 7)) - 1, 1);
    return { ...h, label: monthLabel(d), param: h.month.slice(0, 7) };
  });

  return (
    <>
      <PageHeader
        title={`Presupuesto de ${monthName(month)}`}
        subtitle={monthLabel(month)}
        actions={<MonthNav month={month} label={monthLabel(month)} />}
      />
      <BudgetView
        budget={budget}
        fund={
          settings.pctHundredths < PCT_SCALE
            ? { description: fundDescription(settings.pctHundredths), incomeCents: fund.incomeCents }
            : null
        }
        income={{
          month: monthStr,
          monthLabel: monthLabel(month),
          isPast: isPastMonth(monthStr, currentStr),
          members: memberViews,
          history,
          frozenMonthsCount: frozenRes.count ?? 0,
        }}
      />
    </>
  );
}
