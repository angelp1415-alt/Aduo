/**
 * Moneda, zona horaria e idioma de formato (migracion 1500). Logica PURA (sin servidor ni DOM): la usan el servidor
 * (validacion de la Server Action, helper de sesion) y el cliente (selectores del onboarding, MoneyProvider).
 *
 * Reglas de producto (ver docs/arquitectura.md "Moneda y zona horaria"):
 *  - UNA moneda y UNA zona por pareja, elegidas al crearla; inmutables (v1). Sin conversion entre monedas.
 *  - Solo monedas ISO-4217 de 2 decimales (la BD aplica la misma exclusion: EXCLUDED_CURRENCIES).
 *  - El FORMATO de las cifras usa la moneda de la pareja y el idioma (locale) de CADA persona (Accept-Language).
 *  - La UI solo esta en espanol: los nombres de moneda se piden en espanol aunque el locale sea de otro idioma.
 */

export const DEFAULT_CURRENCY = 'DOP';
export const DEFAULT_TIME_ZONE = 'America/Santo_Domingo';
export const DEFAULT_LOCALE = 'es-DO';

/** Monedas que NO se ofrecen ni se aceptan (0 o 3 decimales). Espejo de la lista de la migracion 1500. */
export const EXCLUDED_CURRENCIES: ReadonlySet<string> = new Set([
  'JPY', 'KRW', 'CLP', 'ISK', 'UGX', 'VND', 'PYG', 'XOF', 'XAF', 'XPF', 'KMF', 'GNF', 'RWF', 'DJF', 'BIF', 'VUV',
  'KWD', 'BHD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD',
]);

/** Region (ISO-3166) -> moneda sugerida al crear la pareja. Sin entrada = sin sugerencia (el selector queda vacio). */
export const REGION_CURRENCY: Readonly<Record<string, string>> = {
  DO: 'DOP', US: 'USD', PR: 'USD', MX: 'MXN', CO: 'COP', AR: 'ARS', PE: 'PEN', BR: 'BRL', UY: 'UYU', BO: 'BOB',
  CR: 'CRC', GT: 'GTQ', HN: 'HNL', NI: 'NIO', PA: 'USD', VE: 'VES', EC: 'USD', SV: 'USD', CU: 'CUP', HT: 'HTG',
  ES: 'EUR', FR: 'EUR', DE: 'EUR', IT: 'EUR', PT: 'EUR', NL: 'EUR', BE: 'EUR', IE: 'EUR', AT: 'EUR', FI: 'EUR',
  GR: 'EUR', LU: 'EUR', GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK',
  PL: 'PLN', CZ: 'CZK', IN: 'INR', CN: 'CNY', PH: 'PHP',
};

const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * true si Intl conoce la moneda y no usa MAS de 2 decimales. Ojo: CLDR (lo que usa Intl) muestra algunas monedas
 * ISO de 2 decimales sin decimales (COP, HUF, IDR, PKR...: maximumFractionDigits = 0). Esas SI se admiten, igual que
 * en la BD (1500: solo excluye la lista fija): la app siempre formatea con sus propios decimales (0 o 2), asi que los
 * centavos nunca se pierden. Lo de 3 decimales ya esta en EXCLUDED_CURRENCIES; esto es una red de seguridad.
 */
function hasAtMostTwoDecimals(code: string): boolean {
  try {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits;
    return (digits ?? 3) <= 2;
  } catch {
    return false;
  }
}

let supportedCache: readonly string[] | null = null;

/** Monedas que ofrece la app: las de Intl que no estan excluidas (orden alfabetico por codigo). */
export function supportedCurrencies(): readonly string[] {
  if (supportedCache) return supportedCache;
  const all =
    typeof Intl.supportedValuesOf === 'function'
      ? Intl.supportedValuesOf('currency')
      : // Motores sin supportedValuesOf: al menos las de la tabla de sugerencias.
        [...new Set(Object.values(REGION_CURRENCY))];
  supportedCache = all.filter((c) => CURRENCY_CODE.test(c) && !EXCLUDED_CURRENCIES.has(c) && hasAtMostTwoDecimals(c)).sort();
  return supportedCache;
}

export function isSupportedCurrency(code: unknown): code is string {
  return typeof code === 'string' && CURRENCY_CODE.test(code) && supportedCurrencies().includes(code);
}

/** Locale para TEXTOS (nombres de moneda): la UI es solo en espanol, asi que un locale de otro idioma usa 'es'. */
export function textLocale(locale: string): string {
  try {
    return new Intl.Locale(locale).language === 'es' ? locale : 'es';
  } catch {
    return 'es';
  }
}

