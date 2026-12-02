import { describe, expect, it } from 'vitest';
import { computeBudget } from './budget';
import {
  adjustmentsToCopy,
  effectiveIncomeCents,
  FROZEN_BASE_LABEL,
  incomeHistory,
  incomesForMonth,
  isPastMonth,
  monthIso,
  monthsToFreeze,
  previousMonthIso,
  totalIncomeCents,
  type IncomeViewRow,
} from './income';

const peso = (n: number) => n * 100;
const none = { replaceCents: null, addedCents: 0, subtractedCents: 0 };

describe('effectiveIncomeCents', () => {
  // Cifras explicitas de prueba (no son valores por defecto de la app).
  it('sin ajustes = ingreso base', () => {
    expect(effectiveIncomeCents({ baseCents: peso(33000), ...none })).toBe(peso(33000));
  });
  it('sumar', () => {
    expect(effectiveIncomeCents({ baseCents: peso(33000), ...none, addedCents: peso(5000) })).toBe(peso(38000));
  });
  it('restar', () => {
    expect(effectiveIncomeCents({ baseCents: peso(33000), ...none, subtractedCents: peso(3000) })).toBe(peso(30000));
  });
  it('reemplazar + sumar: el reemplazo sustituye al base y luego se suma', () => {
    expect(
      effectiveIncomeCents({ baseCents: peso(33000), replaceCents: peso(20000), addedCents: peso(1500), subtractedCents: 0 }),
    ).toBe(peso(21500));
  });
  it('resultado negativo => 0', () => {
    expect(effectiveIncomeCents({ baseCents: peso(1000), ...none, subtractedCents: peso(5000) })).toBe(0);
  });
  it('reemplazar con 0 es valido (ingreso 0 ese mes, no cae al base)', () => {
    expect(effectiveIncomeCents({ baseCents: peso(33000), replaceCents: 0, addedCents: 0, subtractedCents: 0 })).toBe(0);
    expect(effectiveIncomeCents({ baseCents: peso(33000), replaceCents: 0, addedCents: peso(700), subtractedCents: 0 })).toBe(peso(700));
  });
  it('todo en cero => 0 (sin NaN)', () => {
    expect(effectiveIncomeCents({ baseCents: 0, ...none })).toBe(0);
  });
});

describe('incomesForMonth', () => {
  const members = [
    { user_id: 'u1', display_name: 'Uno', monthly_income: 33000 },
    { user_id: 'u2', display_name: 'Dos', monthly_income: 0 },
  ];
  const row = (over: Partial<IncomeViewRow>): IncomeViewRow => ({
    month: '2026-11-01',
    member_id: 'u1',
    display_name: 'Uno',
    base_income: 33000,
    replace_amount: null,
    added: 0,
    subtracted: 0,
    effective_income: 33000,
    ...over,
  });

  it('sin filas en la vista: el efectivo es el base vigente (mes sin ajustes)', () => {
    const r = incomesForMonth(members, [], '2027-03-01');
    expect(r.map((i) => i.effectiveCents)).toEqual([peso(33000), 0]);
    expect(totalIncomeCents(r)).toBe(peso(33000));
  });

  it('usa la fila del mes y no mezcla otros meses ni otras personas', () => {
    const rows = [
      row({ added: 5000 }),
      row({ month: '2026-10-01', added: 999 }),
      row({ member_id: 'u2', display_name: 'Dos', base_income: 0, effective_income: 0 }),
    ];
    const r = incomesForMonth(members, rows, '2026-11-01');
    expect(r[0]).toMatchObject({ addedCents: peso(5000), effectiveCents: peso(38000), replaceCents: null });
    expect(r[1]?.effectiveCents).toBe(0);
  });

  it('reemplazar 0 en la vista llega como 0 (no null)', () => {
    const r = incomesForMonth(members, [row({ replace_amount: 0 })], '2026-11-01');
    expect(r[0]?.replaceCents).toBe(0);
    expect(r[0]?.effectiveCents).toBe(0);
  });

  it('acepta numeric como string (PostgREST)', () => {
    const r = incomesForMonth(members, [row({ base_income: '33000.50', added: '10.25' })], '2026-11-01');
    expect(r[0]?.baseCents).toBe(3_300_050);
    expect(r[0]?.effectiveCents).toBe(3_301_075);
  });

  it('alimenta computeBudget: todo en cero sin NaN', () => {
    const zero = incomesForMonth([{ user_id: 'u', display_name: 'X', monthly_income: 0 }], [], '2026-11-01');
    const b = computeBudget({ incomesCents: zero.map((i) => i.effectiveCents), groups: [], categories: [] });
    expect(b.totals.incomeCents).toBe(0);
    expect(Number.isNaN(b.totals.surplusCents)).toBe(false);
  });
});

