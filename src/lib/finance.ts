import { toCents, type Cents } from './money';

/**
 * Fondo comun (aporte %) y reparto de gastos compartidos (migracion 1300). Logica PURA, sin servidor ni DOM.
 *
 * Reglas (acordadas, ver docs/arquitectura.md "Fondo comun y reparto"):
 *  - aporte_i      = ingreso efectivo del mes_i * pct / 100            (centavos, half-up)
 *  - disponible    = suma de los aportes (miembros activos con perfil completo)
 *  - reparto       = solo con modo != 'off' y EXACTAMENTE 2 miembros con perfil completo ese mes
 *      debeA = round(S * shareA) (half-up), debeB = S - debeA        (A = menor user_id: orden estable)
 *      balance_i = pago_i - debe_i; el de balance negativo le debe al otro |balance|
 *  - 50_50 => shareA = 1/2; proporcional => shareA = aporte_A / suma de aportes (suma 0 => 50/50)
 *
 * ARITMETICA ENTERA: un ingreso de hasta ~1e12 centavos por pct*100 (hasta 10 000) supera 2^53, asi que todo producto
 * intermedio va en BigInt. Nunca se usan flotantes para dinero. Los resultados vuelven como `number` (centavos enteros
 * seguros: nunca superan la suma de las entradas, que ya son Number seguros).
 */

export type SplitMode = 'off' | '50_50' | 'proporcional';
export const SPLIT_MODES: readonly SplitMode[] = ['off', '50_50', 'proporcional'];

/** El porcentaje se maneja en CENTESIMAS de punto (33.33 % = 3333; 100 % = 10000): entero, sin floats. */
export const PCT_SCALE = 10_000;
export const DEFAULT_PCT_HUNDREDTHS = PCT_SCALE;
export const DEFAULT_SPLIT_MODE: SplitMode = 'off';

export const SPLIT_MODE_LABELS: Record<SplitMode, string> = {
  off: 'Apagado',
  '50_50': '50-50',
  proporcional: 'Proporcional a lo que aporta cada uno',
};

/** Forma corta, en minusculas, para frases ("cambio el reparto a proporcional"). */
export const SPLIT_MODE_SHORT: Record<SplitMode, string> = {
  off: 'apagado',
  '50_50': '50-50',
  proporcional: 'proporcional',
};

export function isSplitMode(value: unknown): value is SplitMode {
  return typeof value === 'string' && (SPLIT_MODES as readonly string[]).includes(value);
}

/** Mensaje amable cuando se guarda sin cambiar nada (la BD respondería nothing_to_change). */
export const NO_CHANGES_MESSAGE = 'No hay cambios que guardar';

/* ------------------------------------------------------------------ BigInt helpers */

