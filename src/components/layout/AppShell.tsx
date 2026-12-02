import { BottomNav } from './BottomNav';

/**
 * Esqueleto de toda pantalla con navegacion: skip-link, columna movil (max 430px),
 * espacio inferior para la tab bar + safe-area, y la tab bar fija.
 */
export function AppShell({ children, nav = true }: { children: React.ReactNode; nav?: boolean }) {
  return (
    <>
      <a className="skip-link" href="#main">
        Saltar al contenido
      </a>
      <div
        className="mx-auto min-h-dvh w-full max-w-app"
        style={{ paddingBottom: nav ? 'calc(96px + env(safe-area-inset-bottom))' : 'env(safe-area-inset-bottom)' }}
      >
        {children}
      </div>
      {nav ? <BottomNav /> : null}
    </>
  );
}
