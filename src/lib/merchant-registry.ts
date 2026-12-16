/**
 * Preparacion del listado publico de contribuyentes de la DGII (DGII_RNC.TXT) para sugerir categorias. Logica PURA.
 *
 * Privacidad / minimizacion: del listado SOLO se conserva lo que sirve para reconocer un tipo de gasto: RNC de 9 digitos
 * (nunca cedulas), el nombre del NEGOCIO y su actividad, y unicamente si el texto menciona un tipo de gasto conocido.
 * Nombres de personas fisicas sin nombre comercial no se guardan.
 *
 * Formato (separado por "|", 11 campos): RNC | razon social | nombre comercial | actividad (cortada a 30 caracteres) |
 *   .. | .. | .. | .. | fecha inicio | estado | regimen
 */
import { matchesAnyConcept } from './category-suggest';

export interface MerchantHint {
  rnc: string;
  /** Nombre del negocio (comercial, o razon social si es una empresa). Puede estar vacio. */
  label: string;
  /** Actividad economica segun la DGII (30 caracteres como maximo). */
  activity: string;
}

const LEGAL_FORM = /\b(S\.?\s?R\.?\s?L\.?|S\.?\s?A\.?\s?S?\.?|E\.?\s?I\.?\s?R\.?\s?L\.?|C\s+POR\s+A|LTDA|INC|CORP|COMPAÑIA|COMPANIA|CORPORACION|SOCIEDAD|ASOCIACION|FUNDACION|COOPERATIVA)\b/i;

/** true si la razon social parece una empresa (y no el nombre de una persona). */
export function isLegalEntity(name: string): boolean {
  return LEGAL_FORM.test(name);
}

const MAX_LABEL = 60;
const MAX_ACTIVITY = 30;

function clean(text: string, max: number): string {
  return text.replace(/[|"\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Convierte una linea del listado en una pista de comercio, o null si no se debe guardar. */
export function buildHintRow(line: string): MerchantHint | null {
  const f = line.split('|');
  if (f.length < 11) return null;
  const rnc = f[0]?.trim() ?? '';
  const state = f[f.length - 2]?.trim().toUpperCase();
  if (!/^\d{9}$/.test(rnc) || state !== 'ACTIVO') return null;

  const legalName = clean(f[1] ?? '', 120);
  const tradeName = clean(f[2] ?? '', 120);
  const activity = clean(f[3] ?? '', MAX_ACTIVITY);

  // Nombre a mostrar: el comercial; si no hay, la razon social solo cuando es una empresa (no una persona).
  const label = clean(tradeName || (isLegalEntity(legalName) ? legalName : ''), MAX_LABEL);
  const searchable = `${label} ${isLegalEntity(legalName) ? legalName : ''} ${activity}`;
  if (!matchesAnyConcept(searchable)) return null;
  return { rnc, label, activity };
}

/** Linea CSV (rnc,label,activity) con comillas; el cargador la lee de vuelta. */
export function hintToCsv(h: MerchantHint): string {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return `${h.rnc},${q(h.label)},${q(h.activity)}`;
}
