import { describe, expect, it } from 'vitest';
import {
  computeBudget,
  currentMonth,
  monthLabel,
  monthRange,
  monthlyAmount,
  usagePct,
  usageStatus,
  type BudgetCategoryInput,
  type BudgetGroupInput,
} from './budget';

// FIXTURE EXPLICITO con montos de ejemplo. NO es la plantilla de la app: desde la migracion 0700
// private.seed_couple_template siembra estos mismos grupos/nombres con TODOS los montos en 0.
const groups: BudgetGroupInput[] = [
  { id: 'g-fijo', name: 'Fijos', kind: 'fijo', sortOrder: 1 },
  { id: 'g-var', name: 'Variables', kind: 'variable', sortOrder: 2 },
  { id: 'g-hijo', name: 'Hijo(a)', kind: 'hijo', sortOrder: 3 },
];

let seq = 0;
const cat = (
  groupId: string,
  name: string,
  pesos: number,
  frequency: 'mensual' | 'anual' = 'mensual',
  isActive = true,
): BudgetCategoryInput => ({
  id: `c-${++seq}`,
  groupId,
  name,
  plannedCents: pesos * 100,
  frequency,
  isActive,
  sortOrder: seq,
});

const sampleCategories: BudgetCategoryInput[] = [
  cat('g-fijo', 'Apartamento', 15000),
  cat('g-fijo', 'Luz', 2800),
  cat('g-fijo', 'Internet casa', 2000),
  cat('g-fijo', 'Internet celulares', 2000),
  cat('g-var', 'Alimentación', 10000),
  cat('g-var', 'Transporte', 6000),
  cat('g-var', 'Salud/imprevistos', 4000),
  cat('g-var', 'Diversión', 3000),
  cat('g-var', 'Ahorro/metas', 5200),
  cat('g-hijo', 'Educación', 6000),
  cat('g-hijo', 'Merienda', 2000),
  cat('g-hijo', 'Ahorro futuro', 2000),
  cat('g-hijo', 'Cumpleaños', 5000, 'anual'),
  cat('g-hijo', 'Navidad', 2000, 'anual'),
];

describe('monthlyAmount (prorrateo)', () => {
  it('deja igual un rubro mensual', () => {
    expect(monthlyAmount(1_500_000, 'mensual')).toBe(1_500_000);
  });

  it('divide un rubro anual entre 12 redondeando a centavos como Postgres', () => {
    expect(monthlyAmount(500_000, 'anual')).toBe(41_667); // 5,000 / 12 = 416.666.. -> 416.67
    expect(monthlyAmount(200_000, 'anual')).toBe(16_667); // 2,000 / 12 = 166.666.. -> 166.67
    expect(monthlyAmount(600_000, 'anual')).toBe(50_000); // 6,000 / 12 = 500
  });

  it('redondea .5 hacia arriba (half away from zero)', () => {
    expect(monthlyAmount(6, 'anual')).toBe(1); // 0.06 / 12 = 0.005 -> 0.01
  });
});

describe('usageStatus / usagePct', () => {
  it('ok bajo 80%, warn de 80 a 99.99%, over desde 100%', () => {
    expect(usageStatus(7_999, 10_000)).toBe('ok');
    expect(usageStatus(8_000, 10_000)).toBe('warn');
    expect(usageStatus(9_999, 10_000)).toBe('warn');
    expect(usageStatus(10_000, 10_000)).toBe('over');
  });

  it('99.6% no se marca excedido aunque el porcentaje redondeado sea 100', () => {
    expect(usagePct(9_960, 10_000)).toBe(100);
    expect(usageStatus(9_960, 10_000)).toBe('warn');
  });

  it('plan en 0: "sin plan" (sin porcentaje), con o sin gasto', () => {
    expect(usageStatus(0, 0)).toBe('noplan');
    expect(usageStatus(100, 0)).toBe('noplan');
    expect(usagePct(0, 0)).toBeNull();
    expect(usagePct(100, 0)).toBeNull();
  });
});

