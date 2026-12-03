import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { MoneyProvider } from '@/components/money/MoneyProvider';
import { PersonalProvider } from '@/components/personal/PersonalProvider';
import { RealtimeProvider } from '@/components/realtime/RealtimeProvider';
import { getMoneySettings } from '@/lib/money-server';
import { profileRedirect } from '@/lib/profile';
import { requireMembership } from '@/lib/session';

/**
 * Layout de la app autenticada. El proxy ya exige sesion; aqui ademas se exige pareja
 * (sin pareja -> /onboarding) y perfil completo (profile_completed = false -> /onboarding/perfil, 0900).
 * La ruta de perfil esta FUERA de (app), asi que el gate no puede crear un bucle, y el cierre de sesion
 * sigue disponible alli. Toda pagina dentro de (app) puede usar requireMembership() sin costo extra:
 * esta cacheado por request.
 * El tiempo real recibe coupleId/userId de la sesion validada en servidor (nunca de URL ni localStorage);
 * como el gate redirige antes de renderizar, no se monta mientras el perfil esta pendiente.
 * MoneyProvider (1500): moneda y zona de la pareja (sesion) + locale de la peticion (Accept-Language), para que
 * todo componente cliente formatee igual que el servidor.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { coupleId, user, profileCompleted, isPersonal } = await requireMembership();
  const to = profileRedirect(profileCompleted, 'app');
  if (to) redirect(to);
  const { currency, locale, timeZone } = await getMoneySettings();
  return (
    <MoneyProvider currency={currency} locale={locale} timeZone={timeZone}>
      <PersonalProvider isPersonal={isPersonal}>
        <AppShell>
          {children}
          <RealtimeProvider coupleId={coupleId} userId={user.id} />
        </AppShell>
      </PersonalProvider>
    </MoneyProvider>
  );
}
