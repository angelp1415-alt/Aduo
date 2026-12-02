import { describe, expect, it } from 'vitest';
import { formatInput, formatMoney, moneyAriaLabel, parseMoney, toCents } from './money';

describe('parseMoney', () => {
  it('acepta miles con coma y decimales con punto', () => {
    expect(parseMoney('33,000')).toEqual({ ok: true, cents: 3_300_000 });
    expect(parseMoney('RD$ 2,800.5')).toEqual({ ok: true, cents: 280_050 });
    expect(parseMoney(' 416.67 ')).toEqual({ ok: true, cents: 41_667 });
    expect(parseMoney('0')).toEqual({ ok: true, cents: 0 });
  });

  it('rechaza vacio, negativos, texto y mas de 2 decimales', () => {
    expect(parseMoney('').ok).toBe(false);
    expect(parseMoney('-5').ok).toBe(false);
    expect(parseMoney('abc').ok).toBe(false);
    expect(parseMoney('1.234').ok).toBe(false);
  });

  it('rechaza montos fuera de numeric(12,2)', () => {
    expect(parseMoney('9999999999.99')).toEqual({ ok: true, cents: 999_999_999_999 });
    expect(parseMoney('10000000000').ok).toBe(false);
  });
});

describe('formato', () => {
  it('formatMoney con prefijo RD$ y miles con coma', () => {
    expect(formatMoney(7_300_000)).toBe('RD$ 73,000');
    expect(formatMoney(1_058_334)).toBe('RD$ 10,583.34');
    expect(formatMoney(-20_000)).toBe('-RD$ 200');
  });

  it('formatInput sin separador de miles', () => {
    expect(formatInput(3_300_000)).toBe('33000');
    expect(formatInput(41_667)).toBe('416.67');
  });

  it('moneyAriaLabel en lenguaje natural', () => {
    expect(moneyAriaLabel(1_530_000)).toBe('15,300 pesos dominicanos');
  });

  it('toCents tolera el numeric como string de PostgREST', () => {
    expect(toCents('10583.34')).toBe(1_058_334);
    expect(toCents(null)).toBe(0);
  });
});
