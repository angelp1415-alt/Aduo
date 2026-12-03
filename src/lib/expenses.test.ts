import { describe, expect, it } from 'vitest';
import {
  expenseToastMessage,
  filterExpenses,
  groupByDay,
  isAllowedPayer,
  orderByRecency,
  sumByKey,
  sumCents,
  type ExpenseItem,
} from './expenses';
import { expenseSchema, updateExpenseSchema } from './validation';
import { makeMoneyFormat } from './money';

const DOP = makeMoneyFormat('DOP', 'es-DO');

const e = (id: string, categoryId: string, paidBy: string, pesos: number, spentOn: string): ExpenseItem => ({
  id,
  categoryId,
  paidBy,
  amountCents: pesos * 100,
  spentOn,
  note: null,
});
const items = [
  e('1', 'food', 'ella', 500, '2026-11-26'),
  e('2', 'bus', 'el', 200, '2026-11-26'),
  e('3', 'food', 'el', 1000, '2026-11-20'),
  e('4', 'luz', 'ella', 2800, '2026-11-05'),
];

describe('filtros y totales', () => {
  it('sin filtros devuelve todo', () => {
    expect(filterExpenses(items, {})).toHaveLength(4);
    expect(filterExpenses(items, { paidBy: null, categoryId: '' })).toHaveLength(4);
  });
  it('por persona', () => {
    expect(filterExpenses(items, { paidBy: 'ella' }).map((x) => x.id)).toEqual(['1', '4']);
  });
  it('por categoria', () => {
    expect(filterExpenses(items, { categoryId: 'food' }).map((x) => x.id)).toEqual(['1', '3']);
  });
  it('combinados (AND)', () => {
    expect(filterExpenses(items, { paidBy: 'el', categoryId: 'food' }).map((x) => x.id)).toEqual(['3']);
    expect(filterExpenses(items, { paidBy: 'ella', categoryId: 'bus' })).toEqual([]);
  });
  it('totales en centavos', () => {
    expect(sumCents(items)).toBe(450_000);
    expect(sumCents([])).toBe(0);
    expect(sumByKey(items, 'paidBy')).toEqual({ ella: 330_000, el: 120_000 });
    expect(sumByKey(items, 'categoryId').food).toBe(150_000);
  });
  it('groupByDay: dia mas reciente primero, con total del dia', () => {
    const g = groupByDay(items);
    expect(g.map((d) => d.date)).toEqual(['2026-11-26', '2026-11-20', '2026-11-05']);
    expect(g[0]?.totalCents).toBe(70_000);
  });
});

