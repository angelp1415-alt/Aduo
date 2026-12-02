/**
 * Dinero en centavos enteros (number seguro hasta 2^53) para evitar errores de coma flotante.
 * La BD usa numeric(12,2): maximo 9,999,999,999.99.
 */
export type Cents = number;

export const MAX_CENTS: Cents = 999_999_999_999;

const formatter = new Intl.NumberFormat('es-DO', {
  style: 'currency',
  currency: 'DOP',
  currencyDisplay: 'symbol',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const formatterDecimals = new Intl.NumberFormat('es-DO', {
  style: 'currency',
  currency: 'DOP',
  currencyDisplay: 'symbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const plainFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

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

/**
 * Formato de pantalla "RD$ 73,000" (sin decimales salvo que existan centavos).
 * Normaliza el simbolo que devuelva Intl ("RD$" / "DOP") y el espacio.
 */
export function formatMoney(cents: Cents, opts: { decimals?: 'auto' | 'always' | 'never' } = {}): string {
  const decimals = opts.decimals ?? 'auto';
  const useDecimals = decimals === 'always' || (decimals === 'auto' && cents % 100 !== 0);
  const raw = (useDecimals ? formatterDecimals : formatter).format(fromCents(cents));
  const number = raw.replace(/[^\d.,-]/g, '').replace(/^-/, '');
  const sign = cents < 0 ? '-' : '';
  return `${sign}RD$ ${number}`;
}

/** Valor para inputs editables: "33000" o "416.67" (sin separador de miles). */
export function formatInput(cents: Cents): string {
  return plainFormatter.format(fromCents(cents)).replace(/,/g, '');
}

/** Texto para lectores de pantalla: "73,000 pesos dominicanos". */
export function moneyAriaLabel(cents: Cents): string {
  const abs = Math.abs(cents);
  const units = plainFormatter.format(fromCents(abs));
  return `${cents < 0 ? 'menos ' : ''}${units} pesos dominicanos`;
}

export type ParseMoneyResult = { ok: true; cents: Cents } | { ok: false; error: string };

/**
 * Parsea lo que escribe el usuario: "33,000", "33000.5", "RD$ 2,800", " 15000 ".
 * Coma = separador de miles (formato es-DO), punto = decimal. Maximo 2 decimales.
 */
export function parseMoney(input: string): ParseMoneyResult {
  const cleaned = input.replace(/RD\$|\s/gi, '').replace(/,/g, '');
  if (cleaned === '') return { ok: false, error: 'Escribe un monto' };
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return { ok: false, error: 'Usa solo números, con hasta 2 decimales' };
  }
  const [intPart = '0', decPart = ''] = cleaned.split('.');
  if (intPart.replace(/^0+/, '').length > 10) {
    return { ok: false, error: 'El monto es demasiado grande' };
  }
  const cents = Number(intPart) * 100 + Number(decPart.padEnd(2, '0'));
  if (cents > MAX_CENTS) return { ok: false, error: 'El monto es demasiado grande' };
  return { ok: true, cents };
}
