'use client';

import { useRef, useState } from 'react';
import { LoaderCircle, LogOut } from 'lucide-react';
import { FormError } from '@/components/ui/Field';
import { appConfirm } from '@/lib/dialogs';
import { LEAVE_CONFIRM_TITLE, leaveConfirmText } from '@/lib/leave-couple';
import { REALTIME_RECONNECT_EVENT } from '@/lib/realtime/events';
import { createClient } from '@/lib/supabase/client';
import { leaveCoupleAction } from './actions';

/** redirect() de una Server Action llega al cliente como un error con digest NEXT_REDIRECT: no es un fallo. */
function isRedirect(e: unknown): boolean {
  const digest = typeof e === 'object' && e !== null ? (e as { digest?: unknown }).digest : undefined;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
}

/**
 * "Salir de la pareja": confirmacion fuerte (SweetAlert2, foco en Cancelar) -> cerrar el canal realtime ->
 * Server Action. La BD no puede cortar un canal ya abierto (G8): el cliente lo cierra ANTES de llamar a
 * leave_couple. Si la salida falla, se pide al RealtimeProvider que lo rehaga. `busy` + ref evitan el doble envio.
 */
export function LeaveCoupleButton({ activeMemberCount }: { activeMemberCount: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const busyRef = useRef(false);

  async function onLeave() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    let left = false;
    try {
      const ok = await appConfirm(LEAVE_CONFIRM_TITLE, leaveConfirmText(activeMemberCount), {
        danger: true,
        confirmText: 'Sí, salir de la pareja',
        cancelText: 'Cancelar',
      });
      if (!ok) return;

      try {
        await createClient().removeAllChannels();
      } catch {
        /* sin canal que cerrar: se sigue */
      }
      const result = await leaveCoupleAction();
      if (result && 'error' in result) {
        window.dispatchEvent(new Event(REALTIME_RECONNECT_EVENT));
        setError(result.error);
        return;
      }
      left = true; // la Server Action redirige a /onboarding; no se vuelve a habilitar el boton
    } catch (e) {
      if (isRedirect(e)) {
        left = true;
        return;
      }
      window.dispatchEvent(new Event(REALTIME_RECONNECT_EVENT));
      const message = 'No se pudo completar. Revisa tu conexión e intenta de nuevo.';
      setError(message);
    } finally {
      if (!left) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <div className="grid gap-3">
      <FormError message={error} />
      <button
        type="button"
        className="btn btn-secondary border-danger text-danger"
        onClick={() => void onLeave()}
        disabled={busy}
        aria-busy={busy}
      >
        {busy ? (
          <>
            <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
            Saliendo...
          </>
        ) : (
          <>
            <LogOut size={20} aria-hidden="true" />
            Salir de la pareja
          </>
        )}
      </button>
    </div>
  );
}
