import { MoneyProvider } from '@/components/money/MoneyProvider';
import { getMoneySettings } from '@/lib/money-server';

/**
 * Perfil obligatorio de quien se une: ya pertenece a una pareja, asi que el ingreso se escribe y se muestra en la
 * moneda de ESA pareja (la hereda; no elige nada) con el locale de esta persona. Sin pareja, la pagina redirige.
 */
export default async function ProfileLayout({ children }: { children: React.ReactNode }) {
  const { currency, locale, timeZone } = await getMoneySettings();
  return (
    <MoneyProvider currency={currency} locale={locale} timeZone={timeZone}>
      {children}
    </MoneyProvider>
  );
}
