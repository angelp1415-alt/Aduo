'use client';

import { useId, useState } from 'react';
import { CircleAlert, LoaderCircle } from 'lucide-react';
import { useMoney } from '@/components/money/MoneyProvider';
import { usePersonal } from '@/components/personal/PersonalProvider';
import { FormError } from '@/components/ui/Field';
import { Select } from '@/components/ui/Select';
import { Sheet } from '@/components/ui/Sheet';
import type { ExpenseItem } from '@/lib/expenses';
import { memberLabel } from '@/lib/profile';
import { EXPENSE_MIN_DATE } from '@/lib/validation';
import { updateExpenseAction, type ExpenseField } from './actions';
import type { ListCategory, ListMember } from './ExpenseList';

/** Hoja "Editar gasto". El servidor revalida todo (zod + pertenencia a la pareja). */
export function EditExpenseSheet({
  expense,
  members,
  categories,
  today,
  onClose,
  onSaved,
}: {
  expense: ExpenseItem;
  members: ListMember[];
  categories: ListCategory[];
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const ids = useId();
  const money = useMoney();
  const personal = usePersonal();
  const [amount, setAmount] = useState(money.input(expense.amountCents));
  const [categoryId, setCategoryId] = useState(expense.categoryId);
  const [paidBy, setPaidBy] = useState(expense.paidBy);
  const [spentOn, setSpentOn] = useState(expense.spentOn);
  const [note, setNote] = useState(expense.note ?? '');
  const [errors, setErrors] = useState<Partial<Record<ExpenseField | 'form', string>>>({});
  const [saving, setSaving] = useState(false);

  // Pagadores: solo los activos; si el gasto ya tiene un pagador que salio, se muestra seleccionado y deshabilitado
  // (se conserva, pero no se puede elegir a otro que haya salido).
  const payers = members.filter((m) => !m.left || m.userId === expense.paidBy);

  // Se ofrecen las activas + la actual (aunque ya este desactivada).
  const options = categories
    .filter((c) => c.isActive || c.id === expense.categoryId)
    .map((c) => ({ value: c.id, label: c.name }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const parsed = money.parse(amount);
    if (!parsed.ok || parsed.cents <= 0) {
      setErrors({ amount: parsed.ok ? 'Ingresa un monto mayor a 0' : parsed.error });
      return;
    }
    setSaving(true);
    setErrors({});
    let result;
    try {
      result = await updateExpenseAction({ id: expense.id, amount, categoryId, paidBy, spentOn, note });
    } catch {
      result = { error: 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.' };
    }
    setSaving(false);
    if (result.ok) onSaved();
    else setErrors({ ...result.fieldErrors, form: result.error });
  }

  return (
    <Sheet open onClose={onClose} title="Editar gasto">
      <form onSubmit={(e) => void submit(e)} noValidate className="grid gap-4 pb-2">
        <FormError message={errors.form} />

        <div>
          <label className="label" htmlFor={`${ids}-monto`}>
            Monto ({money.symbol})
          </label>
          <input
            id={`${ids}-monto`}
            className="input"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={errors.amount ? `${ids}-monto-err` : undefined}
          />
          {errors.amount ? (
            <p id={`${ids}-monto-err`} className="field-error">
              <CircleAlert size={16} aria-hidden="true" />
              {errors.amount}
            </p>
          ) : null}
        </div>

        <Select
          id={`${ids}-cat`}
          name="categoryId"
          label="Categoría"
          searchable
          value={categoryId}
          options={options}
          onChange={setCategoryId}
          error={errors.categoryId}
        />

        {personal ? null : (
        <div>
          <div className="label" id={`${ids}-q`}>
            Quién pagó
          </div>
          <div className="seg" role="group" aria-labelledby={`${ids}-q`}>
            {payers.map((m) => (
              <button
                key={m.userId}
                type="button"
                aria-pressed={paidBy === m.userId}
                disabled={m.left}
                className="disabled:cursor-not-allowed disabled:opacity-70"
                onClick={() => setPaidBy(m.userId)}
              >
                {memberLabel(m.name, m.left)}
              </button>
            ))}
          </div>
          {errors.paidBy ? <p className="field-error">{errors.paidBy}</p> : null}
        </div>
        )}

        <div>
          <label className="label" htmlFor={`${ids}-fecha`}>
            Fecha
          </label>
          <input
            id={`${ids}-fecha`}
            type="date"
            className="input"
            min={EXPENSE_MIN_DATE}
            max={today}
            value={spentOn}
            onChange={(e) => setSpentOn(e.target.value)}
            aria-invalid={errors.spentOn ? true : undefined}
            aria-describedby={errors.spentOn ? `${ids}-fecha-err` : undefined}
          />
          {errors.spentOn ? (
            <p id={`${ids}-fecha-err`} className="field-error">
              <CircleAlert size={16} aria-hidden="true" />
              {errors.spentOn}
            </p>
          ) : null}
        </div>

        <div>
          <label className="label" htmlFor={`${ids}-nota`}>
            Nota (opcional)
          </label>
          <input
            id={`${ids}-nota`}
            className="input"
            maxLength={500}
            autoComplete="off"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {errors.note ? <p className="field-error">{errors.note}</p> : null}
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving} aria-busy={saving}>
          {saving ? (
            <>
              <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
              Guardando...
            </>
          ) : (
            'Guardar cambios'
          )}
        </button>
      </form>
    </Sheet>
  );
}
