'use client';

import { useActionState, useRef, useState } from 'react';
import { Field, FormError } from '@/components/ui/Field';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { appConfirm } from '@/lib/dialogs';
import { fieldErrors, formToObject, profileSchema } from '@/lib/validation';
import { completeProfileAction } from './actions';

type ProfileField = 'displayName' | 'income';

/**
 * Perfil obligatorio. Sin valores por defecto ni cifras de ejemplo. Validacion zod en cliente (UX) y
 * SIEMPRE en servidor. Un ingreso de 0 es valido pero pide confirmacion (SweetAlert2).
 */
export function ProfileForm({
  initialValues,
  returning = false,
}: {
  /** Reingreso (1100): nombre e ingreso que la fila reactivada ya tenia. */
  initialValues?: { displayName: string; income: string };
  returning?: boolean;
}) {
  const [state, action] = useActionState<ActionState<ProfileField>, FormData>(completeProfileAction, {});
  const [clientErrors, setClientErrors] = useState<Partial<Record<ProfileField, string>>>({});
  const confirmed = useRef(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    // Segundo envio (tras validar y confirmar): dejar que React ejecute la Server Action.
    if (confirmed.current) {
      confirmed.current = false;
      return;
    }
    event.preventDefault();
    const form = event.currentTarget;
    const parsed = profileSchema.safeParse(formToObject(new FormData(form)));
    if (!parsed.success) {
      setClientErrors(fieldErrors<ProfileField>(parsed.error));
      return;
    }
    setClientErrors({});
    if (parsed.data.income === 0) {
      const ok = await appConfirm('¿Seguro que tu ingreso es RD$ 0?', 'Puedes cambiarlo después en Presupuesto.', {
        confirmText: 'Sí, es RD$ 0',
        cancelText: 'Revisar',
      });
      if (!ok) return;
    }
    confirmed.current = true;
    form.requestSubmit();
  };

  const errors = { ...state.fieldErrors, ...clientErrors };

  return (
    <form action={action} onSubmit={onSubmit} className="card grid gap-4" noValidate aria-labelledby="h-perfil">
      <h2 id="h-perfil">Tu perfil</h2>
      <FormError message={state.error} />
      <Field
        id="displayName"
        name="displayName"
        label="¿Cómo te llamamos?"
        placeholder="Escribe tu nombre"
        maxLength={60}
        autoComplete="given-name"
        required
        defaultValue={state.values?.displayName ?? initialValues?.displayName}
        error={errors.displayName}
      />
      <Field
        id="income"
        name="income"
        label="Tu ingreso mensual (RD$)"
        inputMode="decimal"
        autoComplete="off"
        placeholder="Escribe tu ingreso"
        required
        defaultValue={state.values?.income ?? initialValues?.income}
        hint={
          returning
            ? 'Obligatorio. Es el que tenías; si lo cambias, los meses anteriores no se alteran.'
            : 'Obligatorio. La suma de los dos ingresos es el total disponible del mes.'
        }
        error={errors.income}
      />
      <SubmitButton pendingText="Guardando...">Guardar y continuar</SubmitButton>
    </form>
  );
}