describe('orderByRecency', () => {
  const cats = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  it('recientes primero (sin repetir), resto en su orden', () => {
    expect(orderByRecency(cats, ['c', 'a', 'c', 'c', 'a']).map((x) => x.id)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('ignora ids desconocidos y sin historial deja el orden original', () => {
    expect(orderByRecency(cats, ['zzz']).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(orderByRecency(cats, []).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('expenseToastMessage', () => {
  it('en orden', () => {
    expect(expenseToastMessage('Alimentación', 500_000, 1_000_000, DOP)).toEqual({
      status: 'ok',
      text: 'Gasto guardado · Alimentación 50%',
    });
  });
  it('umbrales 80%, 100% exacto y >100%', () => {
    expect(expenseToastMessage('Alimentación', 840_000, 1_000_000, DOP).status).toBe('warn');
    const paid = expenseToastMessage('Luz', 280_000, 280_000, DOP);
    expect(paid.status).toBe('paid');
    expect(paid.text).toContain('Pagado');
    expect(expenseToastMessage('Ahorro/metas', 520_000, 520_000, DOP).text).toContain('Aportado');
    const over = expenseToastMessage('Transporte', 620_000, 600_000, DOP);
    expect(over.status).toBe('over');
    expect(over.text).toContain('RD$ 200');
  });
  it('el exceso sale en la moneda de la pareja (1500)', () => {
    const over = expenseToastMessage('Transporte', 620_000, 600_000, makeMoneyFormat('EUR', 'es-ES'));
    expect(over.text).toBe('Gasto guardado · Transporte 103%. Superaste el plan por 200 €');
    expect(over.text).not.toContain('RD$');
  });
});

const UUID_A = '5f0c1c2e-6f1c-4d57-8a3a-3d6a4f0e9b11';
const UUID_B = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const today = '2026-11-26';
const base = { amount: '1,250.50', categoryId: UUID_A, paidBy: UUID_B, spentOn: today, note: '  super  ' };

describe('expenseSchema', () => {
  it('acepta un gasto valido y normaliza monto/nota', () => {
    const r = expenseSchema(today, DOP).safeParse(base);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.amount).toBe(125_050);
      expect(r.data.note).toBe('super');
    }
  });
  it('nota vacia o ausente -> null', () => {
    const a = expenseSchema(today, DOP).parse({ ...base, note: '   ' });
    const b = expenseSchema(today, DOP).parse({ ...base, note: undefined });
    expect(a.note).toBeNull();
    expect(b.note).toBeNull();
  });
  it('rechaza monto 0, negativo, vacio, con 3 decimales o texto', () => {
    for (const amount of ['0', '0.00', '-5', '', '1.234', 'abc', '10000000000']) {
      expect(expenseSchema(today, DOP).safeParse({ ...base, amount }).success, amount).toBe(false);
    }
  });
  it('rechaza ids que no son uuid', () => {
    expect(expenseSchema(today, DOP).safeParse({ ...base, categoryId: 'x' }).success).toBe(false);
    expect(expenseSchema(today, DOP).safeParse({ ...base, paidBy: '' }).success).toBe(false);
  });
  it('fecha: valida, no futura (hora de RD) y no antigua', () => {
    expect(expenseSchema(today, DOP).safeParse({ ...base, spentOn: '2026-11-27' }).success).toBe(false);
    expect(expenseSchema(today, DOP).safeParse({ ...base, spentOn: '2026-02-30' }).success).toBe(false);
    expect(expenseSchema(today, DOP).safeParse({ ...base, spentOn: '1999-12-31' }).success).toBe(false);
    expect(expenseSchema(today, DOP).safeParse({ ...base, spentOn: '2026-11-01' }).success).toBe(true);
  });
  it('nota de mas de 500 caracteres', () => {
    expect(expenseSchema(today, DOP).safeParse({ ...base, note: 'x'.repeat(501) }).success).toBe(false);
  });
  it('update exige id uuid', () => {
    expect(updateExpenseSchema(today, DOP).safeParse({ ...base, id: UUID_A }).success).toBe(true);
    expect(updateExpenseSchema(today, DOP).safeParse({ ...base, id: 'nope' }).success).toBe(false);
  });
});

describe('expenseToastMessage sin plan', () => {
  it('categoria con plan 0: aviso "sin plan", sin porcentaje ni NaN', () => {
    const r = expenseToastMessage('Luz', 150_000, 0, DOP);
    expect(r.status).toBe('noplan');
    expect(r.text).toBe('Gasto guardado · Luz (sin plan todavía)');
    expect(r.text).not.toMatch(/NaN|Infinity|%/);
  });
});

describe('isAllowedPayer (1100): pagador de un gasto', () => {
  const active = ['a', 'b'];
  it('al crear solo se permiten miembros activos', () => {
    expect(isAllowedPayer('a', active)).toBe(true);
    expect(isAllowedPayer('gone', active)).toBe(false);
    expect(isAllowedPayer('stranger', active)).toBe(false);
  });
  it('al editar se conserva un pagador que ya salio, pero no se elige uno nuevo que haya salido', () => {
    expect(isAllowedPayer('gone', active, 'gone')).toBe(true);
    expect(isAllowedPayer('gone2', active, 'gone')).toBe(false);
    expect(isAllowedPayer('b', active, 'gone')).toBe(true);
  });
  it('un gasto sin pagador previo no abre la puerta a ajenos', () => {
    expect(isAllowedPayer('stranger', active, null)).toBe(false);
    expect(isAllowedPayer('stranger', active, undefined)).toBe(false);
  });
});
