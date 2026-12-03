'use client';

import { createContext, useContext, useMemo } from 'react';
import { DEFAULT_TIME_ZONE, isValidTimeZone } from '@/lib/currency';
import { makeMoneyFormat, type MoneyFormat } from '@/lib/money';

interface MoneyContextValue {
  money: MoneyFormat;
  currency: string;
  locale: string;
  timeZone: string;
}

const MoneyContext = createContext<MoneyContextValue | null>(null);

/**
 * Formato de dinero y zona horaria de la pareja para los componentes cliente. Los valores vienen del layout de
 * servidor (getMoneySettings: moneda/zona de la sesion + locale de Accept-Language), asi el texto que pinta el
 * servidor y el del cliente es el mismo (sin errores de hidratacion por idioma del navegador).
 */
export function MoneyProvider({
  currency,
  locale,
  timeZone,
  children,
}: {
  currency: string;
  locale: string;
  timeZone: string;
  children: React.ReactNode;
}) {
  // auditoria-07 M-3: la zona la valido el SERVIDOR (ICU de Node); un navegador con otra version de ICU puede no
  // conocerla y Intl.DateTimeFormat lanzaria RangeError en el render (InviteCode) o al guardar un gasto. Se revalida
  // aqui y, si el motor del navegador no la conoce, se usa la de por defecto en vez de romper la pagina.
  const value = useMemo(() => {
    const safeTimeZone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
    return { money: makeMoneyFormat(currency, locale), currency, locale, timeZone: safeTimeZone };
  }, [currency, locale, timeZone]);
  return <MoneyContext.Provider value={value}>{children}</MoneyContext.Provider>;
}

function useMoneyContext(): MoneyContextValue {
  const ctx = useContext(MoneyContext);
  if (!ctx) throw new Error('useMoney/useCoupleTimeZone requieren <MoneyProvider> en el layout');
  return ctx;
}

/** MoneyFormat de la pareja (moneda) para esta persona (locale). */
export function useMoney(): MoneyFormat {
  return useMoneyContext().money;
}

/** Zona horaria IANA de la pareja (para "hoy" y el mes actual en el cliente). */
export function useCoupleTimeZone(): string {
  return useMoneyContext().timeZone;
}
