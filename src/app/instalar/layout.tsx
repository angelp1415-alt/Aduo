import { AppShell } from '@/components/layout/AppShell';

/** Publica (sirve antes de crear cuenta), pero con la misma navegacion que la app. */
export default function InstallLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