describe('computeBudget con montos de ejemplo (fixture explicito)', () => {
  const budget = computeBudget({
    incomesCents: [3_300_000, 4_000_000],
    groups,
    categories: sampleCategories,
  });

  it('totaliza por tipo de grupo (README del esquema)', () => {
    expect(budget.totals.fixedCents).toBe(2_180_000); // 21,800
    expect(budget.totals.variableCents).toBe(2_820_000); // 28,200
    expect(budget.totals.childCents).toBe(1_058_334); // 10,583.34
  });

  it('total plan, ingresos y sobrante = ingresos - plan', () => {
    expect(budget.totals.planCents).toBe(6_058_334); // 60,583.34
    expect(budget.totals.incomeCents).toBe(7_300_000); // 73,000
    expect(budget.totals.surplusCents).toBe(1_241_666); // 12,416.66
    expect(budget.totals.overIncome).toBe(false);
  });

  it('suma de anuales prorrateadas', () => {
    expect(budget.totals.annualProratedCents).toBe(58_334); // 416.67 + 166.67
  });

  it('respeta el orden de grupos y expone la cuota mensual por categoria', () => {
    expect(budget.groups.map((g) => g.name)).toEqual(['Fijos', 'Variables', 'Hijo(a)']);
    const hijo = budget.groups[2];
    expect(hijo?.categories.find((c) => c.name === 'Cumpleaños')?.monthlyCents).toBe(41_667);
  });
});

describe('computeBudget todo en cero (plantilla 0700)', () => {
  // Mismos nombres que la plantilla, montos en 0.
  const zeroCats: BudgetCategoryInput[] = [
    cat('g-fijo', 'Apartamento', 0),
    cat('g-var', 'Alimentación', 0),
    cat('g-hijo', 'Cumpleaños', 0, 'anual'),
  ];

  it('sin ingresos, sin plan y sin gastos: todo 0, sin NaN ni Infinity', () => {
    const b = computeBudget({ incomesCents: [0, 0], groups, categories: zeroCats });
    expect(b.totals).toMatchObject({ incomeCents: 0, planCents: 0, surplusCents: 0, spentCents: 0, overIncome: false });
    for (const g of b.groups) {
      expect(g.pct).toBeNull();
      expect(g.status).toBe('noplan');
      for (const c of g.categories) {
        expect(c.pct).toBeNull();
        expect(Number.isFinite(c.monthlyCents)).toBe(true);
      }
    }
    const all = JSON.stringify(b);
    expect(all).not.toContain('NaN');
    expect(all).not.toContain('Infinity');
  });

  it('gasto sin plan: pct null y estado "sin plan" (no 0%, no 100%)', () => {
    const apt = zeroCats[0]!;
    const b = computeBudget({
      incomesCents: [0],
      groups,
      categories: zeroCats,
      spentByCategory: { [apt.id]: 12_000 },
    });
    const c = b.groups[0]!.categories[0]!;
    expect(c.spentCents).toBe(12_000);
    expect(c.pct).toBeNull();
    expect(c.status).toBe('noplan');
    expect(b.totals.spentCents).toBe(12_000);
  });
});

describe('computeBudget casos borde', () => {
  it('excluye categorias inactivas del plan pero cuenta su gasto real', () => {
    const cats = [cat('g-fijo', 'Luz', 2800), cat('g-fijo', 'Vieja', 1000, 'mensual', false)];
    const inactive = cats[1]!;
    const b = computeBudget({
      incomesCents: [100_000],
      groups: [groups[0]!],
      categories: cats,
      spentByCategory: { [inactive.id]: 50_000 },
    });
    expect(b.totals.planCents).toBe(280_000);
    expect(b.totals.spentCents).toBe(50_000);
  });

  it('marca overIncome y sobrante negativo si el plan supera el ingreso', () => {
    const b = computeBudget({ incomesCents: [1_000_000], groups, categories: sampleCategories });
    expect(b.totals.surplusCents).toBe(-5_058_334);
    expect(b.totals.overIncome).toBe(true);
  });

  it('calcula estado del grupo con el gasto real', () => {
    const transporte = sampleCategories.find((c) => c.name === 'Transporte')!;
    const b = computeBudget({
      incomesCents: [7_300_000],
      groups,
      categories: sampleCategories,
      spentByCategory: { [transporte.id]: 620_000 },
    });
    const variables = b.groups.find((g) => g.kind === 'variable')!;
    expect(variables.categories.find((c) => c.id === transporte.id)?.status).toBe('over');
    expect(variables.spentCents).toBe(620_000);
    expect(variables.status).toBe('ok');
  });

  it('sin miembros ni grupos todo es 0', () => {
    const b = computeBudget({ incomesCents: [], groups: [], categories: [] });
    expect(b.totals).toMatchObject({ incomeCents: 0, planCents: 0, surplusCents: 0, overIncome: false });
  });
});