/** "peso dominicano" (en espanol). Codigo desconocido => el propio codigo. */
export function currencyName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([textLocale(locale), 'es'], { type: 'currency', fallback: 'code' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export interface CurrencyOption {
  code: string;
  /** "Peso dominicano (DOP)" */
  label: string;
}

const capitalize = (s: string) => (s ? `${s.charAt(0).toLocaleUpperCase('es')}${s.slice(1)}` : s);

/** Opciones del selector de moneda: nombre legible en espanol, ordenadas por nombre. */
export function currencyOptions(locale: string): CurrencyOption[] {
  return supportedCurrencies()
    .map((code) => ({ code, name: capitalize(currencyName(code, locale)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.code.localeCompare(b.code))
    .map(({ code, name }) => ({ code, label: name === code ? code : `${name} (${code})` }));
}

/** Moneda sugerida por la region del locale (es-MX -> MXN). null = sin sugerencia: la persona elige. */
export function suggestCurrency(locale: string): string | null {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    const code = region ? REGION_CURRENCY[region] : undefined;
    return code && isSupportedCurrency(code) ? code : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ Zona horaria */

/** Forma de nombre IANA ("America/Santo_Domingo", "UTC", "Etc/GMT+4"); excluye offsets sueltos ("+05:00"). */
const TIME_ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;

/** true si es un nombre de zona IANA que el motor conoce. */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 64 || !TIME_ZONE_SHAPE.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Zona del dispositivo (SOLO tiene sentido en el navegador: en el servidor seria la del servidor). */
export function suggestTimeZone(): string | null {
  try {
    const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(tz) ? tz : null;
  } catch {
    return null;
  }
}

/** Zonas del selector: las de Intl (+ la sugerida si el motor no la lista, p. ej. "UTC"). */
export function timeZoneOptions(extra?: string | null): string[] {
  const list = typeof Intl.supportedValuesOf === 'function' ? [...Intl.supportedValuesOf('timeZone')] : [DEFAULT_TIME_ZONE];
  if (extra && isValidTimeZone(extra) && !list.includes(extra)) list.push(extra);
  return list.sort();
}

/** "America/Santo_Domingo" -> "America / Santo Domingo" (solo para mostrar). */
export function timeZoneLabel(tz: string): string {
  return tz.replace(/_/g, ' ').replace(/\//g, ' / ');
}

/* ------------------------------------------------------------------ Valores de la pareja */

export interface CoupleMoneySettings {
  currency: string;
  timeZone: string;
}

/**
 * Valores de la fila couples, defensivo: si por algun motivo llegan vacios o malformados (despliegue a medias, fila
 * vieja) la app NO falla: cae a DOP y America/Santo_Domingo (lo que tenian todas las parejas antes de 1500).
 * Un codigo ISO bien formado se respeta aunque no este en la lista ofrecida (no se reinterpreta la moneda guardada).
 */
export function normalizeCoupleSettings(row: { currency?: string | null; time_zone?: string | null }): CoupleMoneySettings {
  const currency = (row.currency ?? '').trim().toUpperCase();
  const timeZone = (row.time_zone ?? '').trim();
  return {
    currency: CURRENCY_CODE.test(currency) ? currency : DEFAULT_CURRENCY,
    timeZone: isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE,
  };
}

/* ------------------------------------------------------------------ Locale (Accept-Language) */

const MAX_ACCEPT_LANGUAGE = 512;

function supportedLocale(tag: string): string | null {
  try {
    const [canonical] = Intl.getCanonicalLocales(tag);
    if (!canonical) return null;
    return Intl.NumberFormat.supportedLocalesOf([canonical]).length > 0 ? canonical : null;
  } catch {
    return null;
  }
}

/**
 * Locale de formato desde la cabecera Accept-Language ("es-MX,es;q=0.9,en;q=0.8"): el de mayor q que el motor soporte.
 * Sin cabecera o sin ninguno valido => 'es-DO'. Se calcula en el SERVIDOR y se pasa al cliente (misma salida en ambos).
 */
export function resolveLocale(acceptLanguage: string | null | undefined): string {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  const entries = acceptLanguage
    .slice(0, MAX_ACCEPT_LANGUAGE)
    .split(',')
    .slice(0, 20)
    .map((part, index) => {
      const [rawTag = '', ...params] = part.trim().split(';');
      const qParam = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const q = qParam ? Number(qParam.slice(2)) : 1;
      return { tag: rawTag.trim(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((e) => e.tag !== '' && e.tag !== '*' && e.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const e of entries) {
    const locale = supportedLocale(e.tag);
    if (locale) return locale;
  }
  return DEFAULT_LOCALE;
}
