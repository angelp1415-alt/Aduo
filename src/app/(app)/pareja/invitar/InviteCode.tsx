'use client';

import { useActionState } from 'react';
import { Copy, KeyRound, Share } from 'lucide-react';
import { FormError } from '@/components/ui/Field';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { appToast } from '@/lib/dialogs';
import { createInvitationAction, type InvitationState } from './actions';

/** "ABCDE23456" -> "ABCDE-23456" (legible al dictarlo). */
function pretty(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

function formatExpiry(iso: string): string {
  return new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export function InviteCode() {
  const [state, action] = useActionState<InvitationState>(createInvitationAction, {});

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      await appToast('Código copiado');
    } catch {
      await appToast('No se pudo copiar; anótalo a mano', 'warning');
    }
  };

  const share = async (code: string) => {
    if (!navigator.share) return copy(code);
    try {
      await navigator.share({ title: 'Pareja', text: `Únete a nuestro presupuesto en Pareja con el código ${pretty(code)}` });
    } catch {
      // El usuario cancelo el dialogo de compartir.
    }
  };

  if (state.code && state.expiresAt) {
    const code = state.code;
    return (
      <section className="card grid gap-4" aria-labelledby="h-code">
        <h2 id="h-code">Tu código</h2>
        <p
          className="rounded-md bg-accent-soft py-4 text-center text-[32px] font-extrabold tracking-[0.15em] text-ink"
          aria-label={`Código: ${code.split('').join(' ')}`}
        >
          {pretty(code)}
        </p>
        <p className="text-[13px] font-semibold text-muted" role="status">
          Válido hasta el {formatExpiry(state.expiresAt)}. Solo se muestra esta vez: si lo pierdes, genera otro.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => copy(code)}>
            <Copy size={20} aria-hidden="true" />
            Copiar
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => share(code)}>
            <Share size={20} aria-hidden="true" />
            Compartir
          </button>
        </div>
      </section>
    );
  }

  return (
    <form action={action} className="card grid gap-4" aria-labelledby="h-gen">
      <div className="flex items-center gap-3">
        <span className="icon-box" aria-hidden="true">
          <KeyRound size={24} />
        </span>
        <h2 id="h-gen">Generar código de invitación</h2>
      </div>
      <p className="text-muted">
        Tu pareja crea su cuenta, elige &quot;Tengo un código&quot; y lo escribe. Dura 48 horas y sirve una sola vez.
      </p>
      <FormError message={state.error} />
      <SubmitButton pendingText="Generando...">Generar código</SubmitButton>
    </form>
  );
}
