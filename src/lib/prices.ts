import { makeMoneyFormat, type Cents } from '@/lib/money';

/**
 * Comparador de precios (2300). Logica pura: ordenar supermercados, ahorro, antiguedad del dato y tendencia.
 * Los precios son de referencia (SIDIP - Pro Consumidor), siempre en pesos dominicanos, sin importar la moneda de la pareja.
 */

/** Un precio de referencia es comparable si su fecha esta a lo sumo estos dias antes del dato mas nuevo del producto. */
export const COMPARABLE_DAYS = 21;
export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 60;
/** Cambio (en %) por debajo del cual el precio se considera estable. */
export const STABLE_PCT = 1;

/** Supermercados que exigen membresia para comprar: su precio no es comparable sin pagarla. */
const MEMBERSHIP_STORES: ReadonlySet<string> = new Set(['pricesmart']);

/** Nota corta sobre un supermercado (null si no aplica). */
export function storeNote(name: string): string | null {
  return MEMBERSHIP_STORES.has(name.trim().toLowerCase()) ? 'Requiere membresía' : null;
}

/** Busquedas rapidas de la pantalla (lo que mas se compra). */
export const QUICK_SEARCHES = ['arroz', 'pollo', 'leche', 'aceite', 'huevos', 'habichuelas', 'pan', 'azúcar', 'café', 'tomate'] as const;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const dopFormat = makeMoneyFormat('DOP', 'es-DO');
/** "RD$ 1,200" / "RD$ 87.50" (siempre pesos dominicanos, es-DO). */
export function formatDop(cents: Cents): string {
  return dopFormat.format(cents);
}

/** Recorta y colapsa espacios; devuelve '' si la consulta no sirve (muy corta). */
export function cleanQuery(raw: string | null | undefined): string {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH);
  return text.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().length >= MIN_QUERY_LENGTH ? text : '';
}

function utcDay(iso: string): number {
  const m = ISO_DATE.exec(iso);
  if (!m) throw new Error('Fecha no valida');
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

/** Dias entre dos fechas ISO (b - a). */
export function daysBetween(a: string, b: string): number {
  return utcDay(b) - utcDay(a);
}

export interface StoreObservation {
  storeId: number;
  storeName: string;
  observedOn: string;
  priceCents: Cents;
}

export interface RankedStore extends StoreObservation {
  /** Cuanto mas caro que el mas barato, en centavos (0 para el mas barato). */
  extraCents: Cents;
  isCheapest: boolean;
}

/**
 * Precio mas reciente de cada supermercado, descartando los demasiado viejos frente al dato mas nuevo del producto,
 * ordenado del mas barato al mas caro (empates por nombre). Misma regla que public.price_search().
 */
export function rankStores(observations: readonly StoreObservation[]): RankedStore[] {
  const latest = new Map<number, StoreObservation>();
  for (const o of observations) {
    const current = latest.get(o.storeId);
    if (!current || o.observedOn > current.observedOn) latest.set(o.storeId, o);
  }
  const all = [...latest.values()];
  const [head] = all;
  if (!head) return [];
  const newest = all.reduce((acc, o) => (o.observedOn > acc ? o.observedOn : acc), head.observedOn);
  const recent = all
    .filter((o) => daysBetween(o.observedOn, newest) <= COMPARABLE_DAYS)
    .sort((a, b) => a.priceCents - b.priceCents || a.storeName.localeCompare(b.storeName, 'es'));
  const cheapest = recent[0]?.priceCents ?? 0;
  return recent.map((o) => ({ ...o, extraCents: o.priceCents - cheapest, isCheapest: o.priceCents === cheapest }));
}

export interface Savings {
  cents: Cents;
  /** Porcentaje entero respecto al mas caro (0 si no hay diferencia). */
  pct: number;
}

/** Cuanto se ahorra comprando en el mas barato frente al mas caro. */
export function savings(minCents: Cents | null, maxCents: Cents | null): Savings {
  if (minCents == null || maxCents == null || maxCents <= 0 || maxCents <= minCents) return { cents: 0, pct: 0 };
  return { cents: maxCents - minCents, pct: Math.round(((maxCents - minCents) / maxCents) * 100) };
}

/** Antiguedad legible de un dato: "de hoy", "de ayer", "de hace 5 días", "de hace 3 semanas", "de hace más de 2 meses". */
export function freshnessLabel(observedOn: string, today: string): string {
  const days = daysBetween(observedOn, today);
  if (days <= 0) return 'de hoy';
  if (days === 1) return 'de ayer';
  if (days < 14) return `de hace ${days} días`;
  if (days < 60) return `de hace ${Math.floor(days / 7)} semanas`;
  return `de hace más de ${Math.floor(days / 30)} meses`;
}

/** true si el dato ya tiene mas de un mes: la pantalla avisa que puede estar desactualizado. */
export function isStale(observedOn: string, today: string): boolean {
  return daysBetween(observedOn, today) > 30;
}

export interface AveragePoint {
  observedOn: string;
  priceCents: Cents;
}

export type TrendDirection = 'up' | 'down' | 'flat';

export interface Trend {
  direction: TrendDirection;
  /** Cambio porcentual con un decimal, con signo (3.5 = subio 3.5%). */
  pct: number;
  fromCents: Cents;
  toCents: Cents;
  /** Primera y ultima fecha de la serie. */
  fromDate: string;
  toDate: string;
}

/** Tendencia del promedio nacional entre el primer y el ultimo punto (null si hay menos de 2 puntos). */
export function trendOf(points: readonly AveragePoint[]): Trend | null {
  const sorted = [...points].sort((a, b) => a.observedOn.localeCompare(b.observedOn));
  if (sorted.length < 2) return null;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return null;
  const pct = Math.round(((last.priceCents - first.priceCents) / first.priceCents) * 1000) / 10;
  const direction: TrendDirection = Math.abs(pct) < STABLE_PCT ? 'flat' : pct > 0 ? 'up' : 'down';
  return { direction, pct, fromCents: first.priceCents, toCents: last.priceCents, fromDate: first.observedOn, toDate: last.observedOn };
}

/** Texto de la tendencia: "Subió 3.5% desde el 7 oct" / "Bajó…" / "Se mantiene estable". */
export function trendText(trend: Trend, fromLabel: string): string {
  if (trend.direction === 'flat') return `Se mantiene estable desde ${fromLabel}`;
  const pct = Math.abs(trend.pct).toLocaleString('es-DO', { maximumFractionDigits: 1 });
  return `${trend.direction === 'up' ? 'Subió' : 'Bajó'} ${pct}% desde ${fromLabel}`;
}

/** Puntos de una mini grafica (0..1 en x e y; y=0 abajo) para una serie ordenada por fecha. */
export function sparkline(points: readonly AveragePoint[]): { x: number; y: number }[] {
  const sorted = [...points].sort((a, b) => a.observedOn.localeCompare(b.observedOn));
  if (sorted.length < 2) return [];
  const prices = sorted.map((p) => p.priceCents);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min;
  return sorted.map((p, i) => ({ x: i / (sorted.length - 1), y: span === 0 ? 0.5 : (p.priceCents - min) / span }));
}
