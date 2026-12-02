'use client';

import { useFormStatus } from 'react-dom';
import { LoaderCircle } from 'lucide-react';

/** Boton de envio: deshabilitado + spinner + "Guardando..." mientras corre la Server Action. */
export function SubmitButton({
  children,
  pendingText = 'Guardando...',
  variant = 'primary',
  disabled = false,
}: {
  children: React.ReactNode;
  pendingText?: string;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`btn btn-${variant}`} disabled={pending || disabled} aria-busy={pending}>
      {pending ? (
        <>
          <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
          {pendingText}
        </>
      ) : (
        children
      )}
    </button>
  );
}
