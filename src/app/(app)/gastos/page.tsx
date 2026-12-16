import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus, Repeat } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { currentMonth, monthLabel, monthRange } from '@/lib/budget';
import { todayIn } from '@/lib/dates';
import { filterExpenses, groupByDay, sumByKey, sumCents, type ExpenseItem } from '@/lib/expenses';
import { toCents } from '@/lib/money';
import { requireMembership } from '@/lib/session';
import { uuidField } from '@/lib/validation';
import { MonthNav, parseMonthParam } from '../presupuesto/MonthNav';
import { ExpenseFilters } from './ExpenseFilters';
import { ExpenseList, type ListCategory, type ListMember } from './ExpenseList';

export const metadata: Metadata = { title: 'Gastos' };

/** Parametro de filtro: solo uuid; cualquier otra cosa se ignora (no se confia en la URL). */
function uuidParam(value: string | undefined): string | null {
  const parsed = uuidField.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string; persona?: string; categoria?: string }>;
}) {
  const [{ supabase, coupleId, couple, members, formerMembers, user }, params] = await Promise.all([requireMembership(), searchParams]);
  const month = parseMonthParam(params.mes, currentMonth(couple.timeZone));
  const { start, end } = monthRange(month);

  const [categoriesRes, expensesRes] = await Promise.all([
    supabase.from('categories').select('id, name, is_active').eq('couple_id', coupleId),
    supabase
      .from('expenses')
      .select('id, category_id, paid_by, amount, spent_on, note')
      .eq('couple_id', coupleId)
      .gte('spent_on', start)
      .lt('spent_on', end)
      .order('spent_on', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);
  if (categoriesRes.error || expensesRes.error) throw new Error('No se pudieron cargar los gastos');

  const all: ExpenseItem[] = expensesRes.data.map((e) => ({
    id: e.id,
    categoryId: e.category_id,
    paidBy: e.paid_by,
    amountCents: toCents(e.amount),
    spentOn: e.spent_on,
    note: e.note,
  }));

  // Filtros validados contra la pareja: un id ajeno simplemente no filtra nada.
  // (se aceptan tambien los exmiembros: sus gastos siguen en la pareja y se pueden filtrar).
  const paidBy = [...members, ...formerMembers].some((m) => m.user_id === params.persona) ? (params.persona ?? null) : null;
  const catParam = uuidParam(params.categoria);
  const categoryId = categoriesRes.data.some((c) => c.id === catParam) ? catParam : null;

  const filtered = filterExpenses(all, { paidBy, categoryId });
  const monthTotal = sumCents(all);
  const filteredTotal = sumCents(filtered);
  const byPerson = sumByKey(all, 'paidBy');

  const listCategories: ListCategory[] = categoriesRes.data
    .map((c) => ({ id: c.id, name: c.name, isActive: c.is_active }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  // Activos primero y luego quienes salieron: sus nombres deben seguir resolviendose en los gastos que pagaron.
  const listMembers: ListMember[] = [
    ...members.map((m) => ({ row: m, left: false })),
    ...formerMembers.map((m) => ({ row: m, left: true })),
  ].map(({ row, left }) => ({
    userId: row.user_id,
    name: row.display_name,
    isMe: row.user_id === user.id,
    left,
    monthCents: byPerson[row.user_id] ?? 0,
  }));

  return (
    <>
      <PageHeader
        title="Gastos"
        subtitle={monthLabel(month)}
        actions={
          <>
            <MonthNav month={month} label={monthLabel(month)} />
            <Link href="/gastos/fijos" className="icon-btn" aria-label="Gastos fijos">
              <Repeat size={22} aria-hidden="true" />
            </Link>
            <Link href="/gastos/nuevo" className="icon-btn text-accent" aria-label="Agregar gasto">
              <Plus size={24} aria-hidden="true" />
            </Link>
          </>
        }
      />
      <PageMain>
        <ExpenseFilters
          members={listMembers}
          categories={listCategories}
          paidBy={paidBy}
          categoryId={categoryId}
          mes={params.mes}
        />
        <ExpenseList
          days={groupByDay(filtered)}
          today={todayIn(couple.timeZone)}
          members={listMembers}
          categories={listCategories}
          monthTotalCents={monthTotal}
          filteredTotalCents={filteredTotal}
          filteredCount={filtered.length}
          isFiltered={paidBy !== null || categoryId !== null}
          monthCount={all.length}
        />
      </PageMain>
    </>
  );
}
