import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FINANCE_SETTINGS,
  computeFund,
  computeSplit,
  contributionCents,
  financeChanges,
  formatPct,
  fundDescription,
  isNeutralSettings,
  monthMembersFromView,
  paidFromView,
  parsePctInput,
  pctToHundredths,
  settingsForMonth,
  shareHundredths,
  splitOwed,
  type SplitOutcome,
} from './finance';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/** RD$ -> centavos en los tests (los literales son enteros o con 2 decimales exactos). */
const rd = (n: number) => Math.round(n * 100);

const row = (effective_from: string, contribution_pct: number | string, split_mode: string) => ({
  effective_from,
  contribution_pct,
  split_mode,
});

describe('settingsForMonth: valor efectivo = fila con mayor effective_from <= mes', () => {
  it('sin filas => 100 % y off (por defecto)', () => {
    const s = settingsForMonth([], '2026-12-01');
    expect(s).toEqual(DEFAULT_FINANCE_SETTINGS);
    expect(s.isDefault).toBe(true);
    expect(isNeutralSettings(s)).toBe(true);
  });

  it('un mes anterior a la primera fila vale 100 / off', () => {
    const s = settingsForMonth([row('2026-12-01', 50, '50_50')], '2026-11-01');
    expect(s.isDefault).toBe(true);
    expect(s.pctHundredths).toBe(10000);
    expect(s.mode).toBe('off');
  });

  it('el mes exacto de la fila ya usa esa fila', () => {
    const s = settingsForMonth([row('2026-12-01', 50, '50_50')], '2026-12-01');
    expect(s).toEqual({ pctHundredths: 5000, mode: '50_50', effectiveFrom: '2026-12-01', isDefault: false });
    expect(isNeutralSettings(s)).toBe(false);
  });

  it('un mes posterior hereda la ultima fila anterior', () => {
    const rows = [row('2026-10-01', 60, 'proporcional'), row('2026-12-01', 50, '50_50')];
    expect(settingsForMonth(rows, '2026-10-01')).toMatchObject({ pctHundredths: 6000, mode: 'proporcional' });
    expect(settingsForMonth(rows, '2026-11-01')).toMatchObject({ pctHundredths: 6000, mode: 'proporcional' });
    expect(settingsForMonth(rows, '2026-12-01')).toMatchObject({ pctHundredths: 5000, mode: '50_50' });
    expect(settingsForMonth(rows, '2027-06-01')).toMatchObject({ pctHundredths: 5000, mode: '50_50' });
  });

  it('el orden de las filas no importa y una fila futura no cuenta', () => {
    const rows = [row('2027-01-01', 10, 'off'), row('2026-12-01', 50, '50_50'), row('2026-10-01', 60, 'proporcional')];
    expect(settingsForMonth(rows, '2026-12-01')).toMatchObject({ pctHundredths: 5000, effectiveFrom: '2026-12-01' });
    expect(settingsForMonth(rows, '2026-09-01').isDefault).toBe(true);
  });

  it('acepta el pct como texto numerico y con decimales (33.33)', () => {
    expect(settingsForMonth([row('2026-12-01', '33.33', 'proporcional')], '2026-12-01').pctHundredths).toBe(3333);
    expect(settingsForMonth([row('2026-12-01', '100.00', 'off')], '2026-12-01').pctHundredths).toBe(10000);
  });

  it('pct 0 es un valor valido (no se confunde con "sin configurar")', () => {
    const s = settingsForMonth([row('2026-12-01', 0, 'off')], '2026-12-01');
    expect(s.pctHundredths).toBe(0);
    expect(s.isDefault).toBe(false);
  });

  it('ignora una fila con modo desconocido', () => {
    const rows = [row('2026-10-01', 70, '50_50'), row('2026-12-01', 50, 'raro')];
    expect(settingsForMonth(rows, '2026-12-01')).toMatchObject({ pctHundredths: 7000, effectiveFrom: '2026-10-01' });
  });
});

