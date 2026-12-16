/**
 * Lector del QR de las facturas electronicas (e-CF) de la DGII (Republica Dominicana). Logica PURA: solo lee el TEXTO
 * del QR; nunca abre, descarga ni consulta la URL.
 *
 * Seguridad: el contenido de un QR lo escribe cualquiera. Solo se aceptan enlaces https cuyo host sea exactamente uno de
 * los dos de la DGII, con la ruta de "consulta de timbre", y cada dato se valida con un formato estricto antes de
 * usarse. Lo que sale de aqui son DATOS (monto, fecha, RNC, comprobante), nunca HTML ni enlaces.
 *
 * Formatos (DGII): `https://ecf.dgii.gov.do/<ambiente>/ConsultaTimbre?RncEmisor=..&RncComprador=..&ENCF=..&FechaEmision=dd-MM-yyyy&MontoTotal=..&FechaFirma=..&CodigoSeguridad=..`
 * y, para facturas de consumo < RD$250,000, `https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?RNCEmisor=..&ENCF=..&MontoTotal=..&CodigoSeguridad=..`
 */

export const DGII_HOSTS = ['ecf.dgii.gov.do', 'fc.dgii.gov.do'] as const;
export const INVOICE_QR_MAX_LENGTH = 2048;
/** Moneda de las facturas DGII: el monto del QR siempre esta en pesos dominicanos. */
export const INVOICE_CURRENCY = 'DOP';

export interface DgiiInvoice {
  /** RNC o cedula del emisor (9 u 11 digitos). */
  rnc: string;
  /** e-NCF: "E" + 2 digitos de tipo + 10 de secuencia. */
  ncf: string;
  /** Monto total en centavos (la DGII lo manda con punto decimal, max 2 decimales). */
  amountCents: number;
  /** YYYY-MM-DD, o null si el QR no trae fecha (facturas de consumo). */
  date: string | null;
  /** true = factura de consumo (fc.dgii.gov.do). */
  isConsumer: boolean;
}

export type InvoiceQrError = 'empty' | 'not_url' | 'host' | 'path' | 'missing' | 'rnc' | 'ncf' | 'amount' | 'date';

export type InvoiceQrResult = { ok: true; invoice: DgiiInvoice } | { ok: false; error: InvoiceQrError };

export const INVOICE_QR_MESSAGES: Record<InvoiceQrError, string> = {
  empty: 'No pudimos leer el código.',
  not_url: 'Ese código no es una factura electrónica.',
  host: 'Ese código no es de una factura electrónica de la DGII.',
  path: 'Ese código no es de una factura electrónica de la DGII.',
  missing: 'La factura no trae todos los datos necesarios.',
  rnc: 'El RNC de la factura no es válido.',
  ncf: 'El número de comprobante de la factura no es válido.',
  amount: 'El monto de la factura no es válido.',
  date: 'La fecha de la factura no es válida.',
};

const RNC = /^(\d{9}|\d{11})$/;
const ENCF = /^E\d{12}$/;
const AMOUNT = /^(\d{1,10})(?:\.(\d{1,2}))?$/;
const DATE_DMY = /^(\d{2})-(\d{2})-(\d{4})$/;

/** Parametro por nombre sin distinguir mayusculas (la DGII mezcla "RncEmisor" y "RNCEmisor"). */
function param(params: URLSearchParams, name: string): string | null {
  const target = name.toLowerCase();
  for (const [key, value] of params) if (key.toLowerCase() === target) return value.trim();
  return null;
}

function parseDate(dmy: string): string | null {
  const m = DATE_DMY.exec(dmy);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const d = Number(dd);
  const mo = Number(mm);
  const y = Number(yyyy);
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return `${yyyy}-${mm}-${dd}`;
}

export function parseInvoiceQr(text: string): InvoiceQrResult {
  const raw = (text ?? '').trim();
  if (!raw) return { ok: false, error: 'empty' };
  if (raw.length > INVOICE_QR_MAX_LENGTH) return { ok: false, error: 'not_url' };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: 'not_url' };
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return { ok: false, error: 'host' };
  const host = url.hostname.toLowerCase();
  if (!(DGII_HOSTS as readonly string[]).includes(host)) return { ok: false, error: 'host' };
  if (!/\/consultatimbre(fc)?\/?$/i.test(url.pathname)) return { ok: false, error: 'path' };

  const rnc = param(url.searchParams, 'RncEmisor');
  const ncf = param(url.searchParams, 'ENCF');
  const total = param(url.searchParams, 'MontoTotal');
  if (!rnc || !ncf || !total) return { ok: false, error: 'missing' };
  if (!RNC.test(rnc)) return { ok: false, error: 'rnc' };
  const encf = ncf.toUpperCase();
  if (!ENCF.test(encf)) return { ok: false, error: 'ncf' };

  const am = AMOUNT.exec(total);
  if (!am) return { ok: false, error: 'amount' };
  const cents = Number(am[1]) * 100 + Number((am[2] ?? '').padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents) || cents <= 0) return { ok: false, error: 'amount' };

  let date: string | null = null;
  const rawDate = param(url.searchParams, 'FechaEmision');
  if (rawDate) {
    date = parseDate(rawDate);
    if (!date) return { ok: false, error: 'date' };
  }

  return {
    ok: true,
    invoice: { rnc, ncf: encf, amountCents: cents, date, isConsumer: host === 'fc.dgii.gov.do' },
  };
}
