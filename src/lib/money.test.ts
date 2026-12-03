import { describe, expect, it } from 'vitest';
import { makeMoneyFormat, parseAmount, toCents } from './money';

const DOP = makeMoneyFormat('DOP', 'es-DO');

describe('parse (DOP / es-DO: coma = miles, punto = decimal)', () => {
  it('acepta miles con coma y decimales con punto', () => {
    expect(DOP.parse('33,000')).toEqual({ ok: true, cents: 3_300_000 });
    expect(DOP.parse('RD$ 2,800.5')).toEqual({ ok: true, cents: 280_050 });
    expect(DOP.parse(' 416.67 ')).toEqual({ ok: true, cents: 41_667 });
    expect(DOP.parse('0')).toEqual({ ok: true, cents: 0 });
    expect(DOP.parse('DOP 1500')).toEqual({ ok: true, cents: 150_000 });
  });

  it('rechaza vacio, negativos, texto y mas de 2 decimales', () => {
    expect(DOP.parse('').ok).toBe(false);
    expect(DOP.parse('-5').ok).toBe(false);
    expect(DOP.parse('abc').ok).toBe(false);
    expect(DOP.parse('1.234').ok).toBe(false);
  });

  it('rechaza montos fuera de numeric(12,2)', () => {
    expect(DOP.parse('9999999999.99')).toEqual({ ok: true, cents: 999_999_999_999 });
    expect(DOP.parse('10000000000').ok).toBe(false);
  });
});

