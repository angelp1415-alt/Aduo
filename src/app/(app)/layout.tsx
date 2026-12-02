import { AppShell } from '@/components/layout/AppShell';
import { requireMembership } from '@/lib/session';

/**
 * Layout de la app autenticada. El proxy ya exige sesion; aqui ademas se exige pareja
 * (sin pareja -> /onboarding). Toda pagina dentro de (app) puede usar requireMembership()
 * sin costo extra: esta cacheado por request.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireMembership();
  return <AppShell>{children}</AppShell>;
}
