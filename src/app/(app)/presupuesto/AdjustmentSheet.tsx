'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useMoney } from '@/components/money/MoneyProvider';
import { Field, FormError } from '@/components/ui/Field';
import { Select, type SelectOption } from '@/components/ui/Select';
import { Sheet } from '@/components/ui/Sheet';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { appConfirm, appToast } from '@/lib/dialogs';
import type { AdjustmentKind } from '@/lib/income';
import { INCOME_LABEL_MAX, INCOME_NOTE_MAX, incomeAdjustmentSchema } from '@/lib/validation';
import { createIncomeAdjustmentAction, updateIncomeAdjustmentAction, type AdjustmentField } from './actions';

export interface AdjustmentTarget {
  /** Presente solo al editar. */
  id?: string;
  kind: AdjustmentKind;
  amountCents: number;
  label: string;
  note: string | null;
}

const KIND_OPTIONS: SelectOption[] = [
  { value: 'sumar', label: 'Sumar (ingreso extra)' },
  { value: 'restar', label: 'Restar (descuento o menos ingreso)' },
  { value: 'reemplazar', label: 'Reemplazar (otro ingreso base este mes)' },
];

/** `zero` = 0 en la moneda de la pareja ("RD$ 0", "0 €"). */
const kindHint = (kind: AdjustmentKind, zero: string): string =>
  ({
    sumar: 'Se suma a tu ingreso de este mes.',
    restar: `Se resta de tu ingreso de este mes. El ingreso del mes nunca baja de ${zero}.`,
    reemplazar: 'Tu ingreso base de este mes pasa a ser este monto. Solo puede haber uno por mes.',
  })[kind];

/** Hoja para crear/editar MI ajuste de ingreso de un mes. El miembro lo pone el servidor (sesion). */
export function AdjustmentSheet({
  month,
  monthLabel,
  isPast,
  target,
  onClose,
}: {
  /** YYYY-MM-01 */
  month: string;
  monthLabel: string;
  isPast: boolean;
  target: AdjustmentTarget | null;
  onClose: () => void;
}) {
  const money = useMoney();
  const editing = Boolean(target?.id);
  const [state, action] = useActionState<ActionState<AdjustmentField>, FormData>(
    editing ? updateIncomeAdjustmentAction : createIncomeAdjustmentAction,
    {},
  );
  const [kind, setKind] = useState<AdjustmentKind>(target?.kind ?? 'sumar');
  const [clientErrors, setClientErrors] = useState<Partial<Record<AdjustmentField, string>>>({});
  const confirmedRef = useRef(false);

  useEffect(() => {
    if (state.ok) {
      onClose();
      void appToast(state.message ?? 'Guardado');
    }
    // Solo reaccionar a un nuevo resultado de la accion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const validate = (form: HTMLFormElement): boolean => {
    const result = incomeAdjustmentSchema(money).safeParse(Object.fromEntries(new FormData(form).entries()));
    if (result.success) {
      setClientErrors({});
      return true;
    }
    const errs: Partial<Record<AdjustmentField, string>> = {};
    for (const issue of result.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string' && !(key in errs)) errs[key as AdjustmentField] = issue.message;
    }
    setClientErrors(errs);
    return false;
  };

  const errors = { ...state.fieldErrors, ...clientErrors };

  return (
    <Sheet open onClose={onClose} title={editing ? 'Editar ajuste' : 'Nuevo ajuste de ingreso'}>
      <form
        action={action}
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          const form = e.currentTarget;
          if (!validate(form)) {
            e.preventDefault();
            return;
          }
          // Mes pasado: se permite, pero con aviso (una sola vez por envio).
          if (isPast && !confirmedRef.current) {
            e.preventDefault();
            void appConfirm(
              `Estás editando ${monthLabel}`,
              'Es un mes que ya pasó. Cambiar sus ingresos cambia también el sobrante y los totales de ese mes. ¿Quieres continuar?',
              { confirmText: 'Sí, continuar', cancelText: 'Cancelar' },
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
        {target?.id ? <input type="hidden" name="id" value={target.id} /> : null}
        <input type="hidden" name="month" value={month} />
        <p className="text-[13px] font-semibold text-muted">Mes: {monthLabel}</p>
        <Select
          id="adj-kind"
          name="kind"
          label="Tipo de ajuste"
          options={KIND_OPTIONS}
          value={kind}
          onChange={(v) => setKind(v === 'restar' ? 'restar' : v === 'reemplazar' ? 'reemplazar' : 'sumar')}
          error={errors.kind}
        />
        <p className="-mt-2 text-[13px] font-semibold text-muted">{kindHint(kind, money.format(0))}</p>
        <Field
          id="adj-label"
          name="label"
          label="Nombre del ajuste"
          placeholder="Escribe un nombre"
          maxLength={INCOME_LABEL_MAX}
          autoComplete="off"
          required
          defaultValue={target?.label}
          error={errors.label}
        />
        <Field
          id="adj-amount"
          name="amount"
          label={`Monto (${money.symbol})`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          defaultValue={target ? money.input(target.amountCents) : undefined}
          hint="Escribe el monto sin signo; el tipo de ajuste define si suma o resta."
          error={errors.amount}
        />
        <Field
          id="adj-note"
          name="note"
          label="Nota (opcional)"
          maxLength={INCOME_NOTE_MAX}
          autoComplete="off"
          defaultValue={target?.note ?? undefined}
          error={errors.note}
        />
        <SubmitButton>{editing ? 'Guardar cambios' : 'Agregar ajuste'}</SubmitButton>
      </form>
    </Sheet>
  );
}
