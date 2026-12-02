'use client';

import { CircleAlert } from 'lucide-react';

/** Error de carga (red o servidor): mensaje en espanol sin detalles internos + reintentar. */
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="grid gap-3 px-4 pt-8">
      <div className="form-error" role="alert">
        <CircleAlert size={20} className="mt-0.5 flex-none text-danger" aria-hidden="true" />
        <span>No pudimos cargar esta pantalla. Revisa tu conexión e intenta de nuevo.</span>
      </div>
      <button type="button" className="btn btn-primary" onClick={reset}>
        Reintentar
      </button>
    </main>
  );
}
