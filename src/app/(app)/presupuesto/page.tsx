import type { Metadata } from 'next';
import { computeBudget, monthLabel, monthName, monthRange, type GroupKind } from '@/lib/budget';
import { toCents } from '@/lib/money';
import { requireMembership } from '@/lib/session';
import { BudgetView, type BudgetMember } from './BudgetView';
import { MonthNav, parseMonthParam } from './MonthNav';
import { PageHeader } from '@/components/layout/PageHeader';

export const metadata: Metadata = { title: 'Presupuesto' };

export default async function BudgetPage({ searchParams }: { searchParams: Promise<{ mes?: string; aviso?: string }> }) {
  const [{ supabase, coupleId, members, user }, params] = await Promise.all([requireMembership(), searchParams]);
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
    throw new Error('No se pudo cargar el presupuesto');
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

  const viewMembers: BudgetMember[] = members.map((m) => ({
    userId: m.user_id,
    displayName: m.display_name,
    incomeCents: toCents(m.monthly_income),
    isMe: m.user_id === user.id,
  }));

  return (
    <>
      <PageHeader
        title={`Presupuesto de ${monthName(month)}`}
        subtitle={monthLabel(month)}
        actions={<MonthNav month={month} label={monthLabel(month)} />}
      />
      <BudgetView budget={budget} members={viewMembers} profileNotice={params.aviso === 'perfil'} />
    </>
  );
}
