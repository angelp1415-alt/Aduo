import { describe, expect, it } from 'vitest';
import {
  cleanQuery,
  daysBetween,
  formatDop,
  freshnessLabel,
  isStale,
  rankStores,
  savings,
  storeNote,
  sparkline,
  trendOf,
  trendText,
  type StoreObservation,
} from './prices';

const obs = (storeId: number, storeName: string, observedOn: string, priceCents: number): StoreObservation => ({
  storeId,
  storeName,
  observedOn,
  priceCents,
});

describe('formatDop', () => {
  it('siempre pesos dominicanos', () => {
    expect(formatDop(120000)).toBe('RD$ 1,200');
    expect(formatDop(8750)).toBe('RD$ 87.50');
  });
});

describe('cleanQuery', () => {
  it('recorta, colapsa espacios y exige 2 letras', () => {
    expect(cleanQuery('  arroz   selecto ')).toBe('arroz selecto');
    expect(cleanQuery('a')).toBe('');
    expect(cleanQuery('  ')).toBe('');
    expect(cleanQuery(null)).toBe('');
    expect(cleanQuery(undefined)).toBe('');
    expect(cleanQuery('%_')).toBe('');
  });
  it('limita el largo', () => {
    expect(cleanQuery('x'.repeat(200))).toHaveLength(60);
  });
});

describe('daysBetween', () => {
  it('cuenta dias entre fechas ISO', () => {
    expect(daysBetween('2026-12-02', '2026-12-19')).toBe(17);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-12-19', '2026-12-02')).toBe(-17);
  });
  it('rechaza fechas invalidas', () => {
    expect(() => daysBetween('hoy', '2026-12-02')).toThrow();
  });
});

describe('rankStores', () => {
  it('ordena de mas barato a mas caro y calcula la diferencia', () => {
    const r = rankStores([obs(1, 'Nacional', '2026-12-02', 45000), obs(2, 'Jumbo', '2026-12-02', 40000), obs(3, 'Bravo', '2026-12-02', 42500)]);
    expect(r.map((x) => x.storeName)).toEqual(['Jumbo', 'Bravo', 'Nacional']);
    expect(r.map((x) => x.extraCents)).toEqual([0, 2500, 5000]);
    expect(r[0]?.isCheapest).toBe(true);
    expect(r[1]?.isCheapest).toBe(false);
  });
  it('usa el precio mas reciente de cada supermercado', () => {
    const r = rankStores([obs(1, 'Nacional', '2026-11-25', 30000), obs(1, 'Nacional', '2026-12-02', 45000)]);
    expect(r).toHaveLength(1);
    expect(r[0]?.priceCents).toBe(45000);
  });
  it('descarta datos de mas de 21 dias frente al mas nuevo', () => {
    const r = rankStores([obs(1, 'Nacional', '2026-12-02', 45000), obs(2, 'Viejo', '2026-09-01', 10000), obs(3, 'Justo', '2026-11-11', 44000)]);
    expect(r.map((x) => x.storeName)).toEqual(['Justo', 'Nacional']); // 11 nov = 21 dias antes: aun cuenta
  });
  it('los empates se desempatan por nombre y todos son los mas baratos', () => {
    const r = rankStores([obs(2, 'Zeta', '2026-12-02', 100), obs(1, 'Alfa', '2026-12-02', 100)]);
    expect(r.map((x) => x.storeName)).toEqual(['Alfa', 'Zeta']);
    expect(r.every((x) => x.isCheapest)).toBe(true);
  });
  it('sin datos devuelve una lista vacia', () => {
    expect(rankStores([])).toEqual([]);
  });
});

describe('storeNote', () => {
  it('avisa de los supermercados con membresia', () => {
    expect(storeNote('PriceSmart')).toBe('Requiere membresía');
    expect(storeNote(' pricesmart ')).toBe('Requiere membresía');
    expect(storeNote('Supermercados Nacional')).toBeNull();
  });
});

