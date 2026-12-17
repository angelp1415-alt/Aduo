'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCcw } from 'lucide-react';
import { Field } from '@/components/ui/Field';
import { Sheet } from '@/components/ui/Sheet';
import { appToast } from '@/lib/dialogs';
import { isResetConfirmation, RESET_CONFIRM_WORD } from '@/lib/reset-space';
import { resetMySpaceAction } from './reset-actions';

/** "Empezar de cero": confirmacion escrita antes de borrar. Solo se muestra cuando la persona esta sola. */
export function ResetSpace({ partnerLeft }: { partnerLeft: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = isResetConfirmation(text);

  async function run() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await resetMySpaceAction(text);
      if (result.ok) {
        setOpen(false);
        setText('');
        void appToast('Listo: empiezas de cero');
        router.push('/');
        router.refresh();
      } else setError(result.error ?? 'No se pudo reiniciar. Inténtalo de nuevo.');
    } catch {
      setError('No se pudo reiniciar. Revisa tu conexión e intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="text-muted">
        {partnerLeft
          ? 'Tu pareja ya no está en Aduo. Si quieres, puedes borrar todo lo que había y empezar de nuevo, como si fuera la primera vez.'
          : 'Si quieres volver a empezar, puedes borrar todo y dejar tu perfil como nuevo.'}
      </p>
      <button type="button" className="btn btn-ghost justify-self-start text-danger" onClick={() => setOpen(true)}>
        <RotateCcw size={20} aria-hidden="true" />
        Empezar de cero
      </button>

      <Sheet open={open} onClose={() => !busy && setOpen(false)} title="Empezar de cero">
        <form
          className="grid gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <p className="font-bold">Se borrará todo, y no se puede deshacer:</p>
          <ul className="grid list-disc gap-1 pl-5 text-[15px]">
            <li>Todos los gastos y los gastos fijos.</li>
            <li>Las metas de ahorro y sus aportes.</li>
            <li>Tus ingresos y ajustes de cada mes.</li>
            <li>El presupuesto: las categorías vuelven a la plantilla, en cero.</li>
          </ul>
          <p className="text-muted">Se conservan tu cuenta, tu nombre y la moneda elegida.</p>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <Field
            id="reset-confirm"
            name="confirm"
            label={`Para confirmar, escribe ${RESET_CONFIRM_WORD}`}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
            {busy ? 'Borrando...' : 'Borrar todo y empezar de cero'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)} disabled={busy}>
            Cancelar
          </button>
        </form>
      </Sheet>
    </>
  );
}