describe('meses', () => {
  it('monthIso / previousMonthIso (cruce de anio)', () => {
    expect(monthIso(new Date(2026, 10, 15))).toBe('2026-11-01');
    expect(previousMonthIso('2026-11-01')).toBe('2026-10-01');
    expect(previousMonthIso('2027-01-01')).toBe('2026-12-01');
  });
  it('isPastMonth compara contra el mes actual', () => {
    expect(isPastMonth('2026-10-01', '2026-11-01')).toBe(true);
    expect(isPastMonth('2026-11-01', '2026-11-01')).toBe(false);
    expect(isPastMonth('2027-01-01', '2026-11-01')).toBe(false);
  });
});

describe('monthsToFreeze (cambio de ingreso base)', () => {
  const rows = [
    { month: '2026-09-01', member_id: 'u1', replace_amount: null },
    { month: '2026-10-01', member_id: 'u1', replace_amount: 500 }, // ya tiene reemplazar
    { month: '2026-10-01', member_id: 'u2', replace_amount: null }, // otra persona
    { month: '2026-11-01', member_id: 'u1', replace_amount: null }, // mes actual: no se congela
    { month: '2026-08-01', member_id: 'u1', replace_amount: 0 }, // reemplazar 0 cuenta como reemplazo
    { month: '2026-09-01', member_id: 'u1', replace_amount: null }, // repetido
  ];
  it('solo meses pasados, de esa persona, sin reemplazar; ordenados y sin repetidos', () => {
    expect(monthsToFreeze(rows, 'u1', '2026-11-01')).toEqual(['2026-09-01']);
  });
  it('sin meses pasados no hay nada que congelar', () => {
    expect(monthsToFreeze([], 'u1', '2026-11-01')).toEqual([]);
  });
  it('el nombre del ajuste congelado es el acordado', () => {
    expect(FROZEN_BASE_LABEL).toBe('Ingreso base anterior');
  });
});

describe('adjustmentsToCopy', () => {
  const adj = (kind: 'sumar' | 'restar' | 'reemplazar', pesos: number, label: string) => ({
    kind,
    amountCents: peso(pesos),
    label,
    note: null,
  });
  it('copia todo si el destino esta vacio', () => {
    const prev = [adj('sumar', 100, 'Extra'), adj('reemplazar', 50, 'Base')];
    expect(adjustmentsToCopy(prev, [])).toHaveLength(2);
  });
  it('omite repetidos y no duplica el reemplazar si el destino ya tiene uno', () => {
    const prev = [adj('sumar', 100, 'Extra'), adj('reemplazar', 50, 'Base')];
    const existing = [adj('sumar', 100, ' extra '), adj('reemplazar', 70, 'Otro')];
    expect(adjustmentsToCopy(prev, existing)).toEqual([]);
  });
  it('solo un reemplazar entre los copiados', () => {
    const prev = [adj('reemplazar', 50, 'A'), adj('reemplazar', 60, 'B')];
    expect(adjustmentsToCopy(prev, [])).toHaveLength(1);
  });
});

describe('incomeHistory', () => {
  const r = (month: string, id: string, name: string, eff: number): IncomeViewRow => ({
    month,
    member_id: id,
    display_name: name,
    base_income: eff,
    replace_amount: null,
    added: 0,
    subtracted: 0,
    effective_income: eff,
  });
  it('un item por mes, mas reciente primero, con total', () => {
    const h = incomeHistory([r('2026-10-01', 'a', 'Ana', 100), r('2026-11-01', 'a', 'Ana', 200), r('2026-11-01', 'b', 'Beto', 50)]);
    expect(h.map((m) => m.month)).toEqual(['2026-11-01', '2026-10-01']);
    expect(h[0]?.totalCents).toBe(25_000);
    expect(h[0]?.members.map((m) => m.displayName)).toEqual(['Ana', 'Beto']);
  });
});