describe('savings', () => {
  it('ahorro frente al mas caro', () => {
    expect(savings(40000, 45000)).toEqual({ cents: 5000, pct: 11 });
  });
  it('sin diferencia o sin datos: cero', () => {
    expect(savings(100, 100)).toEqual({ cents: 0, pct: 0 });
    expect(savings(null, null)).toEqual({ cents: 0, pct: 0 });
    expect(savings(200, 100)).toEqual({ cents: 0, pct: 0 });
    expect(savings(0, 0)).toEqual({ cents: 0, pct: 0 });
  });
});

describe('freshnessLabel / isStale', () => {
  it('describe la antiguedad', () => {
    expect(freshnessLabel('2026-12-19', '2026-12-19')).toBe('de hoy');
    expect(freshnessLabel('2026-12-18', '2026-12-19')).toBe('de ayer');
    expect(freshnessLabel('2026-12-14', '2026-12-19')).toBe('de hace 5 días');
    expect(freshnessLabel('2026-12-02', '2026-12-19')).toBe('de hace 2 semanas');
    expect(freshnessLabel('2026-11-12', '2026-12-19')).toBe('de hace 5 semanas');
    expect(freshnessLabel('2026-08-01', '2026-12-19')).toBe('de hace más de 4 meses');
  });
  it('un dato futuro cuenta como de hoy', () => {
    expect(freshnessLabel('2026-12-25', '2026-12-19')).toBe('de hoy');
  });
  it('desactualizado pasado un mes', () => {
    expect(isStale('2026-12-02', '2026-12-19')).toBe(false);
    expect(isStale('2026-12-02', '2027-01-02')).toBe(true);
    expect(isStale('2026-12-02', '2027-01-01')).toBe(false);
  });
});

describe('trendOf / trendText / sparkline', () => {
  const pts = [
    { observedOn: '2026-10-07', priceCents: 10000 },
    { observedOn: '2026-12-02', priceCents: 10350 },
    { observedOn: '2026-11-04', priceCents: 10100 },
  ];
  it('compara el primer y el ultimo punto sin importar el orden', () => {
    const t = trendOf(pts)!;
    expect(t.direction).toBe('up');
    expect(t.pct).toBe(3.5);
    expect(t.fromDate).toBe('2026-10-07');
    expect(t.toDate).toBe('2026-12-02');
  });
  it('baja y estable', () => {
    expect(trendOf([{ observedOn: '2026-10-01', priceCents: 10000 }, { observedOn: '2026-11-01', priceCents: 9000 }])!.direction).toBe('down');
    expect(trendOf([{ observedOn: '2026-10-01', priceCents: 10000 }, { observedOn: '2026-11-01', priceCents: 10050 }])!.direction).toBe('flat');
  });
  it('con menos de 2 puntos no hay tendencia', () => {
    expect(trendOf([])).toBeNull();
    expect(trendOf(pts.slice(0, 1))).toBeNull();
  });
  it('texto de la tendencia', () => {
    expect(trendText(trendOf(pts)!, '7 oct')).toBe('Subió 3.5% desde 7 oct');
    expect(trendText({ ...trendOf(pts)!, direction: 'flat' }, '7 oct')).toBe('Se mantiene estable desde 7 oct');
    expect(trendText(trendOf([{ observedOn: '2026-10-01', priceCents: 10000 }, { observedOn: '2026-11-01', priceCents: 9000 }])!, '1 oct')).toBe('Bajó 10% desde 1 oct');
  });
  it('sparkline normalizada 0..1', () => {
    const s = sparkline(pts);
    expect(s).toHaveLength(3);
    expect(s[0]).toEqual({ x: 0, y: 0 });
    expect(s[2]).toEqual({ x: 1, y: 1 });
    expect(sparkline([{ observedOn: '2026-10-01', priceCents: 5 }, { observedOn: '2026-10-02', priceCents: 5 }]).map((p) => p.y)).toEqual([0.5, 0.5]);
    expect(sparkline(pts.slice(0, 1))).toEqual([]);
  });
});