describe('pct: conversion, formato y lectura del input', () => {
  it('pctToHundredths acota y tolera basura', () => {
    expect(pctToHundredths(50)).toBe(5000);
    expect(pctToHundredths('33.33')).toBe(3333);
    expect(pctToHundredths(33.33)).toBe(3333);
    expect(pctToHundredths(null)).toBe(10000);
    expect(pctToHundredths('abc')).toBe(10000);
    expect(pctToHundredths(150)).toBe(10000);
    expect(pctToHundredths(-5)).toBe(0);
  });

  it('formatPct sin ceros sobrantes', () => {
    expect(formatPct(5000)).toBe('50');
    expect(formatPct(3333)).toBe('33.33');
    expect(formatPct(1250)).toBe('12.5');
    expect(formatPct(5)).toBe('0.05');
    expect(formatPct(0)).toBe('0');
    expect(formatPct(10000)).toBe('100');
    expect(fundDescription(5000)).toBe('50 % de sus ingresos');
  });

  it('parsePctInput acepta 0..100 con hasta 2 decimales (punto o coma)', () => {
    expect(parsePctInput('50')).toEqual({ ok: true, hundredths: 5000 });
    expect(parsePctInput(' 33.33 ')).toEqual({ ok: true, hundredths: 3333 });
    expect(parsePctInput('33,33')).toEqual({ ok: true, hundredths: 3333 });
    expect(parsePctInput('12.5')).toEqual({ ok: true, hundredths: 1250 });
    expect(parsePctInput('0')).toEqual({ ok: true, hundredths: 0 });
    expect(parsePctInput('100')).toEqual({ ok: true, hundredths: 10000 });
    expect(parsePctInput('100.00')).toEqual({ ok: true, hundredths: 10000 });
    expect(parsePctInput('50 %')).toEqual({ ok: true, hundredths: 5000 });
  });

  it('parsePctInput rechaza vacio, fuera de rango, negativos, 3 decimales y texto', () => {
    for (const bad of ['', '   ', '100.01', '101', '1000', '-1', '12.345', 'abc', '1e2', '5..5', '.5', '50 50']) {
      expect(parsePctInput(bad).ok, bad).toBe(false);
    }
  });
});

describe('contributionCents: aritmetica entera (BigInt)', () => {
  it('100 % deja el ingreso igual y 0 % lo anula', () => {
    expect(contributionCents(rd(40000), 10000)).toBe(rd(40000));
    expect(contributionCents(rd(40000), 0)).toBe(0);
    expect(contributionCents(0, 5000)).toBe(0);
  });

  it('50 % de 40,000 y de 30,000', () => {
    expect(contributionCents(rd(40000), 5000)).toBe(rd(20000));
    expect(contributionCents(rd(30000), 5000)).toBe(rd(15000));
  });

  it('pct con decimales: 33.33 % de 10,000.00', () => {
    expect(contributionCents(rd(10000), 3333)).toBe(333300);
  });

  it('redondeo half-up al centavo', () => {
    expect(contributionCents(1, 5000)).toBe(1); // 0.5 -> 1
    expect(contributionCents(3, 5000)).toBe(2); // 1.5 -> 2
    expect(contributionCents(2, 5000)).toBe(1); // 1.0
    expect(contributionCents(1, 4999)).toBe(0); // 0.4999 -> 0
    expect(contributionCents(333, 3333)).toBe(111); // 110.9889 -> 111
  });

  it('ingreso en el maximo de la BD (1e12 centavos) con pct 99.99: el producto supera 2^53 y sigue exacto', () => {
    const income = 999_999_999_999;
    const pct = 9999;
    const product = BigInt(income) * BigInt(pct);
    expect(product > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true); // sin BigInt esto no cabria en un number
    const expected = Number((2n * product + 10000n) / 20000n);
    expect(contributionCents(income, pct)).toBe(expected);
    expect(contributionCents(income, 10000)).toBe(income);
  });

  it('rechaza entradas que no son centavos enteros o pct fuera de rango', () => {
    expect(() => contributionCents(10.5, 5000)).toThrow(RangeError);
    expect(() => contributionCents(-1, 5000)).toThrow(RangeError);
    expect(() => contributionCents(Number.NaN, 5000)).toThrow(RangeError);
    expect(() => contributionCents(100, 10001)).toThrow(RangeError);
    expect(() => contributionCents(100, -1)).toThrow(RangeError);
    expect(() => contributionCents(100, 33.3)).toThrow(RangeError);
  });
});

