'use client';

import { useMoney } from '@/components/money/MoneyProvider';
import { usePersonal } from '@/components/personal/PersonalProvider';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { Money } from '@/components/ui/Money';
import { dayLabel } from '@/lib/dates';
import { appAlert, appConfirm, appToast } from '@/lib/dialogs';
import type { ExpenseItem } from '@/lib/expenses';
import type { Cents } from '@/lib/money';
import { memberLabel } from '@/lib/profile';
import { deleteExpenseAction } from './actions';
import { EditExpenseSheet } from './EditExpenseSheet';

export interface ListCategory {
  id: string;
  name: string;
  isActive: boolean;
}
export interface ListMember {
  userId: string;
  name: string;
  isMe: boolean;
  /** true si ya salio de la pareja (1100): se muestra como "(ya no está)" y no se ofrece como pagador nuevo. */
  left: boolean;
  /** Total del mes (sin filtros) pagado por esta persona. */
  monthCents: Cents;
}

export function ExpenseList({
  days,
  today,
  members,
  categories,
  monthTotalCents,
  filteredTotalCents,
  filteredCount,
  isFiltered,
  monthCount,
}: {
  days: { date: string; items: ExpenseItem[]; totalCents: Cents }[];
  today: string;
  members: ListMember[];
  categories: ListCategory[];
  monthTotalCents: Cents;
  filteredTotalCents: Cents;
  filteredCount: number;
  isFiltered: boolean;
  monthCount: number;
}) {
  const router = useRouter();
  const money = useMoney();
  const personal = usePersonal();
  const [editing, setEditing] = useState<ExpenseItem | null>(null);
  const [sheetKey, setSheetKey] = useState(0);
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? 'Categoría';
  const memberName = (id: string) => {
    const m = members.find((x) => x.userId === id);
    return m ? memberLabel(m.name, m.left) : 'Alguien';
  };

  async function remove(e: ExpenseItem) {
    const ok = await appConfirm(
      '¿Borrar este gasto?',
      `${catName(e.categoryId)} · ${money.format(e.amountCents, { decimals: 'auto' })}. Esta acción no se puede deshacer.`,
      { danger: true, confirmText: 'Borrar' },
    );
    if (!ok) return;
    const result = await deleteExpenseAction(e.id);
    if (result.ok) {
      void appToast('Gasto borrado');
      router.refresh();
    } else {
      await appAlert('No se pudo borrar', result.error ?? 'Intenta de nuevo.', 'danger');
    }
  }

  return (
    <>
      <section className="rounded-lg bg-accent-soft px-4 py-4" aria-labelledby="h-tot">
        <h2 id="h-tot" className="text-[13px] font-semibold text-muted">
          {isFiltered ? 'Total con los filtros' : 'Total del mes'}
        </h2>
        <p className="mt-1 text-3xl">
          <Money cents={isFiltered ? filteredTotalCents : monthTotalCents} />
        </p>
        <p className="text-[13px] font-semibold text-muted">
          {filteredCount} {filteredCount === 1 ? 'gasto' : 'gastos'}
          {isFiltered ? (
            <>
              {' · '}Mes completo <Money cents={monthTotalCents} className="font-bold" />
            </>
          ) : null}
        </p>
        {personal ? null : (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-semibold">
          {/* Quien salio solo aparece si tiene gastos este mes (para no sumar ruido). */}
          {members
            .filter((m) => !m.left || m.monthCents > 0)
            .map((m) => (
            <li key={m.userId}>
              {memberLabel(m.name, m.left)}: <Money cents={m.monthCents} className="font-bold" />
            </li>
          ))}
        </ul>
        )}
      </section>

      {monthCount === 0 ? (
        <div className="card grid justify-items-center gap-2 py-8 text-center">
          <Receipt size={40} className="text-accent" aria-hidden="true" />
          <p className="font-bold">Aún no hay gastos este mes.</p>
          <p className="text-muted">Anota el primero; todo suma.</p>
          <Link href="/gastos/nuevo" className="btn btn-primary mt-2">
            <Plus size={24} aria-hidden="true" />
            Agregar gasto
          </Link>
        </div>
      ) : filteredCount === 0 ? (
        <div className="card text-center" role="status">
          <p className="font-bold">Ningún gasto coincide con los filtros.</p>
          <Link href="/gastos" className="btn btn-ghost mt-1">
            Quitar filtros
          </Link>
        </div>
      ) : (
        days.map((day) => (
          <section key={day.date} className="card" aria-labelledby={`d-${day.date}`}>
            <div className="flex items-baseline justify-between gap-2">
              <h2 id={`d-${day.date}`} className="text-[15px]">
                {dayLabel(day.date, today)}
              </h2>
              <Money cents={day.totalCents} className="text-[13px] font-bold text-muted" />
            </div>
            <ul className="mt-1 grid">
              {day.items.map((e) => (
                <li key={e.id} className="flex min-h-[60px] items-center gap-2 border-t border-border py-2 first:border-t-0">
                  <span className="icon-box" aria-hidden="true">
                    <CategoryIcon name={catName(e.categoryId)} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate">{catName(e.categoryId)}</strong>
                    <span className="block truncate text-[13px] font-semibold text-muted">
                      {memberName(e.paidBy)}
                      {e.note ? ` · ${e.note}` : ''}
                    </span>
                  </span>
                  <Money cents={e.amountCents} />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Editar gasto de ${catName(e.categoryId)}, ${money.format(e.amountCents)}`}
                    onClick={() => {
                      setSheetKey((k) => k + 1);
                      setEditing(e);
                    }}
                  >
                    <Pencil size={20} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn text-danger"
                    aria-label={`Borrar gasto de ${catName(e.categoryId)}, ${money.format(e.amountCents)}`}
                    onClick={() => void remove(e)}
                  >
                    <Trash2 size={20} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {editing ? (
        <EditExpenseSheet
          key={`edit-${sheetKey}`}
          expense={editing}
          members={members}
          categories={categories}
          today={today}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void appToast('Gasto actualizado');
            router.refresh();
          }}
        />
      ) : null}
    </>
  );
}
