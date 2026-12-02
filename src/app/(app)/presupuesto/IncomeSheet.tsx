'use client';

import { useActionState, useEffect } from 'react';
import { Field, FormError } from '@/components/ui/Field';
import { Sheet } from '@/components/ui/Sheet';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { appToast } from '@/lib/dialogs';
import { formatInput } from '@/lib/money';
import { updateMyIncomeAction, type IncomeField } from './actions';

export function IncomeSheet({
  open,
  onClose,
  displayName,
  incomeCents,
}: {
  open: boolean;
  onClose: () => void;
  displayName: string;
  incomeCents: number;
}) {
  const [state, action] = useActionState<ActionState<IncomeField>, FormData>(updateMyIncomeAction, {});

  useEffect(() => {
    if (state.ok) {
      onClose();
      void appToast(state.message ?? 'Guardado');
    }
    // Solo reaccionar a un nuevo resultado de la accion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <Sheet open={open} onClose={onClose} title="Tu ingreso">
      <form action={action} className="grid gap-4" noValidate>
        <FormError message={state.error} />
        <Field
          id="income-name"
          name="displayName"
          label="Tu nombre"
          maxLength={60}
          required
          defaultValue={displayName}
          error={state.fieldErrors?.displayName}
        />
        <Field
          id="income-amount"
          name="income"
          label="Ingreso mensual (RD$)"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={formatInput(incomeCents)}
          error={state.fieldErrors?.income}
        />
        <SubmitButton>Guardar</SubmitButton>
      </form>
    </Sheet>
  );
}