describe('parse por locale', () => {
  it('es-ES: coma decimal y punto de miles, con simbolo €', () => {
    const eur = makeMoneyFormat('EUR', 'es-ES');
    expect(eur.decimalSeparator).toBe(',');
    expect(eur.parse('1.250,50 €')).toEqual({ ok: true, cents: 125_050 });
    expect(eur.parse('83,33')).toEqual({ ok: true, cents: 8_333 });
    expect(eur.parse('1000')).toEqual({ ok: true, cents: 100_000 });
    expect(eur.parse('EUR 12')).toEqual({ ok: true, cents: 1_200 });
    expect(eur.parse('1,234').ok).toBe(false); // 3 decimales
    expect(eur.parse('-3,5').ok).toBe(false);
  });

  it('es-CO: COP con "$" y punto de miles', () => {
    const cop = makeMoneyFormat('COP', 'es-CO');
    expect(cop.parse('$ 1.500.000')).toEqual({ ok: true, cents: 150_000_000 });
    expect(cop.parse('1.500.000,25')).toEqual({ ok: true, cents: 150_000_025 });
  });

  it('en-US y es-MX: punto decimal, coma de miles, simbolo "$"', () => {
    const usd = makeMoneyFormat('USD', 'en-US');
    expect(usd.parse('$1,250.50')).toEqual({ ok: true, cents: 125_050 });
    expect(usd.parse('USD 7')).toEqual({ ok: true, cents: 700 });
    const mxn = makeMoneyFormat('MXN', 'es-MX');
    expect(mxn.parse('$ 2,000.10')).toEqual({ ok: true, cents: 200_010 });
  });

  it('mismos limites en cualquier locale', () => {
    const eur = makeMoneyFormat('EUR', 'es-ES');
    expect(eur.parse('9.999.999.999,99')).toEqual({ ok: true, cents: 999_999_999_999 });
    expect(eur.parse('10.000.000.000').ok).toBe(false);
    expect(eur.parse('').ok).toBe(false);
  });

  it('auditoria-07 M-2: separador de miles mal ubicado => error (no 100 veces el monto)', () => {
    const eur = makeMoneyFormat('EUR', 'es-ES');
    expect(eur.parse('10.50').ok).toBe(false); // antes: 1050 €
    expect(eur.parse('1.5').ok).toBe(false);
    expect(eur.parse('.500').ok).toBe(false);
    expect(eur.parse('1.000,5.0').ok).toBe(false);
    expect(DOP.parse('10,50').ok).toBe(false); // antes: RD$ 1,050
    expect(DOP.parse('1,0000').ok).toBe(false);
    expect(DOP.parse('1,000,000.25')).toEqual({ ok: true, cents: 100_000_025 });
    const inr = makeMoneyFormat('INR', 'en-IN');
    expect(inr.parse('12,34,567.89')).toEqual({ ok: true, cents: 123_456_789 }); // agrupacion india
    expect(inr.parse(inr.format(123_456_789))).toEqual({ ok: true, cents: 123_456_789 });
  });

  it('entradas hostiles: largas o repetitivas se rechazan rapido', () => {
    const t = Date.now();
    expect(DOP.parse('1,'.repeat(100_000)).ok).toBe(false);
    expect(DOP.parse('9'.repeat(200_000)).ok).toBe(false);
    expect(DOP.parse('RD$'.repeat(50_000)).ok).toBe(false);
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it('parseAmount canonico (punto decimal) para el teclado de Nuevo gasto', () => {
    expect(parseAmount('1250.5', { decimal: '.' })).toEqual({ ok: true, cents: 125_050 });
  });
});

describe('format: DOP / es-DO identico al texto historico', () => {
  it('prefijo RD$ con espacio y miles con coma', () => {
    expect(DOP.format(7_300_000)).toBe('RD$ 73,000');
    expect(DOP.format(100_000)).toBe('RD$ 1,000');
    expect(DOP.format(100_050)).toBe('RD$ 1,000.50');
    expect(DOP.format(1_058_334)).toBe('RD$ 10,583.34');
    expect(DOP.format(-20_000)).toBe('-RD$ 200');
    expect(DOP.format(100_000, { decimals: 'always' })).toBe('RD$ 1,000.00');
    expect(DOP.format(100_050, { decimals: 'never' })).toBe('RD$ 1,001');
  });

  it('input sin separador de miles', () => {
    expect(DOP.input(3_300_000)).toBe('33000');
    expect(DOP.input(41_667)).toBe('416.67');
  });

  it('ariaLabel en lenguaje natural', () => {
    expect(DOP.ariaLabel(1_530_000)).toBe('15,300 pesos dominicanos');
    expect(DOP.ariaLabel(-100)).toBe('menos 1 peso dominicano');
  });

  it('symbol', () => {
    expect(DOP.symbol).toBe('RD$');
  });
});

describe('format: otras monedas y locales (salida natural de Intl, espacios normales)', () => {
  const cases: [string, string, number, string][] = [
    ['USD', 'en-US', 125_050, '$1,250.50'],
    ['USD', 'es-DO', 100_000, 'US$1,000'],
    ['USD', 'es-ES', 100_000, '1000 US$'],
    ['EUR', 'es-ES', 125_050, '1250,50 €'],
    ['EUR', 'en-US', 100_000, '€1,000'],
    ['MXN', 'es-MX', 100_000, '$1,000'],
    ['MXN', 'en-US', 100_000, 'MX$1,000'],
    ['COP', 'es-CO', 150_000_000, '$ 1.500.000'],
    ['DOP', 'es-MX', 100_000, 'DOP 1,000'],
    ['DOP', 'en-US', -20_000, '-DOP 200'],
  ];
  it.each(cases)('%s en %s', (currency, locale, cents, expected) => {
    expect(makeMoneyFormat(currency, locale).format(cents)).toBe(expected);
  });

  it('nunca muestra "RD$" fuera de DOP ni espacios no separables', () => {
    for (const currency of ['USD', 'EUR', 'MXN', 'COP']) {
      for (const locale of ['es-DO', 'es-MX', 'es-ES', 'en-US']) {
        const text = makeMoneyFormat(currency, locale).format(123_456);
        expect(text, `${currency} ${locale}`).not.toContain('RD$');
        expect(text).not.toMatch(/[  ]/);
      }
    }
  });

  it('input y ariaLabel siguen el locale y nombran la moneda en espanol', () => {
    const eur = makeMoneyFormat('EUR', 'es-ES');
    expect(eur.input(8_333)).toBe('83,33');
    expect(eur.input(1_000_000)).toBe('10000');
    expect(eur.ariaLabel(150_000)).toBe('1500 euros');
    // Locale en ingles: numero con su costumbre, nombre en espanol (la UI es solo en espanol).
    expect(makeMoneyFormat('USD', 'en-US').ariaLabel(100_000)).toBe('1,000 dólares estadounidenses');
  });

  it('el input formateado vuelve a parsearse igual (ida y vuelta)', () => {
    for (const [currency, locale] of [['EUR', 'es-ES'], ['USD', 'en-US'], ['COP', 'es-CO'], ['DOP', 'es-DO']] as const) {
      const fmt = makeMoneyFormat(currency, locale);
      expect(fmt.parse(fmt.input(123_456))).toEqual({ ok: true, cents: 123_456 });
      expect(fmt.parse(fmt.format(123_456))).toEqual({ ok: true, cents: 123_456 });
    }
  });

  it('moneda o locale invalidos no rompen: caen a DOP / es-DO', () => {
    expect(makeMoneyFormat('', 'es-DO').format(100_000)).toBe('RD$ 1,000');
    expect(makeMoneyFormat('DOP', '').format(100_000)).toBe('RD$ 1,000');
  });
});

describe('toCents', () => {
  it('tolera el numeric como string de PostgREST', () => {
    expect(toCents('10583.34')).toBe(1_058_334);
    expect(toCents(null)).toBe(0);
  });
});
