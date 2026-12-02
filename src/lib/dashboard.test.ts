import { describe, expect, it } from 'vitest';
import {
  categoryAlerts,
  computeBudget,
  dashboardStatus,
  paidLabel,
  projectedSurplusCents,
  usageStatus,
  type BudgetCategoryInput,
} from './budget';
import { tipOfDay, TIPS } from './tips';

const peso = (n: number) => n * 100;

describe('dashboardStatus: exactamente 100% = pagado, solo >100% = excedido', () => {
  const plan = peso(1000);
  it('< 80% en orden', () => {
    expect(dashboardStatus(0, plan)).toBe('ok');
    expect(dashboardStatus(peso(799), plan)).toBe('ok');
  });
  it('80% .. <100% cerca del limite (umbral exacto, sin redondeo)', () => {
    expect(dashboardStatus(peso(800), plan)).toBe('warn');
    expect(dashboardStatus(peso(999), plan)).toBe('warn');
    expect(dashboardStatus(99_999, plan)).toBe('warn'); // 999.99 de 1000 muestra "100%" pero NO esta pagado
  });
  it('exactamente 100% = pagado', () => {
    expect(dashboardStatus(plan, plan)).toBe('paid');
  });
  it('> 100% = excedido (incluso por un centavo)', () => {
    expect(dashboardStatus(plan + 1, plan)).toBe('over');
    expect(dashboardStatus(peso(1200), plan)).toBe('over');
  });
  it('plan 0: "sin plan", con o sin gasto (no es excedido ni 0%)', () => {
    expect(dashboardStatus(0, 0)).toBe('noplan');
    expect(dashboardStatus(1, 0)).toBe('noplan');
  });
  it('usageStatus (Presupuesto) conserva la regla anterior: >=100% over', () => {
    expect(usageStatus(plan, plan)).toBe('over');
  });
  it('etiqueta Pagado/Aportado', () => {
    expect(paidLabel('Apartamento')).toBe('Pagado');
    expect(paidLabel('Ahorro/metas')).toBe('Aportado');
    expect(paidLabel('Ahorro futuro')).toBe('Aportado');
    expect(paidLabel('Fijos')).toBe('Pagado');
  });
});

// FIXTURE EXPLICITO (montos de ejemplo, NO la plantilla de la app, que nace en 0): Transporte (6,200 de 6,000) excede en 200.
const groups = [
  { id: 'g1', name: 'Fijos', kind: 'fijo' as const, sortOrder: 1 },
  { id: 'g2', name: 'Variables', kind: 'variable' as const, sortOrder: 2 },
  { id: 'g3', name: 'Hijo(a)', kind: 'hijo' as const, sortOrder: 3 },
];
let n = 0;
const c = (
  groupId: string,
  name: string,
  pesos: number,
  extra: Partial<BudgetCategoryInput> = {},
): BudgetCategoryInput => ({
  id: `c${++n}`,
  groupId,
  name,
  plannedCents: peso(pesos),
  frequency: 'mensual',
  isActive: true,
  sortOrder: n,
  ...extra,
});
const cats = [
  c('g1', 'Apartamento', 15000),
  c('g1', 'Luz', 2800),
  c('g1', 'Internet casa', 2000),
  c('g1', 'Internet celulares', 2000),
  c('g2', 'Alimentación', 10000),
  c('g2', 'Transporte', 6000),
  c('g2', 'Salud/imprevistos', 4000),
  c('g2', 'Diversión', 3000),
  c('g2', 'Ahorro/metas', 5200),
  c('g3', 'Educación', 3500),
  c('g3', 'Merienda', 1500),
  c('g3', 'Ahorro futuro', 1500),
  c('g3', 'Cumpleaños', 6000, { frequency: 'anual' }),
  c('g3', 'Navidad', 6000, { frequency: 'anual' }),
];
const id = (name: string) => cats.find((x) => x.name === name)!.id;