describe('computeFund: disponible para gastos', () => {
  const inc = (userId: string, name: string, cents: number) => ({ userId, displayName: name, incomeCents: cents });

  it('40,000 + 30,000 al 50 % => disponible 35,000 (aportes 20,000 + 15,000)', () => {
    const fund = computeFund([inc(A, 'Ana', rd(40000)), inc(B, 'Beto', rd(30000))], 5000);
    expect(fund.poolCents).toBe(rd(35000));
    expect(fund.incomeCents).toBe(rd(70000));
    expect(fund.members.map((m) => m.contributionCents)).toEqual([rd(20000), rd(15000)]);
    expect(fund.members.map((m) => m.keptCents)).toEqual([rd(20000), rd(15000)]); // "Para ti"
  });

  it('100 % => disponible = ingreso total (comportamiento de siempre)', () => {
    const fund = computeFund([inc(A, 'Ana', rd(40000)), inc(B, 'Beto', rd(33000))], 10000);
    expect(fund.poolCents).toBe(fund.incomeCents);
    expect(fund.members.every((m) => m.keptCents === 0)).toBe(true);
  });

  it('pct 0 => disponible 0 sin NaN ni Infinity', () => {
    const fund = computeFund([inc(A, 'Ana', rd(40000)), inc(B, 'Beto', rd(30000))], 0);
    expect(fund.poolCents).toBe(0);
    expect(fund.members.every((m) => m.keptCents === m.incomeCents)).toBe(true);
  });

  it('sin miembros o con ingresos en cero => 0', () => {
    expect(computeFund([], 5000)).toEqual({ members: [], poolCents: 0, incomeCents: 0 });
    expect(computeFund([inc(A, 'Ana', 0), inc(B, 'Beto', 0)], 5000).poolCents).toBe(0);
  });

  it('un solo miembro', () => {
    const fund = computeFund([inc(A, 'Ana', rd(40000))], 2500);
    expect(fund.poolCents).toBe(rd(10000));
  });

  it('el aporte se redondea por persona y el disponible es la suma de los aportes ya redondeados', () => {
    // 1 centavo al 50 % cada uno: 0.5 -> 1 por persona => 2, no round(1.0) = 1.
    const fund = computeFund([inc(A, 'Ana', 1), inc(B, 'Beto', 1)], 5000);
    expect(fund.poolCents).toBe(2);
  });
});

