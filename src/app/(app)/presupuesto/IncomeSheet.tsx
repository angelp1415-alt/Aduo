'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useMoney } from '@/components/money/MoneyProvider';
import { Field, FormError } from '@/components/ui/Field';
import { Sheet } from '@/components/ui/Sheet';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { appConfirm, appToast } from '@/lib/dialogs';
import { updateMyIncomeAction, type IncomeField } from './actions';

/**
 * Tu nombre e ingreso BASE (el que se repite cada mes). Si cambia el monto y hay meses pasados sin
 * 'reemplazar', se avisa: la app guarda primero el ingreso anterior como ajuste en esos meses para que no cambien.
 */
export function IncomeSheet({
  open,
  onClose,
  displayName,
  incomeCents,
  frozenMonthsCount,
}: {
  open: boolean;
  onClose: () => void;
  displayName: string;
  incomeCents: number;
  /** Cuantos meses pasados se congelarian (los calcula el servidor al renderizar; el servidor lo recalcula al guardar). */
  frozenMonthsCount: number;
}) {
  const money = useMoney();
  const [state, action] = useActionState<ActionState<IncomeField>, FormData>(updateMyIncomeAction, {});
  const confirmedRef = useRef(false);

  useEffect(() => {
    if (state.ok) {
      onClose();
      void appToast(state.message ?? 'Guardado');
    }
    // Solo reaccionar a un nuevo resultado de la accion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <Sheet open={open} onClose={onClose} title="Tu ingreso base">
      <form
        action={action}
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          const form = e.currentTarget;
          const raw = String(new FormData(form).get('income') ?? '');
          const parsed = raw.trim() === '' ? ({ ok: true, cents: 0 } as const) : money.parse(raw);
          const changed = parsed.ok && parsed.cents !== incomeCents;
          if (changed && frozenMonthsCount > 0 && !confirmedRef.current) {
            e.preventDefault();
            const months = frozenMonthsCount === 1 ? '1 mes anterior' : `${frozenMonthsCount} meses anteriores`;
            void appConfirm(
              'Tus meses pasados no van a cambiar',
              `Tu ingreso base pasa de ${money.format(incomeCents)} a ${money.format(parsed.ok ? parsed.cents : 0)}. ` +
                `Para que ${months} sigan igual, guardaremos ${money.format(incomeCents)} como un ajuste "Reemplazar" llamado "Ingreso base anterior" en ${frozenMonthsCount === 1 ? 'ese mes' : 'cada uno'}. ` +
                'Si no se puede guardar, tu ingreso no cambia.',
              { confirmText: 'Entendido, guardar', cancelText: 'Cancelar' },
            ).then((ok) => {
              if (!ok) return;
              confirmedRef.current = true;
              form.requestSubmit();
            });
            return;
          }
          confirmedRef.current = false;
        }}
      >
        <FormError message={state.error} />
        <Field
          id="income-name"
          name="displayName"
          label="Tu nombre"
          placeholder="Escribe tu nombre"
          maxLength={60}
          required
          defaultValue={displayName}
          error={state.fieldErrors?.displayName}
        />
        <Field
          id="income-amount"
          name="income"
          label={`Ingreso base mensual (${money.symbol})`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          defaultValue={incomeCents === 0 ? '' : money.input(incomeCents)}
          hint="Es lo que ganas normalmente cada mes. Para un mes puntual usa un ajuste."
          error={state.fieldErrors?.income}
        />
        <SubmitButton>Guardar</SubmitButton>
      </form>
    </Sheet>
  );
}
