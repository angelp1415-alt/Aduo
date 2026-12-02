import { Check, ShieldQuestion, X } from 'lucide-react';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { confirmJoinAction, declineJoinAction } from './actions';

/**
 * Confirmacion para quien ya tiene sesion y abre un enlace. No muestra datos de la pareja que invita ni
 * confirma si el codigo existe: solo pide una decision explicita. Cada boton es su propio <form> (POST de
 * Server Action). Botones de 52px (>= 44px de zona tactil) y texto con contraste AA via .btn.
 */
export function JoinConfirm() {
  return (
    <section aria-labelledby="join-confirm-title" className="grid gap-4">
      <div>
        <span className="icon-box mb-3 h-12 w-12" aria-hidden="true">
          <ShieldQuestion size={24} />
        </span>
        <h1 id="join-confirm-title">Te invitaron a unirte a una pareja</h1>
        <p className="text-muted">Si no esperabas esta invitación, no continúes.</p>
      </div>
      <div className="grid gap-2">
        <form action={confirmJoinAction} className="grid">
          <SubmitButton pendingText="Uniéndote...">
            <Check size={20} aria-hidden="true" />
            Sí, unirme
          </SubmitButton>
        </form>
        <form action={declineJoinAction} className="grid">
          <SubmitButton variant="secondary" pendingText="Un momento...">
            <X size={20} aria-hidden="true" />
            No, ahora no
          </SubmitButton>
        </form>
      </div>
    </section>
  );
}
