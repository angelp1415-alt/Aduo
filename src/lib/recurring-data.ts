import 'server-only';
import type { ServerSupabase } from './supabase/server';
import type { Tables } from './supabase/database.types';
import { addMonths, LOOKBACK_MONTHS, monthStartOf, resolvedKey, type RecurringItem } from './recurring';

export type RecurringRow = Tables<'recurring_expenses'>;

export interface RecurringData {
  rows: RecurringRow[];
  items: RecurringItem[];
  /** Vencimientos ya resueltos (confirmados u omitidos) de la ventana revisada. */
  resolved: Set<string>;
}

/** Gastos fijos de la pareja y sus vencimientos resueltos recientes. RLS limita todo a la pareja de la sesion. */
export async function loadRecurring(supabase: ServerSupabase, coupleId: string, today: string): Promise<RecurringData> {
  const since = addMonths(monthStartOf(today), -(LOOKBACK_MONTHS + 1));
  const [recRes, occRes] = await Promise.all([
    supabase.from('recurring_expenses').select('*').eq('couple_id', coupleId).order('day_of_month').order('created_at'),
    supabase.from('recurring_occurrences').select('recurring_id, due_month').eq('couple_id', coupleId).gte('due_month', since),
  ]);
  if (recRes.error || occRes.error) throw new Error('No se pudieron cargar los gastos fijos');
  const rows = recRes.data;
  return {
    rows,
    items: rows.map((r) => ({ id: r.id, isActive: r.is_active, dayOfMonth: r.day_of_month, startMonth: r.start_month })),
    resolved: new Set(occRes.data.map((o) => resolvedKey(o.recurring_id, o.due_month))),
  };
}
