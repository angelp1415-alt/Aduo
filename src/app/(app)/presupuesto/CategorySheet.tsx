'use client';

import { useMoney } from '@/components/money/MoneyProvider';
import { usePersonal } from '@/components/personal/PersonalProvider';
import { useActionState, useEffect, useState, useTransition } from 'react';
import { CalendarRange, Trash2 } from 'lucide-react';
import { Field, FormError } from '@/components/ui/Field';
import { Select, type SelectOption } from '@/components/ui/Select';
import { Sheet } from '@/components/ui/Sheet';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { Toggle } from '@/components/ui/Toggle';
import type { ActionState } from '@/lib/action-state';
import { monthlyAmount, type BudgetCategory, type Frequency } from '@/lib/budget';
import { appAlert, appConfirm, appToast } from '@/lib/dialogs';
import { categorySchema } from '@/lib/validation';
import {
  createCategoryAction,
  deleteCategoryAction,
  updateCategoryAction,
  type CategoryField,
} from './actions';

export type CategorySheetTarget =
  | { mode: 'edit'; category: BudgetCategory }
  | { mode: 'create'; groupId: string };

const FREQUENCY_OPTIONS: SelectOption[] = [
  { value: 'mensual', label: 'Mensual' },
  { value: 'anual', label: 'Anual prorrateado (÷ 12)' },
];

export function CategorySheet({
  target,
  groups,
  onClose,
}: {
  target: CategorySheetTarget;
  groups: SelectOption[];
  onClose: () => void;
}) {
  const money = useMoney();
  const personal = usePersonal();
  const editing = target.mode === 'edit' ? target.category : null;
  const [state, action] = useActionState<ActionState<CategoryField>, FormData>(
    editing ? updateCategoryAction : createCategoryAction,
    {},
  );
  const [frequency, setFrequency] = useState<Frequency>(editing?.frequency ?? 'mensual');
  const [amount, setAmount] = useState(editing ? money.input(editing.plannedCents) : '');
  const [clientErrors, setClientErrors] = useState<Partial<Record<CategoryField, string>>>({});
  const [deleting, startDelete] = useTransition();

  useEffect(() => {
    if (state.ok) {
      onClose();
      void appToast(state.message ?? 'Guardado');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const parsedAmount = money.parse(amount);
  const annualHint =
    frequency === 'anual' && parsedAmount.ok && parsedAmount.cents > 0
      ? `${money.format(parsedAmount.cents)} al año = ${money.format(monthlyAmount(parsedAmount.cents, 'anual'))} por mes`
      : undefined;

  /** Validacion en cliente al enviar (el servidor revalida igual). */
  const validate = (form: HTMLFormElement): boolean => {
    const data = Object.fromEntries(new FormData(form).entries());
    const result = categorySchema(money).safeParse(data);
    if (result.success) {
      setClientErrors({});
      return true;
    }
    const errs: Partial<Record<CategoryField, string>> = {};
    for (const issue of result.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string' && !(key in errs)) errs[key as CategoryField] = issue.message;
    }
    setClientErrors(errs);
    return false;
  };

  const errors = { ...state.fieldErrors, ...clientErrors };

  const onDelete = async () => {
    if (!editing) return;
    const ok = await appConfirm(`¿Borrar ${editing.name}?`, 'Se conservarán tus gastos anteriores.', { danger: true });
    if (!ok) return;
    startDelete(async () => {
      const res = await deleteCategoryAction(editing.id);
      if (res.ok) {
        onClose();
        await appToast(res.message ?? 'Eliminada');
      } else {
        await appAlert('No se pudo borrar', res.error ?? 'Intenta de nuevo.', 'danger');
      }
    });
  };

  return (
    <Sheet open onClose={onClose} title={editing ? 'Editar categoría' : 'Nueva categoría'}>
      <form
        action={action}
        className="grid gap-4"
        noValidate
        onSubmit={(e) => {
          if (!validate(e.currentTarget)) e.preventDefault();
        }}
      >
        <FormError message={state.error} />
        {editing ? (
          <>
            <input type="hidden" name="id" value={editing.id} />
            {/* Valor con que se abrio: la accion solo escribe is_shared si la persona lo cambio aqui. */}
            <input type="hidden" name="isSharedPrev" value={editing.isShared === true ? 'true' : 'false'} />
          </>
        ) : (
          <Select
            id="cat-group"
            name="groupId"
            label="Grupo"
            options={groups}
            value={target.mode === 'create' ? target.groupId : ''}
            error={errors.groupId}
          />
        )}
        <Field
          id="cat-name"
          name="name"
          label="Nombre"
          maxLength={60}
          required
          defaultValue={editing?.name}
          error={errors.name}
        />
        <Field
          id="cat-amount"
          name="planned"
          label={frequency === 'anual' ? `Monto anual (${money.symbol})` : `Monto mensual (${money.symbol})`}
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          hint={
            annualHint ? (
              <span className="inline-flex items-center gap-1">
                <CalendarRange size={16} aria-hidden="true" />
                {annualHint}
              </span>
            ) : undefined
          }
          error={errors.planned}
        />
        <Select
          id="cat-frequency"
          name="frequency"
          label="Periodicidad"
          options={FREQUENCY_OPTIONS}
          value={frequency}
          onChange={(v) => setFrequency(v === 'anual' ? 'anual' : 'mensual')}
          error={errors.frequency}
        />
        {personal ? null : (
        <Toggle
          id="cat-shared"
          name="isShared"
          label="Compartida"
          defaultChecked={editing?.isShared === true}
          hint="Gasto que pagan entre los dos y se reparte. Aplica a todos los meses, también los pasados: no es histórico."
        />
        )}
        <SubmitButton>{editing ? 'Guardar cambios' : 'Agregar categoría'}</SubmitButton>
        {editing ? (
          <button type="button" className="btn btn-ghost text-danger" onClick={onDelete} disabled={deleting}>
            <Trash2 size={20} aria-hidden="true" />
            {deleting ? 'Borrando...' : 'Borrar categoría'}
          </button>
        ) : null}
      </form>
    </Sheet>
  );
}
