/** Cabecera sticky con safe-area superior. Una sola h1 por pantalla. */
export function PageHeader({ title, actions, subtitle }: { title: string; actions?: React.ReactNode; subtitle?: React.ReactNode }) {
  return (
    <header
      className="sticky top-0 z-header flex items-center justify-between gap-2 bg-bg px-4 pb-2"
      style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}
    >
      <div className="min-w-0">
        <h1 className="truncate">{title}</h1>
        {subtitle ? <p className="text-[13px] font-semibold text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-none items-center gap-1">{actions}</div> : null}
    </header>
  );
}

/** Contenedor principal con gutter de 16px y separacion de 12px entre tarjetas. */
export function PageMain({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" className="grid gap-3 px-4 pt-1">
      {children}
    </main>
  );
}