describe('shareHundredths y splitOwed', () => {
  it('50_50 => 50 / 50', () => {
    expect(shareHundredths('50_50', 123, 456)).toEqual([5000, 5000]);
  });

  it('proporcional: 20,000 y 15,000 => 57.14 / 42.86 (suman 100)', () => {
    const [a, b] = shareHundredths('proporcional', rd(20000), rd(15000));
    expect([a, b]).toEqual([5714, 4286]);
    expect(a + b).toBe(10000);
  });

  it('proporcional con aportes 0 => 50 / 50 (sin dividir por cero)', () => {
    expect(shareHundredths('proporcional', 0, 0)).toEqual([5000, 5000]);
    expect(splitOwed('proporcional', 1001, 0, 0)).toEqual([501, 500]);
  });

  it('proporcional con uno solo en 0 => todo al otro', () => {
    expect(shareHundredths('proporcional', 0, rd(100))).toEqual([0, 10000]);
    expect(splitOwed('proporcional', rd(100), 0, rd(100))).toEqual([0, rd(100)]);
  });

  it('S = 10,000 con aportes 20,000 y 15,000 => 5,714.29 / 4,285.71', () => {
    expect(splitOwed('proporcional', rd(10000), rd(20000), rd(15000))).toEqual([571429, 428571]);
  });

  it('50_50 con S impar: el centavo sobrante va a A (half-up) y la suma cuadra', () => {
    expect(splitOwed('50_50', 1, 0, 0)).toEqual([1, 0]);
    expect(splitOwed('50_50', 101, 5, 5)).toEqual([51, 50]);
    expect(splitOwed('50_50', 0, 5, 5)).toEqual([0, 0]);
  });

  it('INVARIANTE: debeA + debeB = S siempre (barrido determinista, incluye valores enormes)', () => {
    let seed = 12345;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    const big = [999_999_999_999, 999_999_999_998, 1, 0, 7, 3];
    for (let i = 0; i < 2000; i++) {
      const s = i % 5 === 0 ? (big[i % big.length] as number) : next() % 5_000_000_000;
      const ca = i % 7 === 0 ? 0 : next() % 1_000_000_000_000;
      const cb = i % 11 === 0 ? 0 : next() % 1_000_000_000_000;
      for (const mode of ['50_50', 'proporcional'] as const) {
        const [da, db] = splitOwed(mode, s, ca, cb);
        expect(da + db).toBe(s);
        expect(da).toBeGreaterThanOrEqual(0);
        expect(db).toBeGreaterThanOrEqual(0);
        const [sa, sb] = shareHundredths(mode, ca, cb);
        expect(sa + sb).toBe(10000);
      }
    }
  });

  it('rechaza S o aportes que no son centavos enteros', () => {
    expect(() => splitOwed('50_50', 1.5, 0, 0)).toThrow(RangeError);
    expect(() => splitOwed('proporcional', 100, -1, 5)).toThrow(RangeError);
  });
});

