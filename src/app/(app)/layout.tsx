import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { RealtimeProvider } from '@/components/realtime/RealtimeProvider';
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
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { coupleId, user, profileCompleted } = await requireMembership();
  const to = profileRedirect(profileCompleted, 'app');
  if (to) redirect(to);
  return (
    <AppShell>
      {children}
      <RealtimeProvider coupleId={coupleId} userId={user.id} />
    </AppShell>
  );
}
