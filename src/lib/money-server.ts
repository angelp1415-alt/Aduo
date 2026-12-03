import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { DEFAULT_CURRENCY, DEFAULT_TIME_ZONE, resolveLocale } from './currency';
import { makeMoneyFormat, type MoneyFormat } from './money';
import { getMembership } from './session';

/**
 * Dinero y fechas en el SERVIDOR (Server Components y Server Actions).
 * - locale: de la cabecera Accept-Language de ESTA peticion (cada persona ve su costumbre de separadores).
 * - moneda y zona: de la fila couples de la pareja ACTIVA (session.ts, ya normalizadas: nunca vacias).
 * Lo mismo ({currency, locale, timeZone}) se pasa al MoneyProvider del cliente para que servidor y cliente coincidan.
 */

export interface MoneySettings {
  currency: string;
  locale: string;
  timeZone: string;
}

/** Locale de formato de la peticion (por defecto 'es-DO'). Cacheado por request. */
export const getRequestLocale = cache(async (): Promise<string> => {
  const list = await headers();
  return resolveLocale(list.get('accept-language'));
});

/**
 * Moneda + zona de la pareja activa + locale de la peticion. Sin pareja (no deberia pasar en paginas de la app)
 * cae a DOP / America/Santo_Domingo para no romper el render.
 */
export const getMoneySettings = cache(async (): Promise<MoneySettings> => {
  const [locale, membership] = await Promise.all([getRequestLocale(), getMembership()]);
  return {
    currency: membership?.couple.currency ?? DEFAULT_CURRENCY,
    timeZone: membership?.couple.timeZone ?? DEFAULT_TIME_ZONE,
    locale,
  };
});

/** MoneyFormat de la pareja activa para el locale de la peticion. */
export const getMoneyFormat = cache(async (): Promise<MoneyFormat> => {
  const { currency, locale } = await getMoneySettings();
  return makeMoneyFormat(currency, locale);
});