describe('computeSplit', () => {
  const m = (userId: string, name: string, income: number) => ({ userId, displayName: name, incomeCents: rd(income) });
  const ready = (o: SplitOutcome) => {
    if (o.status !== 'ready') throw new Error(`se esperaba ready, llego ${o.status}`);
    return o;
  };

  it('EJEMPLO 1 (50/50): A 40,000, B 33,000, pct 100, S = 19,800 (A pago 17,000 y B 2,800) => cada uno debe 9,900 y B le debe 7,100 a A', () => {
    const r = ready(
      computeSplit({
        mode: '50_50',
        pctHundredths: 10000,
        members: [m(A, 'Ana', 40000), m(B, 'Beto', 33000)],
        paid: [
          { paidBy: A, totalCents: rd(17000) },
          { paidBy: B, totalCents: rd(2800) },
        ],
      }),
    );
    expect(r.sharedTotalCents).toBe(rd(19800));
    expect(r.members.map((x) => x.owesCents)).toEqual([990000, 990000]);
    expect(r.members.map((x) => x.balanceCents)).toEqual([710000, -710000]);
    expect(r.transfer).toEqual({ fromUserId: B, toUserId: A, amountCents: 710000 });
    expect(r.members.map((x) => x.shareHundredths)).toEqual([5000, 5000]);
  });

  it('EJEMPLO 2 (proporcional): A debe 10,849.32, B 8,950.68 y B le debe a A 6,150.68', () => {
    const r = ready(
      computeSplit({
        mode: 'proporcional',
        pctHundredths: 10000,
        members: [m(A, 'Ana', 40000), m(B, 'Beto', 33000)],
        paid: [
          { paidBy: A, totalCents: rd(17000) },
          { paidBy: B, totalCents: rd(2800) },
        ],
      }),
    );
    expect(r.members.map((x) => x.owesCents)).toEqual([1084932, 895068]);
    expect(r.members[0].owesCents + r.members[1].owesCents).toBe(r.sharedTotalCents);
    expect(r.transfer).toEqual({ fromUserId: B, toUserId: A, amountCents: 615068 });
    expect(r.members.map((x) => x.shareHundredths)).toEqual([5479, 4521]);
  });

  it('EJEMPLO 3: 40,000 + 30,000 al 50 % => disponible 35,000 y reparto proporcional 57.14 % / 42.86 % con S = 10,000 => 5,714.29 / 4,285.71', () => {
    const members = [m(A, 'Ana', 40000), m(B, 'Beto', 30000)];
    expect(computeFund(members, 5000).poolCents).toBe(rd(35000));
    const r = ready(
      computeSplit({
        mode: 'proporcional',
        pctHundredths: 5000,
        members,
        paid: [{ paidBy: A, totalCents: rd(10000) }],
      }),
    );
    expect(r.members.map((x) => x.shareHundredths)).toEqual([5714, 4286]);
    expect(r.members.map((x) => x.owesCents)).toEqual([571429, 428571]);
    expect(r.members.map((x) => x.contributionCents)).toEqual([rd(20000), rd(15000)]);
    // A pago todo: B le debe lo suyo.
    expect(r.transfer).toEqual({ fromUserId: B, toUserId: A, amountCents: 428571 });
  });

  it('el orden de entrada no cambia el resultado: A = menor user_id', () => {
    const input = {
      mode: 'proporcional' as const,
      pctHundredths: 10000,
      paid: [{ paidBy: B, totalCents: rd(500) }],
    };
    const r1 = ready(computeSplit({ ...input, members: [m(A, 'Ana', 40000), m(B, 'Beto', 33000)] }));
    const r2 = ready(computeSplit({ ...input, members: [m(B, 'Beto', 33000), m(A, 'Ana', 40000)] }));
    expect(r2).toEqual(r1);
    expect(r1.members[0].userId).toBe(A);
  });

  it('modo off => sin balance', () => {
    expect(
      computeSplit({
        mode: 'off',
        pctHundredths: 5000,
        members: [m(A, 'Ana', 1), m(B, 'Beto', 1)],
        paid: [{ paidBy: A, totalCents: 100 }],
      }),
    ).toEqual({ status: 'off' });
  });

  it('un solo miembro (o ninguno, o tres) => sin balance', () => {
    const base = { mode: '50_50' as const, pctHundredths: 10000, paid: [{ paidBy: A, totalCents: 100 }] };
    expect(computeSplit({ ...base, members: [m(A, 'Ana', 40000)] })).toEqual({ status: 'needs_two', memberCount: 1 });
    expect(computeSplit({ ...base, members: [] })).toEqual({ status: 'needs_two', memberCount: 0 });
    expect(computeSplit({ ...base, members: [m(A, 'a', 1), m(B, 'b', 1), m(C, 'c', 1)] })).toEqual({
      status: 'needs_two',
      memberCount: 3,
    });
  });

  it('pct 0 en proporcional => aportes 0 => 50/50', () => {
    const r = ready(
      computeSplit({
        mode: 'proporcional',
        pctHundredths: 0,
        members: [m(A, 'Ana', 40000), m(B, 'Beto', 10000)],
        paid: [{ paidBy: A, totalCents: rd(1000) }],
      }),
    );
    expect(r.members.map((x) => x.contributionCents)).toEqual([0, 0]);
    expect(r.members.map((x) => x.shareHundredths)).toEqual([5000, 5000]);
    expect(r.members.map((x) => x.owesCents)).toEqual([rd(500), rd(500)]);
    expect(r.transfer).toEqual({ fromUserId: B, toUserId: A, amountCents: rd(500) });
  });

  it('ingresos en 0 => 50/50 sin NaN ni Infinity', () => {
    const r = ready(
      computeSplit({
        mode: 'proporcional',
        pctHundredths: 10000,
        members: [m(A, 'Ana', 0), m(B, 'Beto', 0)],
        paid: [{ paidBy: B, totalCents: 301 }],
      }),
    );
    expect(r.members.map((x) => x.owesCents)).toEqual([151, 150]);
    for (const x of r.members) for (const v of Object.values(x)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  });

  it('pct con decimales (33.33): aportes y reparto cuadran', () => {
    const r = ready(
      computeSplit({
        mode: 'proporcional',
        pctHundredths: 3333,
        members: [m(A, 'Ana', 10000), m(B, 'Beto', 5000)],
        paid: [
          { paidBy: A, totalCents: 1000 },
          { paidBy: B, totalCents: 1001 },
        ],
      }),
    );
    expect(r.members.map((x) => x.contributionCents)).toEqual([333300, 166650]);
    expect(r.members[0].owesCents + r.members[1].owesCents).toBe(2001);
    expect(r.members[0].balanceCents + r.members[1].balanceCents).toBe(0);
  });

  it('sin gastos compartidos => S = 0, estan a mano', () => {
    const r = ready(
      computeSplit({ mode: '50_50', pctHundredths: 10000, members: [m(A, 'Ana', 1), m(B, 'Beto', 1)], paid: [] }),
    );
    expect(r.sharedTotalCents).toBe(0);
    expect(r.transfer).toBeNull();
    expect(r.members.map((x) => x.balanceCents)).toEqual([0, 0]);
  });

  it('a mano cuando cada uno pago justo su parte', () => {
    const r = ready(
      computeSplit({
        mode: '50_50',
        pctHundredths: 10000,
        members: [m(A, 'Ana', 1000), m(B, 'Beto', 1000)],
        paid: [
          { paidBy: A, totalCents: rd(300) },
          { paidBy: B, totalCents: rd(300) },
        ],
      }),
    );
    expect(r.transfer).toBeNull();
  });

  it('lo pagado por alguien que ya no esta se informa aparte y NO entra al balance', () => {
    const r = ready(
      computeSplit({
        mode: '50_50',
        pctHundredths: 10000,
        members: [m(A, 'Ana', 1000), m(B, 'Beto', 1000)],
        paid: [
          { paidBy: A, totalCents: rd(100) },
          { paidBy: C, totalCents: rd(900) },
        ],
      }),
    );
    expect(r.sharedTotalCents).toBe(rd(100));
    expect(r.outsiderPaidCents).toBe(rd(900));
    expect(r.members.map((x) => x.owesCents)).toEqual([rd(50), rd(50)]);
    expect(r.members[0].balanceCents + r.members[1].balanceCents).toBe(0);
    expect(r.transfer).toEqual({ fromUserId: B, toUserId: A, amountCents: rd(50) });
  });

  it('suma varias filas del mismo pagador', () => {
    const r = ready(
      computeSplit({
        mode: '50_50',
        pctHundredths: 10000,
        members: [m(A, 'Ana', 1), m(B, 'Beto', 1)],
        paid: [
          { paidBy: A, totalCents: 100 },
          { paidBy: A, totalCents: 300 },
        ],
      }),
    );
    expect(r.members[0].paidCents).toBe(400);
  });

  it('el que debe puede ser A: transfer de A hacia B', () => {
    const r = ready(
      computeSplit({
        mode: '50_50',
        pctHundredths: 10000,
        members: [m(A, 'Ana', 1), m(B, 'Beto', 1)],
        paid: [{ paidBy: B, totalCents: 1000 }],
      }),
    );
    expect(r.transfer).toEqual({ fromUserId: A, toUserId: B, amountCents: 500 });
  });

  it('INVARIANTE: sin cambios de centavos con montos enormes (balances suman 0, debe suma S)', () => {
    const r = ready(
      computeSplit({
        mode: 'proporcional',
        pctHundredths: 9999,
        members: [
          { userId: A, displayName: 'Ana', incomeCents: 999_999_999_999 },
          { userId: B, displayName: 'Beto', incomeCents: 987_654_321_987 },
        ],
        paid: [
          { paidBy: A, totalCents: 999_999_999_999 },
          { paidBy: B, totalCents: 123_456_789_012 },
        ],
      }),
    );
    expect(r.members[0].owesCents + r.members[1].owesCents).toBe(r.sharedTotalCents);
    expect(r.members[0].balanceCents + r.members[1].balanceCents).toBe(0);
    expect(Number.isSafeInteger(r.members[0].owesCents)).toBe(true);
  });

  it('rechaza lo pagado negativo o no entero', () => {
    expect(() =>
      computeSplit({
        mode: '50_50',
        pctHundredths: 10000,
        members: [m(A, 'a', 1), m(B, 'b', 1)],
        paid: [{ paidBy: A, totalCents: -1 }],
      }),
    ).toThrow(RangeError);
  });
});

describe('monthMembersFromView / paidFromView', () => {
  const r = (month: string, id: string, name: string, eff: number | string) => ({
    month,
    member_id: id,
    display_name: name,
    effective_income: eff,
  });

  it('toma las filas del mes y solo perfiles completos', () => {
    const rows = [r('2026-12-01', A, 'Ana', 40000), r('2026-12-01', B, 'Pareja', 0), r('2026-11-01', C, 'Cami', 9)];
    expect(monthMembersFromView(rows, '2026-12-01', new Set([A]))).toEqual([
      { userId: A, displayName: 'Ana', incomeCents: 4_000_000 },
    ]);
  });

  it('un ex-miembro presente ese mes (salio despues) cuenta en ese mes', () => {
    const rows = [r('2026-10-01', A, 'Ana', '40000.00'), r('2026-10-01', C, 'Cami', '10000.5')];
    const got = monthMembersFromView(rows, '2026-10-01', new Set([A, C]));
    expect(got?.map((m) => m.userId)).toEqual([A, C]);
    expect(got?.[1]?.incomeCents).toBe(1_000_050);
  });

  it('sin filas de ese mes => null (el llamador usa los miembros activos)', () => {
    expect(monthMembersFromView([r('2026-12-01', A, 'Ana', 1)], '2027-01-01', new Set([A]))).toBeNull();
    expect(monthMembersFromView([], '2026-12-01', new Set([A]))).toBeNull();
  });

  it('paidFromView convierte numeric a centavos', () => {
    expect(paidFromView([{ paid_by: A, shared_total: '17000.00' }, { paid_by: B, shared_total: 2800 }])).toEqual([
      { paidBy: A, totalCents: 1_700_000 },
      { paidBy: B, totalCents: 280_000 },
    ]);
  });
});

describe('financeChanges (auditoria-06): no revertir en silencio lo que cambio tu pareja', () => {
  const current = { pctHundredths: 5000, mode: 'proporcional' as const };

  it('sin valores previos compara solo con lo vigente (cliente viejo)', () => {
    expect(financeChanges({ pctHundredths: 5000, mode: 'proporcional' }, current)).toEqual({});
    expect(financeChanges({ pctHundredths: 4000, mode: 'proporcional' }, current)).toEqual({ pctHundredths: 4000 });
    expect(financeChanges({ pctHundredths: 4000, mode: 'off' }, current)).toEqual({ pctHundredths: 4000, mode: 'off' });
  });

  it('pantalla vieja: solo cambio el %, el modo viejo NO pisa el que puso tu pareja', () => {
    // Formulario abierto con 100 / off; mientras tanto la pareja puso 50 / proporcional. La persona solo escribe 40.
    expect(
      financeChanges({ pctHundredths: 4000, mode: 'off', prevPctHundredths: 10000, prevMode: 'off' }, current),
    ).toEqual({ pctHundredths: 4000 });
  });

  it('pantalla vieja sin tocar nada: no envia nada', () => {
    expect(
      financeChanges({ pctHundredths: 10000, mode: 'off', prevPctHundredths: 10000, prevMode: 'off' }, current),
    ).toEqual({});
  });

  it('cambio explicito de un campo que coincide con lo vigente: nada que enviar', () => {
    expect(
      financeChanges({ pctHundredths: 5000, mode: 'off', prevPctHundredths: 10000, prevMode: 'off' }, current),
    ).toEqual({});
  });

  it('cambio explicito de ambos campos', () => {
    expect(
      financeChanges({ pctHundredths: 3000, mode: '50_50', prevPctHundredths: 10000, prevMode: 'off' }, current),
    ).toEqual({ pctHundredths: 3000, mode: '50_50' });
  });
});