function big(value: number, label: string): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} debe ser un entero de centavos >= 0 (recibido: ${String(value)})`);
  }
  return BigInt(value);
}

/** round-half-up de n/d con n >= 0, d > 0 (division entera exacta, sin floats). */
function roundDiv(n: bigint, d: bigint): bigint {
  return (2n * n + d) / (2n * d);
}

/* ------------------------------------------------------------------ Porcentaje */

/**
 * numeric(5,2) de PostgREST (number o string) -> centesimas enteras. Valor no numerico => 100 % (el defecto);
 * se acota a 0..100 (la BD ya lo garantiza con un CHECK; esto solo evita propagar basura).
 */
export function pctToHundredths(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return DEFAULT_PCT_HUNDREDTHS;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PCT_HUNDREDTHS;
  return Math.min(PCT_SCALE, Math.max(0, Math.round(n * 100)));
}

/** Centesimas -> numero para enviar a la BD ("33.33"). */
export function hundredthsToPct(hundredths: number): number {
  return hundredths / 100;
}

/** "50", "33.33", "12.5" (sin ceros sobrantes). Siempre punto decimal (no depende del locale; ver docs 1500). */
export function formatPct(hundredths: number): string {
  const whole = Math.trunc(hundredths / 100);
  const frac = hundredths % 100;
  if (frac === 0) return String(whole);
  const fracText = String(frac).padStart(2, '0').replace(/0$/, '');
  return `${whole}.${fracText}`;
}

/** Valor para el input de texto ("50", "33.33"). */
export function pctInputValue(hundredths: number): string {
  return formatPct(hundredths);
}

export type ParsePctResult = { ok: true; hundredths: number } | { ok: false; error: string };

/**
 * Lo que escribe la persona: "50", "33.33", "33,33" (la coma se acepta como decimal), " 7 ", "100".
 * 0..100 con hasta 2 decimales. Sin signo, sin notacion cientifica, sin "%".
 */
export function parsePctInput(input: string): ParsePctResult {
  const text = input.trim().replace(/\s*%$/, '').replace(',', '.');
  if (text === '') return { ok: false, error: 'Escribe un porcentaje' };
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) {
    return { ok: false, error: 'Usa un número entre 0 y 100, con hasta 2 decimales' };
  }
  const [intPart = '0', decPart = ''] = text.split('.');
  const hundredths = Number(intPart) * 100 + Number(decPart.padEnd(2, '0'));
  if (hundredths > PCT_SCALE) return { ok: false, error: 'El porcentaje debe estar entre 0 y 100' };
  return { ok: true, hundredths };
}

/* ------------------------------------------------------------------ Historial de ajustes */

export interface SettingsRowLike {
  /** YYYY-MM-01 */
  effective_from: string;
  contribution_pct: number | string;
  split_mode: string;
}

export interface FinanceSettings {
  pctHundredths: number;
  mode: SplitMode;
  /** Mes (YYYY-MM-01) de la fila que rige; null = sin fila (valores por defecto: 100 % y 'off'). */
  effectiveFrom: string | null;
  /** true = sin fila vigente. */
  isDefault: boolean;
}

export const DEFAULT_FINANCE_SETTINGS: FinanceSettings = {
  pctHundredths: DEFAULT_PCT_HUNDREDTHS,
  mode: DEFAULT_SPLIT_MODE,
  effectiveFrom: null,
  isDefault: true,
};

/**
 * Valor efectivo para un mes M (YYYY-MM-01): la fila con MAYOR effective_from <= M. Sin fila => 100 % y 'off'
 * (tambien un mes anterior a la primera fila). Acepta las filas en cualquier orden. Una fila con modo desconocido
 * se ignora (la BD lo impide con un CHECK; aqui se evita propagar basura).
 */
export function settingsForMonth(rows: readonly SettingsRowLike[], month: string): FinanceSettings {
  let best: SettingsRowLike | null = null;
  for (const row of rows) {
    if (!isSplitMode(row.split_mode)) continue;
    if (row.effective_from > month) continue;
    if (best === null || row.effective_from > best.effective_from) best = row;
  }
  if (best === null) return DEFAULT_FINANCE_SETTINGS;
  return {
    pctHundredths: pctToHundredths(best.contribution_pct),
    mode: best.split_mode as SplitMode,
    effectiveFrom: best.effective_from,
    isDefault: false,
  };
}

/** true = la configuracion vigente es la de siempre (100 % y 'off'): la UI no muestra nada nuevo. */
export function isNeutralSettings(s: Pick<FinanceSettings, 'pctHundredths' | 'mode'>): boolean {
  return s.pctHundredths === PCT_SCALE && s.mode === 'off';
}

/**
 * Que campos mandar a set_finance_settings. Un campo va SOLO si la persona lo cambio en el formulario (respecto de los
 * valores con que lo abrio: `prev*`) Y difiere de lo vigente hoy. Asi, con una pantalla vieja, no se revierte en silencio
 * lo que tu pareja cambio mientras tanto (el campo omitido viaja como NULL = la BD conserva lo vigente).
 * Sin `prev*` (cliente viejo) se compara solo con lo vigente.
 */
export function financeChanges(
  input: { pctHundredths: number; mode: SplitMode; prevPctHundredths?: number; prevMode?: SplitMode },
  current: Pick<FinanceSettings, 'pctHundredths' | 'mode'>,
): { pctHundredths?: number; mode?: SplitMode } {
  const out: { pctHundredths?: number; mode?: SplitMode } = {};
  const pctTouched = input.prevPctHundredths === undefined || input.pctHundredths !== input.prevPctHundredths;
  const modeTouched = input.prevMode === undefined || input.mode !== input.prevMode;
  if (pctTouched && input.pctHundredths !== current.pctHundredths) out.pctHundredths = input.pctHundredths;
  if (modeTouched && input.mode !== current.mode) out.mode = input.mode;
  return out;
}

/* ------------------------------------------------------------------ Aportes y fondo comun */

/** aporte = round-half-up(ingreso * pct / 100) en centavos, con BigInt (ingreso 1e12 * 10000 > 2^53). */
export function contributionCents(incomeCents: Cents, pctHundredths: number): Cents {
  if (!Number.isInteger(pctHundredths) || pctHundredths < 0 || pctHundredths > PCT_SCALE) {
    throw new RangeError(`pctHundredths fuera de rango: ${String(pctHundredths)}`);
  }
  return Number(roundDiv(big(incomeCents, 'El ingreso') * BigInt(pctHundredths), BigInt(PCT_SCALE)));
}

export interface IncomeInput {
  userId: string;
  displayName: string;
  /** Ingreso EFECTIVO del mes (base + ajustes), centavos. */
  incomeCents: Cents;
}

export interface MemberContribution extends IncomeInput {
  contributionCents: Cents;
  /** Lo que se queda esa persona fuera del fondo: ingreso - aporte (informativo: "Para ti"). */
  keptCents: Cents;
}

export interface Fund {
  members: MemberContribution[];
  /** Disponible para gastos = suma de los aportes. */
  poolCents: Cents;
  /** Suma de los ingresos efectivos (para comparar con el disponible). */
  incomeCents: Cents;
}

/** Aportes por persona y disponible para gastos. Mantiene el orden recibido. */
export function computeFund(incomes: readonly IncomeInput[], pctHundredths: number): Fund {
  let pool = 0n;
  let income = 0n;
  const members = incomes.map((m) => {
    const contribution = contributionCents(m.incomeCents, pctHundredths);
    pool += BigInt(contribution);
    income += BigInt(m.incomeCents);
    return { ...m, contributionCents: contribution, keptCents: m.incomeCents - contribution };
  });
  return { members, poolCents: Number(pool), incomeCents: Number(income) };
}

/* ------------------------------------------------------------------ Reparto */

/**
 * Participacion de A (primer miembro) en CENTESIMAS de punto: 50_50 => 5000; proporcional => aporte_A / suma
 * (suma 0 => 5000). B = 10000 - A, asi siempre suman 100 %. Solo para MOSTRAR: el calculo usa la fraccion exacta.
 */
export function shareHundredths(mode: Exclude<SplitMode, 'off'>, contributionA: Cents, contributionB: Cents): [number, number] {
  const a = big(contributionA, 'El aporte');
  const total = a + big(contributionB, 'El aporte');
  if (mode === '50_50' || total === 0n) return [PCT_SCALE / 2, PCT_SCALE / 2];
  const shareA = Number(roundDiv(a * BigInt(PCT_SCALE), total));
  return [shareA, PCT_SCALE - shareA];
}

/** Lo que le toca a A de S: round-half-up(S * shareA); B = S - A (sin perder ni inventar centavos). */
export function splitOwed(
  mode: Exclude<SplitMode, 'off'>,
  sharedTotalCents: Cents,
  contributionA: Cents,
  contributionB: Cents,
): [Cents, Cents] {
  const s = big(sharedTotalCents, 'El gasto compartido');
  const a = big(contributionA, 'El aporte');
  const total = a + big(contributionB, 'El aporte');
  const owedA = mode === '50_50' || total === 0n ? roundDiv(s, 2n) : roundDiv(s * a, total);
  return [Number(owedA), Number(s - owedA)];
}

export interface PaidInput {
  paidBy: string;
  /** Suma de gastos compartidos pagados por esa persona en el mes (v_monthly_shared_paid.shared_total), centavos. */
  totalCents: Cents;
}

export interface SplitMemberResult extends MemberContribution {
  /** Participacion en centesimas de punto (5714 = 57.14 %). */
  shareHundredths: number;
  paidCents: Cents;
  owesCents: Cents;
  /** pago - debe. Negativo = debe dinero al otro. */
  balanceCents: Cents;
}

export interface Transfer {
  fromUserId: string;
  toUserId: string;
  amountCents: Cents;
}

export type SplitOutcome =
  | { status: 'off' }
  /** Modo activo pero no hay exactamente 2 miembros con perfil completo ese mes: sin balance. */
  | { status: 'needs_two'; memberCount: number }
  | {
      status: 'ready';
      mode: Exclude<SplitMode, 'off'>;
      /** S: gastos compartidos pagados por los DOS miembros del mes (la base del balance). */
      sharedTotalCents: Cents;
      /** Compartido pagado por alguien que no es miembro de ese mes ("ya no esta"): NO entra al balance. */
      outsiderPaidCents: Cents;
      /** Orden estable: A = menor user_id. */
      members: [SplitMemberResult, SplitMemberResult];
      /** Quien le debe a quien; null = estan a mano. */
      transfer: Transfer | null;
    };

function byUserId(a: { userId: string }, b: { userId: string }): number {
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
}

/**
 * Balance del mes. `members` son los miembros del calculo de ESE mes (los de v_member_monthly_income con perfil
 * completo) con su ingreso efectivo; `paid` viene de v_monthly_shared_paid. Los centavos siempre cuadran:
 * debeA + debeB = S y balanceA + balanceB = 0.
 */
export function computeSplit(input: {
  mode: SplitMode;
  pctHundredths: number;
  members: readonly IncomeInput[];
  paid: readonly PaidInput[];
}): SplitOutcome {
  if (input.mode === 'off') return { status: 'off' };
  if (input.members.length !== 2) return { status: 'needs_two', memberCount: input.members.length };

  const mode = input.mode;
  const fund = computeFund([...input.members].sort(byUserId), input.pctHundredths);
  const [a, b] = fund.members as [MemberContribution, MemberContribution];

  const paidBy = new Map<string, bigint>();
  for (const p of input.paid) {
    paidBy.set(p.paidBy, (paidBy.get(p.paidBy) ?? 0n) + big(p.totalCents, 'Lo pagado'));
  }
  const paidA = paidBy.get(a.userId) ?? 0n;
  const paidB = paidBy.get(b.userId) ?? 0n;
  let outsider = 0n;
  for (const [userId, total] of paidBy) if (userId !== a.userId && userId !== b.userId) outsider += total;

  const sharedTotal = Number(paidA + paidB);
  const [owedA, owedB] = splitOwed(mode, sharedTotal, a.contributionCents, b.contributionCents);
  const [shareA, shareB] = shareHundredths(mode, a.contributionCents, b.contributionCents);
  const balanceA = Number(paidA) - owedA;
  const balanceB = Number(paidB) - owedB;

  let transfer: Transfer | null = null;
  if (balanceA < 0) transfer = { fromUserId: a.userId, toUserId: b.userId, amountCents: -balanceA };
  else if (balanceB < 0) transfer = { fromUserId: b.userId, toUserId: a.userId, amountCents: -balanceB };

  return {
    status: 'ready',
    mode,
    sharedTotalCents: sharedTotal,
    outsiderPaidCents: Number(outsider),
    members: [
      { ...a, shareHundredths: shareA, paidCents: Number(paidA), owesCents: owedA, balanceCents: balanceA },
      { ...b, shareHundredths: shareB, paidCents: Number(paidB), owesCents: owedB, balanceCents: balanceB },
    ],
    transfer,
  };
}

/* ------------------------------------------------------------------ Miembros del mes */

export interface MonthIncomeRow {
  /** YYYY-MM-01 */
  month: string;
  member_id: string;
  display_name: string;
  effective_income: number | string;
}

/**
 * Miembros del CALCULO de un mes: los que aparecen en v_member_monthly_income ese mes (activos entonces; quien salio
 * deja de aparecer desde el mes de su salida) Y tienen el perfil completo (`completedIds`). Devuelve null si la vista
 * no trae ninguna fila de ese mes (mes sin gastos ni ajustes que no es el actual): el llamador usa entonces los
 * miembros activos de hoy. Orden: el de las filas.
 */
export function monthMembersFromView(
  rows: readonly MonthIncomeRow[],
  month: string,
  completedIds: ReadonlySet<string>,
): IncomeInput[] | null {
  const ofMonth = rows.filter((r) => r.month === month);
  if (ofMonth.length === 0) return null;
  return ofMonth
    .filter((r) => completedIds.has(r.member_id))
    .map((r) => ({ userId: r.member_id, displayName: r.display_name, incomeCents: toCents(r.effective_income) }));
}

/** Suma por pagador de las filas de v_monthly_shared_paid (un mes), en centavos. */
export function paidFromView(rows: readonly { paid_by: string; shared_total: number | string }[]): PaidInput[] {
  return rows.map((r) => ({ paidBy: r.paid_by, totalCents: toCents(r.shared_total) }));
}

/* ------------------------------------------------------------------ Textos */

/** "50 % de sus ingresos" / "33.33 % de sus ingresos". */
export function fundDescription(pctHundredths: number): string {
  return `${formatPct(pctHundredths)} % de sus ingresos`;
}