describe('meses', () => {
  it('monthRange da [inicio, inicio del siguiente) incluso en diciembre', () => {
    expect(monthRange(new Date(2026, 10, 26))).toEqual({ start: '2026-11-01', end: '2026-12-01' });
    expect(monthRange(new Date(2026, 11, 31))).toEqual({ start: '2026-12-01', end: '2027-01-01' });
  });

  it('currentMonth usa la zona de la pareja, no la del servidor', () => {
    // 1 dic 02:00 UTC = 30 nov 22:00 en Santo Domingo, pero ya 1 dic 03:00 en Madrid
    const now = new Date(Date.UTC(2026, 11, 1, 2, 0));
    const rd = currentMonth('America/Santo_Domingo', now);
    expect([rd.getFullYear(), rd.getMonth(), rd.getDate()]).toEqual([2026, 10, 1]);
    const madrid = currentMonth('Europe/Madrid', now);
    expect([madrid.getFullYear(), madrid.getMonth(), madrid.getDate()]).toEqual([2026, 11, 1]);
  });

  it('currentMonth: fin de año en zonas al este y al oeste de UTC', () => {
    // 31 dic 2026 12:30 UTC: ya es 1 ene 2027 en Kiritimati (UTC+14), sigue siendo 2026 en Honolulu (UTC-10)
    const now = new Date(Date.UTC(2026, 11, 31, 12, 30));
    const east = currentMonth('Pacific/Kiritimati', now);
    expect([east.getFullYear(), east.getMonth()]).toEqual([2027, 0]);
    const west = currentMonth('Pacific/Honolulu', now);
    expect([west.getFullYear(), west.getMonth()]).toEqual([2026, 11]);
  });

  it('monthLabel en español capitalizado', () => {
    expect(monthLabel(new Date(2026, 10, 1))).toBe('Noviembre 2026');
  });
});

describe('computeBudget con fondo comun (availableCents, 1300)', () => {
  const plan = [cat('g-fijo', 'Apartamento', 20000), cat('g-var', 'Alimentación', 10000)];

  it('sin availableCents el disponible es todo el ingreso (nada cambia con el fondo al 100 %)', () => {
    const b = computeBudget({ incomesCents: [4_000_000, 3_000_000], groups, categories: plan });
    expect(b.totals.incomeCents).toBe(7_000_000);
    expect(b.totals.availableCents).toBe(7_000_000);
    expect(b.totals.surplusCents).toBe(4_000_000);
  });

  it('con availableCents el sobrante y overIncome usan el disponible, no el ingreso', () => {
    // 40,000 + 30,000 al 50 % => 35,000 disponibles; plan 30,000 => sobran 5,000.
    const b = computeBudget({ incomesCents: [4_000_000, 3_000_000], availableCents: 3_500_000, groups, categories: plan });
    expect(b.totals.incomeCents).toBe(7_000_000);
    expect(b.totals.availableCents).toBe(3_500_000);
    expect(b.totals.surplusCents).toBe(500_000);
    expect(b.totals.overIncome).toBe(false);
  });

  it('disponible menor que el plan => te pasas (overIncome)', () => {
    const b = computeBudget({ incomesCents: [4_000_000, 3_000_000], availableCents: 2_000_000, groups, categories: plan });
    expect(b.totals.surplusCents).toBe(-1_000_000);
    expect(b.totals.overIncome).toBe(true);
  });

  it('disponible 0 (pct 0) sin NaN ni Infinity', () => {
    const b = computeBudget({ incomesCents: [4_000_000], availableCents: 0, groups, categories: plan });
    expect(b.totals.surplusCents).toBe(-3_000_000);
    expect(Number.isFinite(b.totals.surplusCents)).toBe(true);
  });
});
