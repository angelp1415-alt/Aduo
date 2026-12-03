/**
 * Dinero en centavos enteros (number seguro hasta 2^53) para evitar errores de coma flotante.
 * La BD usa numeric(12,2): maximo 9,999,999,999.99. Todas las monedas admitidas tienen 2 decimales (1500).
 *
 * El FORMATO depende de la moneda de la PAREJA y del idioma (locale) de cada persona: se crea un MoneyFormat
 * inmutable con makeMoneyFormat(currency, locale). No hay moneda implicita ni estado global mutable: los
 * componentes cliente lo obtienen con useMoney() (MoneyProvider) y el servidor con getMoneyFormat().
 */
import { DEFAULT_CURRENCY, DEFAULT_LOCALE, textLocale } from './currency';

export type Cents = number;

export const MAX_CENTS: Cents = 999_999_999_999;

/** Convierte el numeric que devuelve PostgREST (number o string) a centavos. */
export function toCents(value: number | string | null | undefined): Cents {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Centavos -> numero en unidades (para enviar a la BD). */
export function fromCents(cents: Cents): number {
  return Math.round(cents) / 100;
}

export type ParseMoneyResult = { ok: true; cents: Cents } | { ok: false; error: string };

export type DecimalsMode = 'auto' | 'always' | 'never';

export interface MoneyFormat {
  /** ISO-4217 de la pareja ("DOP"). */
  readonly currency: string;
  /** Locale de formato de ESTA persona ("es-DO"). */
  readonly locale: string;
  /** Simbolo de la moneda en ese locale ("RD$", "US$", "€"; el codigo si el locale no tiene simbolo). */
  readonly symbol: string;
  /** Separador decimal del locale ("." o ","). */
  readonly decimalSeparator: string;
  /** Cifra para pantalla: "RD$ 1,000", "1000,50 €". `decimals` = 'auto' (solo si hay centavos) por defecto. */
  format(cents: Cents, opts?: { decimals?: DecimalsMode }): string;
  /** Texto para lectores de pantalla en espanol: "1,000 pesos dominicanos". */
  ariaLabel(cents: Cents): string;
  /** Valor para inputs editables, sin separador de miles: "1000", "83.33" (o "83,33" si el locale usa coma). */
  input(cents: Cents): string;
  /** Lo que escribe la persona en su locale -> centavos (>= 0, hasta 2 decimales, dentro de numeric(12,2)). */
  parse(text: string): ParseMoneyResult;
}

/** Lo minimo que necesita un esquema de validacion. */
export type MoneyParser = Pick<MoneyFormat, 'parse'>;

/** Espacios no separables (NBSP, NNBSP) que mete Intl -> espacio normal; signo menos tipografico -> guion. */
function normalizeIntl(text: string): string {
  return text.replace(/[  ]/g, ' ').replace(/−/g, '-');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Locale canonico con digitos latinos (un locale con otro sistema numerico no cambia los digitos). */
function canonicalLocale(locale: string): string {
  try {
    const [canonical] = Intl.getCanonicalLocales(locale);
    if (canonical && Intl.NumberFormat.supportedLocalesOf([canonical]).length > 0) return canonical;
  } catch {
    // locale invalido: se usa el de por defecto
  }
  return DEFAULT_LOCALE;
}

function currencyPart(locale: string, currency: string, display: 'symbol' | 'narrowSymbol'): string {
  const parts = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: display, numberingSystem: 'latn' })
    .formatToParts(1);
  return normalizeIntl(parts.find((p) => p.type === 'currency')?.value ?? currency).trim();
}

/**
 * Parser comun. `decimal` = separador decimal del locale: si es ',' el '.' es de miles (y al reves). Acepta el
 * simbolo o el codigo de la moneda y espacios. Sin signo: los negativos se rechazan.
 */