describe('projectedSurplusCents (ingreso - suma de max(planeado, real))', () => {
  const incomesCents = [peso(33000), peso(40000)];

  it('sin gastos = sobrante planeado (15,500)', () => {
    const b = computeBudget({ incomesCents, groups, categories: cats });
    expect(projectedSurplusCents(b)).toBe(peso(15500));
  });

  it('ejemplo del diseno: Transporte excede 200 -> RD$ 15,300', () => {
    const b = computeBudget({
      incomesCents,
      groups,
      categories: cats,
      spentByCategory: {
        [id('Apartamento')]: peso(15000),
        [id('Luz')]: peso(2800),
        [id('Internet casa')]: peso(2000),
        [id('Alimentación')]: peso(8400),
        [id('Transporte')]: peso(6200),
        [id('Salud/imprevistos')]: peso(2000),
      },
    });
    expect(projectedSurplusCents(b)).toBe(peso(15300));
  });

  it('gastar menos que el plan NO aumenta el sobrante proyectado', () => {
    const b = computeBudget({
      incomesCents,
      groups,
      categories: cats,
      spentByCategory: { [id('Alimentación')]: peso(100) },
    });
    expect(projectedSurplusCents(b)).toBe(peso(15500));
  });

  it('categoria inactiva: sin plan, pero su gasto real si cuenta', () => {
    const luz = cats.find((x) => x.name === 'Luz')!;
    const inactive = [...cats.filter((x) => x.name !== 'Luz'), { ...luz, isActive: false }];
    const b = computeBudget({ incomesCents, groups, categories: inactive, spentByCategory: { [luz.id]: peso(500) } });
    // plan activo = 57,500 - 2,800; mas 500 real de la inactiva
    expect(projectedSurplusCents(b)).toBe(peso(73000 - (57500 - 2800) - 500));
  });

  it('puede ser negativo (plan por encima del ingreso)', () => {
    const b = computeBudget({ incomesCents: [peso(1000)], groups, categories: cats });
    expect(projectedSurplusCents(b)).toBeLessThan(0);
  });
});

describe('categoryAlerts', () => {
  it('ordena: excedidas primero, luego cercanas; 100% exacto no alerta', () => {
    const b = computeBudget({
      incomesCents: [peso(73000)],
      groups,
      categories: cats,
      spentByCategory: {
        [id('Transporte')]: peso(6200), // over (+200)
        [id('Alimentación')]: peso(8400), // warn 84%
        [id('Luz')]: peso(2800), // paid exacto
        [id('Diversión')]: peso(1000), // ok
      },
    });
    const alerts = categoryAlerts(b);
    expect(alerts.map((a) => [a.name, a.kind])).toEqual([
      ['Transporte', 'over'],
      ['Alimentación', 'warn'],
    ]);
    expect(alerts[0]?.excessCents).toBe(peso(200));
    expect(alerts[1]?.remainingCents).toBe(peso(1600));
    expect(alerts[1]?.pct).toBe(84);
  });
});

describe('tipOfDay', () => {
  it('es determinista y rota dia a dia', () => {
    expect(tipOfDay('2026-11-26')).toBe(tipOfDay('2026-11-26'));
    expect(tipOfDay('2026-11-27')).not.toBe(tipOfDay('2026-11-26'));
    const seen = new Set(['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'].map((d) => tipOfDay(d)));
    expect(seen.size).toBe(TIPS.length);
  });
});

describe('projectedSurplusCents con fondo comun (1300)', () => {
  it('"Quedan" = disponible - suma de max(planeado, real)', () => {
    const cats = [
      { id: 'c1', groupId: 'g1', name: 'Renta', plannedCents: 1_000_000, frequency: 'mensual' as const, isActive: true, sortOrder: 1 },
      { id: 'c2', groupId: 'g1', name: 'Comida', plannedCents: 500_000, frequency: 'mensual' as const, isActive: true, sortOrder: 2 },
    ];
    const grp = [{ id: 'g1', name: 'Fijos', kind: 'fijo' as const, sortOrder: 1 }];
    // Disponible 35,000; Renta al plan (10,000); Comida se paso (planeado 5,000, real 6,000) => comprometido 16,000.
    const b = computeBudget({
      incomesCents: [4_000_000, 3_000_000],
      availableCents: 3_500_000,
      groups: grp,
      categories: cats,
      spentByCategory: { c2: 600_000 },
    });
    expect(projectedSurplusCents(b)).toBe(3_500_000 - 1_600_000);
  });
});
