import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { todayIn } from '@/lib/dates';
import { toCents } from '@/lib/money';
import { completedMembers } from '@/lib/profile';
import { pendingOccurrences, upcomingOccurrences } from '@/lib/recurring';
import { loadRecurring } from '@/lib/recurring-data';
import { requireMembership } from '@/lib/session';
import { PendingList } from './PendingList';
import { RecurringManager, type ManagerCategory, type ManagerMember } from './RecurringManager';
import type { PendingView, RecurringView, UpcomingView } from './types';

export const metadata: Metadata = { title: 'Gastos fijos' };

/** Gastos fijos (1900): plantillas mensuales, lo pendiente por confirmar y lo que viene. Todo con la pareja de la sesion. */
export default async function RecurringPage() {
  const { supabase, coupleId, couple, members, user } = await requireMembership();
  const today = todayIn(couple.timeZone);

  const [data, groupsRes, categoriesRes] = await Promise.all([
    loadRecurring(supabase, coupleId, today),
    supabase.from('budget_groups').select('id, name').eq('couple_id', coupleId),
    supabase.from('categories').select('id, group_id, name, sort_order, is_active').eq('couple_id', coupleId),
  ]);
  if (groupsRes.error || categoriesRes.error) throw new Error('No se pudo cargar la página');

  const groupName = new Map(groupsRes.data.map((g) => [g.id, g.name]));
  const categoryName = new Map(categoriesRes.data.map((c) => [c.id, c.name]));
  const active = categoriesRes.data
    .filter((c) => c.is_active)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'es'));
  const categories: ManagerCategory[] = active.map((c) => ({ id: c.id, name: c.name, group: groupName.get(c.group_id) ?? '' }));
  const people = completedMembers(members);
  const payerName = new Map([...members].map((m) => [m.user_id, m.display_name]));
  const managerMembers: ManagerMember[] = people.map((m) => ({ userId: m.user_id, name: m.display_name, isMe: m.user_id === user.id }));

  const byId = new Map(data.rows.map((r) => [r.id, r]));
  const rows: RecurringView[] = data.rows.map((r) => ({
    id: r.id,
    categoryId: r.category_id,
    categoryName: categoryName.get(r.category_id) ?? 'Sin categoría',
    paidBy: r.paid_by,
    payerName: payerName.get(r.paid_by) ?? '',
    amountCents: toCents(r.amount),
    dayOfMonth: r.day_of_month,
    note: r.note,
    isActive: r.is_active,
  }));

  const toView = (id: string) => {
    const r = byId.get(id);
    return { categoryName: categoryName.get(r?.category_id ?? '') ?? 'Gasto fijo', note: r?.note ?? null, amountCents: toCents(r?.amount ?? 0) };
  };
  const pending: PendingView[] = pendingOccurrences(data.items, data.resolved, today).map((p) => ({ ...p, ...toView(p.recurringId) }));
  const upcoming: UpcomingView[] = upcomingOccurrences(data.items, data.resolved, today).map((u) => ({
    recurringId: u.recurringId,
    dueDate: u.dueDate,
    daysUntil: u.daysUntil,
    ...toView(u.recurringId),
  }));

  return (
    <>
      <PageHeader
        title="Gastos fijos"
        actions={
          <Link href="/gastos" className="icon-btn" aria-label="Volver a Gastos">
            <ChevronLeft size={24} aria-hidden="true" />
          </Link>
        }
      />
      <PageMain>
        {pending.length > 0 ? (
          <section className="grid gap-3" aria-labelledby="h-pendientes">
            <h2 id="h-pendientes">Por confirmar</h2>
            <PendingList items={pending} />
          </section>
        ) : null}
        <RecurringManager rows={rows} upcoming={upcoming} categories={categories} members={managerMembers} />
      </PageMain>
    </>
  );
}
