import 'server-only';
import {
  computeSplit,
  monthMembersFromView,
  paidFromView,
  settingsForMonth,
  type FinanceSettings,
  type IncomeInput,
  type SplitOutcome,
} from './finance';
import type { MemberMonthIncome } from './income';
import type { ServerSupabase } from './supabase/server';

/**
 * Lectura de la configuracion del fondo comun vigente en un mes (1300). Una sola fila: la de mayor effective_from
 * <= mes (la regla de la BD). Quien no puede leer (RLS) o falla la consulta lanza: la pantalla muestra su error.
 */
export async function loadSettingsForMonth(
  supabase: ServerSupabase,
  coupleId: string,
  month: string,
): Promise<FinanceSettings> {
  const { data, error } = await supabase
    .from('couple_finance_settings')
    .select('effective_from, contribution_pct, split_mode')
    .eq('couple_id', coupleId)
    .lte('effective_from', month)
    .order('effective_from', { ascending: false })
    .limit(1);
  if (error) throw new Error('No se pudo leer el fondo común');
  return settingsForMonth(data ?? [], month);
}

export interface SplitView {
  settings: FinanceSettings;
  outcome: SplitOutcome;
  /** Nombre por user_id de quienes participan o pagaron (activos y ex-miembros), para el texto. */
  names: Record<string, string>;
  /** Hay miembros que pagaron compartido pero no son parte del balance de ese mes (ya no estan). */
  outsiderNames: string[];
}

/**
 * Reparto del mes: configuracion de ESE mes + gastos compartidos por pagador + miembros del calculo de ese mes
 * (los de v_member_monthly_income con perfil completo; si la vista no trae filas de ese mes, los activos de hoy).
 */
export async function loadSplitForMonth(
  supabase: ServerSupabase,
  args: {
    coupleId: string;
    month: string;
    settings: FinanceSettings;
    /** Filas de v_member_monthly_income de ESE mes (ya leidas por la pagina). */
    incomeRows: { month: string; member_id: string; display_name: string; effective_income: number | string }[];
    /** Activos de hoy con ingreso del mes (fallback) y todos los miembros conocidos (activos + ex) para nombres/perfil. */
    activeIncomes: MemberMonthIncome[];
    knownMembers: { user_id: string; display_name: string; profile_completed: boolean }[];
  },
): Promise<SplitView> {
  const { coupleId, month, settings } = args;
  const names: Record<string, string> = {};
  for (const m of args.knownMembers) names[m.user_id] = m.display_name;

  if (settings.mode === 'off') {
    return { settings, outcome: { status: 'off' }, names, outsiderNames: [] };
  }

  const { data, error } = await supabase
    .from('v_monthly_shared_paid')
    .select('paid_by, shared_total')
    .eq('couple_id', coupleId)
    .eq('month', month);
  if (error) throw new Error('No se pudo leer el reparto');

  const completed = new Set(args.knownMembers.filter((m) => m.profile_completed).map((m) => m.user_id));
  const fromView = monthMembersFromView(args.incomeRows, month, completed);
  const members: IncomeInput[] =
    fromView ??
    args.activeIncomes.map((i) => ({ userId: i.userId, displayName: i.displayName, incomeCents: i.effectiveCents }));

  const paid = paidFromView(data ?? []);
  const outcome = computeSplit({ mode: settings.mode, pctHundredths: settings.pctHundredths, members, paid });
  for (const m of members) names[m.userId] = m.displayName;

  const memberIds = new Set(members.map((m) => m.userId));
  const outsiderNames = paid
    .filter((p) => p.totalCents > 0 && !memberIds.has(p.paidBy))
    .map((p) => names[p.paidBy] ?? 'Alguien que ya no está');
  return { settings, outcome, names, outsiderNames };
}
