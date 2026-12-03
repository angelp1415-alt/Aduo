import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CURRENCY,
  DEFAULT_TIME_ZONE,
  currencyName,
  currencyOptions,
  isSupportedCurrency,
  isValidTimeZone,
  normalizeCoupleSettings,
  resolveLocale,
  suggestCurrency,
  supportedCurrencies,
  timeZoneLabel,
  timeZoneOptions,
} from './currency';

describe('lista de monedas', () => {
  it('incluye las de 2 decimales y excluye las de 0 o 3 decimales', () => {
    const list = supportedCurrencies();
    for (const code of ['USD', 'EUR', 'MXN', 'COP', 'DOP', 'GBP', 'ARS']) expect(list, code).toContain(code);
    for (const code of ['JPY', 'CLP', 'KWD', 'KRW', 'BHD', 'VND']) expect(list, code).not.toContain(code);
  });

  it('isSupportedCurrency solo acepta codigos ISO de la lista', () => {
    expect(isSupportedCurrency('USD')).toBe(true);
    expect(isSupportedCurrency('JPY')).toBe(false);
    expect(isSupportedCurrency('usd')).toBe(false);
    expect(isSupportedCurrency('XXXX')).toBe(false);
    expect(isSupportedCurrency('')).toBe(false);
    expect(isSupportedCurrency(null)).toBe(false);
  });

  it('opciones con nombre legible en espanol, ordenadas por nombre', () => {
    const options = currencyOptions('es-DO');
    const dop = options.find((o) => o.code === 'DOP');
    expect(dop?.label).toBe('Peso dominicano (DOP)');
    const labels = options.map((o) => o.label);
    expect([...labels].sort((a, b) => a.localeCompare(b, 'es'))).toEqual(labels);
    // Locale de otro idioma: los nombres siguen en espanol.
    expect(currencyName('USD', 'en-US')).toBe('dólar estadounidense');
  });
});

describe('suggestCurrency (region del locale)', () => {
  it.each([
    ['es-DO', 'DOP'],
    ['en-US', 'USD'],
    ['es-MX', 'MXN'],
    ['es-CO', 'COP'],
    ['es-ES', 'EUR'],
    ['fr-FR', 'EUR'],
    ['en-GB', 'GBP'],
    ['es-PA', 'USD'],
    ['es', 'EUR'], // "es" se maximiza a es-Latn-ES
  ])('%s -> %s', (locale, expected) => {
    expect(suggestCurrency(locale)).toBe(expected);
  });

  it('sin entrada en la tabla o locale invalido: sin sugerencia', () => {
    expect(suggestCurrency('ja-JP')).toBeNull(); // JPY no esta en la tabla (y ademas esta excluida)
    expect(suggestCurrency('es-CL')).toBeNull();
    expect(suggestCurrency('')).toBeNull();
  });
});

describe('zona horaria', () => {
  it('valida nombres IANA', () => {
    expect(isValidTimeZone('America/Santo_Domingo')).toBe(true);
    expect(isValidTimeZone('Europe/Madrid')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('America/Argentina/Buenos_Aires')).toBe(true);
  });

  it('rechaza zonas inventadas, offsets sueltos y basura', () => {
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('+05:00')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone('America/Santo_Domingo; drop')).toBe(false);
    expect(isValidTimeZone(42)).toBe(false);
  });

  it('opciones: lista de Intl + la sugerida si falta', () => {
    const list = timeZoneOptions('UTC');
    expect(list).toContain('America/Santo_Domingo');
    expect(list).toContain('UTC');
    expect(timeZoneLabel('America/Santo_Domingo')).toBe('America / Santo Domingo');
  });
});

describe('normalizeCoupleSettings (defensivo)', () => {
  it('respeta valores validos', () => {
    expect(normalizeCoupleSettings({ currency: 'USD', time_zone: 'Europe/Madrid' })).toEqual({
      currency: 'USD',
      timeZone: 'Europe/Madrid',
    });
    expect(normalizeCoupleSettings({ currency: 'eur ', time_zone: ' UTC ' })).toEqual({ currency: 'EUR', timeZone: 'UTC' });
  });

  it('vacio, null o malformado cae a DOP y America/Santo_Domingo', () => {
    const fallback = { currency: DEFAULT_CURRENCY, timeZone: DEFAULT_TIME_ZONE };
    expect(normalizeCoupleSettings({ currency: '', time_zone: '' })).toEqual(fallback);
    expect(normalizeCoupleSettings({ currency: null, time_zone: null })).toEqual(fallback);
    expect(normalizeCoupleSettings({})).toEqual(fallback);
    expect(normalizeCoupleSettings({ currency: 'pesos', time_zone: 'Mars/Olympus' })).toEqual(fallback);
    expect(DEFAULT_CURRENCY).toBe('DOP');
    expect(DEFAULT_TIME_ZONE).toBe('America/Santo_Domingo');
  });
});

describe('resolveLocale (Accept-Language)', () => {
  it('toma el de mayor q soportado', () => {
    expect(resolveLocale('es-MX,es;q=0.9,en;q=0.8')).toBe('es-MX');
    expect(resolveLocale('en;q=0.5, es-ES;q=0.9')).toBe('es-ES');
    expect(resolveLocale('en-us')).toBe('en-US');
  });

  it('sin cabecera, comodin o basura: es-DO', () => {
    expect(resolveLocale(null)).toBe('es-DO');
    expect(resolveLocale('')).toBe('es-DO');
    expect(resolveLocale('*')).toBe('es-DO');
    expect(resolveLocale('!!!,;;;')).toBe('es-DO');
    expect(resolveLocale('es-MX;q=0')).toBe('es-DO');
  });
});