export function parseAmount(input: string, opts: { decimal: string; group?: string; strip?: readonly string[] }): ParseMoneyResult {
  let text = normalizeIntl(input);
  for (const token of [...(opts.strip ?? [])].sort((a, b) => b.length - a.length)) {
    if (token) text = text.replace(new RegExp(escapeRegExp(token), 'gi'), '');
  }
  text = text.replace(/\s/g, '');
  const decimal = opts.decimal === ',' ? ',' : '.';
  const groups = new Set([decimal === ',' ? '.' : ',', ...(opts.group && opts.group.trim() ? [opts.group] : [])]);
  groups.delete(decimal);

  if (text === '') return { ok: false, error: 'Escribe un monto' };

  // auditoria-07 M-2: los separadores de miles solo se aceptan en la parte entera y en posiciones validas (ultimo grupo
  // de 3 cifras; los intermedios de 2 o 3 para la agrupacion india). Sin esto, "10.50" en un locale con coma decimal
  // (es-ES, es-CO, es-AR...) se leia como 1050 (100 veces mas) y "10,50" en es-DO como 1050.
  const decimalAt = text.indexOf(decimal);
  let intText = decimalAt === -1 ? text : text.slice(0, decimalAt);
  const fracText = decimalAt === -1 ? null : text.slice(decimalAt + 1);
  const chunks = intText.split(new RegExp([...groups].map(escapeRegExp).join('|') || '(?!)'));
  if (chunks.length > 1) {
    const last = chunks[chunks.length - 1] ?? '';
    const valid =
      /^\d{1,3}$/.test(chunks[0] ?? '') && chunks.slice(1, -1).every((c) => /^\d{2,3}$/.test(c)) && /^\d{3}$/.test(last);
    if (!valid) return { ok: false, error: `Revisa los separadores: usa «${decimal}» para los decimales` };
    intText = chunks.join('');
  }
  text = fracText === null ? intText : `${intText}.${fracText}`;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return { ok: false, error: 'Usa solo números, con hasta 2 decimales' };
  }
  const [intPart = '0', decPart = ''] = text.split('.');
  if (intPart.replace(/^0+/, '').length > 10) {
    return { ok: false, error: 'El monto es demasiado grande' };
  }
  const cents = Number(intPart) * 100 + Number(decPart.padEnd(2, '0'));
  if (cents > MAX_CENTS) return { ok: false, error: 'El monto es demasiado grande' };
  return { ok: true, cents };
}

/**
 * Crea el formato de dinero de una pareja (moneda) para una persona (locale). Inmutable.
 * Compatibilidad: DOP con es-DO conserva EXACTAMENTE el texto historico ("RD$ 1,000", "RD$ 1,000.50", "-RD$ 200").
 */
export function makeMoneyFormat(currency: string = DEFAULT_CURRENCY, locale: string = DEFAULT_LOCALE): MoneyFormat {
  const loc = canonicalLocale(locale);
  let cur = currency.trim().toUpperCase();
  try {
    new Intl.NumberFormat(loc, { style: 'currency', currency: cur });
  } catch {
    cur = DEFAULT_CURRENCY;
  }
  const legacy = cur === 'DOP' && loc === 'es-DO';

  const currencyFormatter = (digits: 0 | 2) =>
    new Intl.NumberFormat(loc, {
      style: 'currency',
      currency: cur,
      currencyDisplay: 'symbol',
      numberingSystem: 'latn',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  const whole = currencyFormatter(0);
  const withCents = currencyFormatter(2);
  const plain = new Intl.NumberFormat(loc, { maximumFractionDigits: 2, numberingSystem: 'latn' });
  const inputFormatter = new Intl.NumberFormat(loc, { maximumFractionDigits: 2, useGrouping: false, numberingSystem: 'latn' });
  const separators = plain.formatToParts(12345.6);
  const decimalSeparator = separators.find((p) => p.type === 'decimal')?.value ?? '.';
  const groupSeparator = normalizeIntl(separators.find((p) => p.type === 'group')?.value ?? ',');
  // Nombre de la moneda en espanol, con plural correcto ("1 peso dominicano", "2 pesos dominicanos").
  const nameFormatter = new Intl.NumberFormat(textLocale(loc), {
    style: 'currency',
    currency: cur,
    currencyDisplay: 'name',
    numberingSystem: 'latn',
    maximumFractionDigits: 2,
  });

  const symbol = currencyPart(loc, cur, 'symbol');
  const strip = [...new Set([cur, symbol, currencyPart(loc, cur, 'narrowSymbol'), ...(cur === 'DOP' ? ['RD$'] : [])])];

  const format = (cents: Cents, opts: { decimals?: DecimalsMode } = {}): string => {
    const decimals = opts.decimals ?? 'auto';
    const useDecimals = decimals === 'always' || (decimals === 'auto' && cents % 100 !== 0);
    const formatter = useDecimals ? withCents : whole;
    if (legacy) {
      const number = formatter.format(fromCents(Math.abs(cents))).replace(/[^\d.,]/g, '');
      return `${cents < 0 ? '-' : ''}RD$ ${number}`;
    }
    return normalizeIntl(formatter.format(fromCents(cents)));
  };

  const ariaLabel = (cents: Cents): string => {
    const abs = fromCents(Math.abs(cents));
    const name = nameFormatter.formatToParts(abs).find((p) => p.type === 'currency')?.value ?? cur;
    return `${cents < 0 ? 'menos ' : ''}${normalizeIntl(plain.format(abs))} ${name}`;
  };

  return Object.freeze({
    currency: cur,
    locale: loc,
    symbol,
    decimalSeparator,
    format,
    ariaLabel,
    input: (cents: Cents) => normalizeIntl(inputFormatter.format(fromCents(cents))),
    parse: (text: string) => parseAmount(text, { decimal: decimalSeparator, group: groupSeparator, strip }),
  });
}
