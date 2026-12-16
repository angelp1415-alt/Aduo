import type { Metadata } from 'next';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { todayIn } from '@/lib/dates';
import { toCents } from '@/lib/money';
import { requireMembership } from '@/lib/session';
import { GoalsView } from './GoalsView';
import type { GoalView } from './types';

export const metadata: Metadata = { title: 'Metas' };

const RECENT = 6;

/** Metas de ahorro (2000). Todo se carga con la pareja de la sesion (RLS + filtro explicito). */
export default async function GoalsPage() {
  const { supabase, coupleId, couple, members, formerMembers, user } = await requireMembership();
  const today = todayIn(couple.timeZone);

  const [goalsRes, contribRes] = await Promise.all([
    supabase.from('goals').select('id, name, target_total, monthly_contribution, target_date, is_paused, created_at').eq('couple_id', coupleId).order('created_at'),
    supabase
      .from('goal_contributions')
      .select('id, goal_id, amount, contributed_on, note, contributed_by, created_at')
      .eq('couple_id', coupleId)
      .order('contributed_on', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);
  if (goalsRes.error || contribRes.error) throw new Error('No se pudieron cargar las metas');

  const names = new Map([...members, ...formerMembers].map((m) => [m.user_id, m.display_name]));
  const byGoal = new Map<string, typeof contribRes.data>();
  for (const c of contribRes.data) byGoal.set(c.goal_id, [...(byGoal.get(c.goal_id) ?? []), c]);

  const goals: GoalView[] = goalsRes.data.map((g) => {
    const items = byGoal.get(g.id) ?? [];
    const perMember = new Map<string, number>();
    let total = 0;
    for (const c of items) {
      const cents = toCents(c.amount);
      total += cents;
      perMember.set(c.contributed_by, (perMember.get(c.contributed_by) ?? 0) + cents);
    }
    return {
      id: g.id,
      name: g.name,
      targetCents: toCents(g.target_total),
      contributedCents: total,
      monthlyCents: toCents(g.monthly_contribution),
      targetDate: g.target_date,
      isPaused: g.is_paused,
      recent: items.slice(0, RECENT).map((c) => ({
        id: c.id,
        amountCents: toCents(c.amount),
        contributedOn: c.contributed_on,
        note: c.note,
        byName: names.get(c.contributed_by) ?? 'Alguien',
        isMine: c.contributed_by === user.id,
      })),
      byMember: [...perMember.entries()].map(([id, cents]) => ({ name: names.get(id) ?? 'Alguien', cents })),
    };
  });

  return (
    <>
      <PageHeader title="Metas" />
      <PageMain>
        <GoalsView goals={goals} today={today} />
      </PageMain>
    </>
  );
}
