'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pause, Pencil, Plus, Repeat, Trash2 } from 'lucide-react';
import { useMoney } from '@/components/money/MoneyProvider';
import { usePersonal } from '@/components/personal/PersonalProvider';
import { Field } from '@/components/ui/Field';
import { Select, type SelectOption } from '@/components/ui/Select';
import { Sheet } from '@/components/ui/Sheet';
import { Toggle } from '@/components/ui/Toggle';
import { shortDate } from '@/lib/dates';
import { appAlert, appConfirm, appToast } from '@/lib/dialogs';
import { dayLabelOf } from '@/lib/recurring';
import {
  createRecurringAction,
  deleteRecurringAction,
  updateRecurringAction,
  type RecurringField,
  type RecurringResult,
} from './actions';
import type { RecurringView, UpcomingView } from './types';

export interface ManagerCategory {
  id: string;
  name: string;
  group: string;
}
export interface ManagerMember {
  userId: string;
  name: string;
  isMe: boolean;
}

const DAY_OPTIONS: SelectOption[] = Array.from({ length: 31 }, (_, i) => ({
  value: String(i + 1),
  label: i + 1 === 31 ? 'Día 31 (o el último del mes)' : `Día ${i + 1}`,
}));

/** Lista de gastos fijos + recordatorios de lo que viene + hoja para crear/editar. */
export function RecurringManager({
  rows,
  upcoming,
  categories,
  members,
}: {
  rows: RecurringView[];
  upcoming: UpcomingView[];
  categories: ManagerCategory[];
  members: ManagerMember[];
}) {
  const money = useMoney();
  const [sheet, setSheet] = useState<{ mode: 'create' } | { mode: 'edit'; row: RecurringView } | null>(null);

  return (
    <>
      {upcoming.length > 0 ? (
        <section className="card grid gap-2" aria-labelledby="h-proximos">
          <h2 id="h-proximos">Próximos días</h2>
          <ul className="grid gap-1 text-[15px]">
            {upcoming.map((u) => (
              <li key={`${u.recurringId}|${u.dueDate}`} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">
                  {u.note || u.categoryName} · {shortDate(u.dueDate)}
                </span>
                <span className="flex-none font-bold">{money.format(u.amountCents)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="grid gap-3" aria-labelledby="h-fijos">
        <div className="flex items-center justify-between gap-2">
          <h2 id="h-fijos">Mis gastos fijos</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSheet({ mode: 'create' })}>
            <Plus size={18} aria-hidden="true" />
            Agregar
          </button>
        </div>
        {rows.length === 0 ? (
          <div className="card grid justify-items-center gap-2 py-8 text-center">
            <Repeat size={40} className="text-accent" aria-hidden="true" />
            <p className="font-bold">Aún no tienes gastos fijos.</p>
            <p className="text-muted">Agrega la renta, la luz o el colegio una vez, y Aduo te recuerda confirmarlos cada mes.</p>
          </div>
        ) : (
          <ul className="grid gap-2">
            {rows.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="card flex w-full items-center gap-3 text-left"
                  onClick={() => setSheet({ mode: 'edit', row: r })}
                  aria-label={`Editar ${r.note || r.categoryName}`}
                >
                  <span className="icon-box" aria-hidden="true">
                    {r.isActive ? <Repeat size={24} /> : <Pause size={24} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate">{r.note || r.categoryName}</strong>
                    <span className="text-[13px] font-semibold text-muted">
                      {r.categoryName} · {dayLabelOf(r.dayOfMonth)}
                      {r.isActive ? '' : ' · En pausa'}
                    </span>
                  </span>
                  <strong className="flex-none">{money.format(r.amountCents)}</strong>
                  <Pencil size={18} className="flex-none text-muted" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {sheet ? (
        <RecurringSheet
          key={sheet.mode === 'edit' ? sheet.row.id : 'new'}
          target={sheet}
          categories={categories}
          members={members}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
}

function RecurringSheet({
  target,
  categories,
  members,
  onClose,
}: {
  target: { mode: 'create' } | { mode: 'edit'; row: RecurringView };
  categories: ManagerCategory[];
  members: ManagerMember[];
  onClose: () => void;
}) {
  const router = useRouter();
  const money = useMoney();
  const personal = usePersonal();
  const row = target.mode === 'edit' ? target.row : null;

  const [categoryId, setCategoryId] = useState(row?.categoryId ?? '');
  const [amount, setAmount] = useState(row ? money.input(row.amountCents) : '');
  const [day, setDay] = useState(String(row?.dayOfMonth ?? 1));
  const [paidBy, setPaidBy] = useState(row?.paidBy ?? members.find((m) => m.isMe)?.userId ?? members[0]?.userId ?? '');
  const [note, setNote] = useState(row?.note ?? '');
  const [active, setActive] = useState(row?.isActive ?? true);
  const [errors, setErrors] = useState<Partial<Record<RecurringField | 'form', string>>>({});
  const [saving, setSaving] = useState(false);

  const categoryOptions = useMemo<SelectOption[]>(
    () => [{ value: '', label: 'Elige la categoría' }, ...categories.map((c) => ({ value: c.id, label: c.name, group: c.group }))],
    [categories],
  );

  const finish = (result: RecurringResult, message: string) => {
    if (result.ok) {
      void appToast(message);
      router.refresh();
      onClose();
      return;
    }
    setErrors({ ...result.fieldErrors, form: result.error });
  };

  async function save() {
    if (saving) return;
    const next: typeof errors = {};
    if (!categoryId) next.categoryId = 'Elige una categoría';
    if (!amount.trim()) next.amount = 'Escribe el monto';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setSaving(true);
    try {
      const input = { amount, categoryId, paidBy, dayOfMonth: Number(day), note };
      const result = row
        ? await updateRecurringAction({ ...input, id: row.id, isActive: active })
        : await createRecurringAction(input);
      finish(result, row ? 'Cambios guardados' : 'Gasto fijo creado');
    } catch {
      setErrors({ form: 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.' });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!row || saving) return;
    const ok = await appConfirm('¿Borrar este gasto fijo?', 'Dejará de recordarse. Los gastos que ya registraste no se borran.', {
      confirmText: 'Sí, borrar',
      cancelText: 'Cancelar',
    });
    if (!ok) return;
    setSaving(true);
    try {
      const result = await deleteRecurringAction(row.id);
      if (result.ok) finish(result, 'Gasto fijo borrado');
      else await appAlert('No se pudo borrar', result.error ?? 'Inténtalo de nuevo.', 'danger');
    } catch {
      await appAlert('No se pudo borrar', 'Revisa tu conexión e intenta de nuevo.', 'danger');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open onClose={onClose} title={row ? 'Editar gasto fijo' : 'Nuevo gasto fijo'}>
      <form
        className="grid gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {errors.form ? (
          <p className="form-error" role="alert">
            {errors.form}
          </p>
        ) : null}
        <Select
          id="rec-categoria"
          name="categoryId"
          label="Categoría"
          options={categoryOptions}
          value={categoryId}
          onChange={setCategoryId}
          searchable
          error={errors.categoryId}
        />
        <Field
          id="rec-monto"
          name="amount"
          label={`Monto (${money.symbol})`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={errors.amount}
        />
        <Select
          id="rec-dia"
          name="dayOfMonth"
          label="Día del mes"
          options={DAY_OPTIONS}
          value={day}
          onChange={setDay}
          error={errors.dayOfMonth}
        />
        {personal || members.length < 2 ? null : (
          <div>
            <div className="label" id="rec-quien">
              Quién paga
            </div>
            <div className="seg" role="group" aria-labelledby="rec-quien">
              {members.map((m) => (
                <button key={m.userId} type="button" aria-pressed={paidBy === m.userId} onClick={() => setPaidBy(m.userId)}>
                  {m.name}
                  {m.isMe ? <span className="sr-only"> (tú)</span> : null}
                </button>
              ))}
            </div>
            {errors.paidBy ? <p className="field-error">{errors.paidBy}</p> : null}
          </div>
        )}
        <Field
          id="rec-nota"
          name="note"
          label="Nombre o nota (opcional)"
          placeholder="Ej. Renta del apartamento"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          error={errors.note}
        />
        {row ? <Toggle id="rec-activo" label="Activo" hint="Si lo pausas, deja de recordarse." checked={active} onChange={setActive} /> : null}
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {row ? 'Guardar cambios' : 'Crear gasto fijo'}
        </button>
        {row ? (
          <button type="button" className="btn btn-ghost text-danger" onClick={() => void remove()} disabled={saving}>
            <Trash2 size={20} aria-hidden="true" />
            Borrar gasto fijo
          </button>
        ) : null}
      </form>
    </Sheet>
  );
}
