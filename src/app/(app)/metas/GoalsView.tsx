'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, PartyPopper, Pause, PiggyBank, Plus, Target, Trash2, TriangleAlert } from 'lucide-react';
import { useMoney } from '@/components/money/MoneyProvider';
import { usePersonal } from '@/components/personal/PersonalProvider';
import { Field } from '@/components/ui/Field';
import { Sheet } from '@/components/ui/Sheet';
import { Toggle } from '@/components/ui/Toggle';
import { shortDate } from '@/lib/dates';
import { appAlert, appConfirm, appToast } from '@/lib/dialogs';
import { goalProgress, ymLabel } from '@/lib/goals';
import {
  addContributionAction,
  createGoalAction,
  deleteContributionAction,
  deleteGoalAction,
  updateGoalAction,
  type GoalField,
  type GoalResult,
} from './actions';
import type { GoalView } from './types';

type Errors = Partial<Record<GoalField | 'form', string>>;

/** Metas de ahorro: tarjetas con progreso, aportes, y hojas para crear/editar y aportar. */
export function GoalsView({ goals, today }: { goals: GoalView[]; today: string }) {
  const money = useMoney();
  const [editing, setEditing] = useState<GoalView | 'new' | null>(null);
  const [contributing, setContributing] = useState<GoalView | null>(null);

  const active = goals.filter((g) => !g.isPaused);
  const saved = goals.reduce((acc, g) => acc + g.contributedCents, 0);

  return (
    <>
      <section className="rounded-lg bg-accent-soft px-4 py-5" aria-labelledby="h-ahorro">
        <h2 id="h-ahorro" className="text-[13px] font-semibold text-muted">
          Ahorrado en tus metas
        </h2>
        <p className="mt-1 text-3xl font-extrabold leading-none">{money.format(saved)}</p>
        <p className="mt-2 text-[13px] font-semibold text-muted">
          {active.length === 0 ? 'Aún no tienes metas activas.' : `${active.length} ${active.length === 1 ? 'meta activa' : 'metas activas'}`}
        </p>
      </section>

      <div className="flex justify-end">
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
          <Plus size={20} aria-hidden="true" />
          Nueva meta
        </button>
      </div>

      {goals.length === 0 ? (
        <div className="card grid justify-items-center gap-2 py-8 text-center">
          <PiggyBank size={40} className="text-accent" aria-hidden="true" />
          <p className="font-bold">Empieza con una meta pequeña y constante.</p>
          <p className="text-muted">Un viaje, un fondo de emergencia, la inicial de un carro. Ahorra, aunque sea poco.</p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {goals.map((g) => (
            <li key={g.id}>
              <GoalCard goal={g} today={today} onEdit={() => setEditing(g)} onContribute={() => setContributing(g)} />
            </li>
          ))}
        </ul>
      )}

      {editing ? <GoalSheet key={editing === 'new' ? 'new' : editing.id} goal={editing === 'new' ? null : editing} today={today} onClose={() => setEditing(null)} /> : null}
      {contributing ? <ContributionSheet key={contributing.id} goal={contributing} today={today} onClose={() => setContributing(null)} /> : null}
    </>
  );
}

function GoalCard({ goal, today, onEdit, onContribute }: { goal: GoalView; today: string; onEdit: () => void; onContribute: () => void }) {
  const money = useMoney();
  const p = goalProgress({
    targetCents: goal.targetCents,
    contributedCents: goal.contributedCents,
    targetDate: goal.targetDate,
    plannedMonthlyCents: goal.monthlyCents,
    today,
  });

  return (
    <div className="card grid gap-3">
      <button type="button" className="flex items-start gap-3 text-left" onClick={onEdit} aria-label={`Editar la meta ${goal.name}`}>
        <span className="icon-box" aria-hidden="true">
          {p.achieved ? <PartyPopper size={24} /> : goal.isPaused ? <Pause size={24} /> : <Target size={24} />}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-[17px]">{goal.name}</strong>
          <span className="text-[13px] font-semibold text-muted">
            {money.format(goal.contributedCents)} de {money.format(goal.targetCents)}
            {goal.targetDate ? ` · para ${ymLabel(goal.targetDate.slice(0, 7))}` : ''}
          </span>
        </span>
        <strong className="flex-none">{p.pct}%</strong>
      </button>

      <div
        className="bar bar-goal !mt-0"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p.pct}
        aria-label={`${goal.name}: ${p.pct} por ciento`}
      >
        <i className={p.achieved ? 'fill-ok' : p.overdue ? 'fill-warn' : 'fill-ok'} style={{ width: `${p.pct}%` }} />
      </div>

      <div className="grid gap-1 text-[13px] font-semibold">
        {p.achieved ? (
          <p className="flex items-center gap-1.5 text-ok">
            <Check size={16} aria-hidden="true" /> ¡Meta lograda!
          </p>
        ) : (
          <>
            <p className="text-muted">Faltan {money.format(p.remainingCents)}</p>
            {p.overdue ? (
              <p className="flex items-center gap-1.5 text-warn">
                <TriangleAlert size={16} aria-hidden="true" /> La fecha ya pasó. Puedes cambiarla al editar.
              </p>
            ) : p.suggestedMonthlyCents !== null ? (
              <p className="text-muted">Para llegar a tiempo: {money.format(p.suggestedMonthlyCents)} al mes</p>
            ) : p.projectedMonth ? (
              <p className="text-muted">Con tu aporte mensual llegarías en {ymLabel(p.projectedMonth)}</p>
            ) : null}
            {p.onTrack === false && !p.overdue ? <p className="text-warn">Con tu aporte actual no llegas a la fecha.</p> : null}
          </>
        )}
        {goal.isPaused ? <p className="text-muted">En pausa</p> : null}
        {goal.byMember.length > 1 ? (
          <p className="text-muted">{goal.byMember.map((m) => `${m.name}: ${money.format(m.cents)}`).join(' · ')}</p>
        ) : null}
      </div>

      {!p.achieved && !goal.isPaused ? (
        <button type="button" className="btn btn-secondary btn-sm justify-self-start" onClick={onContribute}>
          <Plus size={18} aria-hidden="true" />
          Aportar
        </button>
      ) : null}
    </div>
  );
}

function GoalSheet({ goal, today, onClose }: { goal: GoalView | null; today: string; onClose: () => void }) {
  const router = useRouter();
  const money = useMoney();
  const personal = usePersonal();
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal ? money.input(goal.targetCents) : '');
  const [targetDate, setTargetDate] = useState(goal?.targetDate ?? '');
  const [monthly, setMonthly] = useState(goal && goal.monthlyCents > 0 ? money.input(goal.monthlyCents) : '');
  const [paused, setPaused] = useState(goal?.isPaused ?? false);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  const done = (result: GoalResult, message: string) => {
    if (result.ok) {
      void appToast(message);
      router.refresh();
      onClose();
    } else setErrors({ ...result.fieldErrors, form: result.error });
  };

  async function save() {
    if (saving) return;
    const next: Errors = {};
    if (!name.trim()) next.name = 'Escribe el nombre de la meta';
    if (!target.trim()) next.target = 'Escribe cuánto quieres ahorrar';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setSaving(true);
    try {
      const input = { name, target, targetDate, monthly };
      done(goal ? await updateGoalAction({ ...input, id: goal.id, isPaused: paused }) : await createGoalAction(input), goal ? 'Cambios guardados' : 'Meta creada');
    } catch {
      setErrors({ form: 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.' });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!goal || saving) return;
    const ok = await appConfirm('¿Borrar esta meta?', 'Se borra también su historial de aportes. No se puede deshacer.', { confirmText: 'Sí, borrar', cancelText: 'Cancelar' });
    if (!ok) return;
    setSaving(true);
    try {
      const result = await deleteGoalAction(goal.id);
      if (result.ok) done(result, 'Meta borrada');
      else await appAlert('No se pudo borrar', result.error ?? 'Inténtalo de nuevo.', 'danger');
    } catch {
      await appAlert('No se pudo borrar', 'Revisa tu conexión e intenta de nuevo.', 'danger');
    } finally {
      setSaving(false);
    }
  }

  async function removeContribution(id: string) {
    const ok = await appConfirm('¿Quitar este aporte?', 'El ahorro de la meta bajará por ese monto.', { confirmText: 'Sí, quitar', cancelText: 'Cancelar' });
    if (!ok) return;
    try {
      const result = await deleteContributionAction(id);
      if (result.ok) {
        void appToast('Aporte quitado');
        router.refresh();
        onClose();
      } else await appAlert('No se pudo quitar', result.error ?? 'Inténtalo de nuevo.', 'danger');
    } catch {
      await appAlert('No se pudo quitar', 'Revisa tu conexión e intenta de nuevo.', 'danger');
    }
  }

  return (
    <Sheet open onClose={onClose} title={goal ? 'Editar meta' : 'Nueva meta'}>
      <form
        className="grid gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {errors.form ? <p className="form-error" role="alert">{errors.form}</p> : null}
        <Field id="meta-nombre" name="name" label="Nombre de la meta" placeholder="Ej. Viaje a Punta Cana" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <Field id="meta-objetivo" name="target" label={`${personal ? '¿Cuánto quieres ahorrar?' : '¿Cuánto quieren ahorrar?'} (${money.symbol})`} inputMode="decimal" autoComplete="off" placeholder="0" value={target} onChange={(e) => setTarget(e.target.value)} error={errors.target} />
        <Field
          id="meta-fecha"
          name="targetDate"
          label="Fecha límite (opcional)"
          type="date"
          min={goal?.targetDate && goal.targetDate < today ? goal.targetDate : today}
          value={targetDate}
          onChange={(e) => setTargetDate(e.target.value)}
          hint="Con una fecha te decimos cuánto ahorrar cada mes."
          error={errors.targetDate}
        />
        <Field id="meta-mensual" name="monthly" label={`Aporte mensual planeado (opcional, ${money.symbol})`} inputMode="decimal" autoComplete="off" placeholder="0" value={monthly} onChange={(e) => setMonthly(e.target.value)} error={errors.monthly} />
        {goal ? <Toggle id="meta-pausa" label="En pausa" hint="Una meta en pausa no pide aportes." checked={paused} onChange={setPaused} /> : null}
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {goal ? 'Guardar cambios' : 'Crear meta'}
        </button>

        {goal && goal.recent.length > 0 ? (
          <section className="grid gap-1" aria-labelledby="h-aportes">
            <h3 id="h-aportes" className="text-[15px] font-bold">Últimos aportes</h3>
            <ul className="grid">
              {goal.recent.map((c) => (
                <li key={c.id} className="flex min-h-[48px] items-center gap-2 border-t border-border py-1.5 first:border-t-0">
                  <span className="min-w-0 flex-1">
                    <strong className="block">{money.format(c.amountCents)}</strong>
                    <span className="text-[13px] font-semibold text-muted">
                      {shortDate(c.contributedOn)}
                      {personal ? '' : ` · ${c.isMine ? 'Tú' : c.byName}`}
                      {c.note ? ` · ${c.note}` : ''}
                    </span>
                  </span>
                  <button type="button" className="icon-btn" aria-label="Quitar este aporte" onClick={() => void removeContribution(c.id)}>
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {goal ? (
          <button type="button" className="btn btn-ghost text-danger" onClick={() => void remove()} disabled={saving}>
            <Trash2 size={20} aria-hidden="true" />
            Borrar meta
          </button>
        ) : null}
      </form>
    </Sheet>
  );
}

function ContributionSheet({ goal, today, onClose }: { goal: GoalView; today: string; onClose: () => void }) {
  const router = useRouter();
  const money = useMoney();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    if (!amount.trim()) return setErrors({ amount: 'Escribe cuánto aportas' });
    setSaving(true);
    setErrors({});
    try {
      const result = await addContributionAction({ goalId: goal.id, amount, contributedOn: date, note });
      if (result.ok) {
        void appToast('Aporte registrado');
        router.refresh();
        onClose();
      } else setErrors({ ...result.fieldErrors, form: result.error });
    } catch {
      setErrors({ form: 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open onClose={onClose} title={`Aportar a ${goal.name}`}>
      <form
        className="grid gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {errors.form ? <p className="form-error" role="alert">{errors.form}</p> : null}
        <p className="text-muted">
          Llevan {money.format(goal.contributedCents)} de {money.format(goal.targetCents)}.
        </p>
        <Field id="aporte-monto" name="amount" label={`Monto (${money.symbol})`} inputMode="decimal" autoComplete="off" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} autoFocus />
        <Field id="aporte-fecha" name="contributedOn" label="Fecha" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} error={errors.contributedOn} />
        <Field id="aporte-nota" name="note" label="Nota (opcional)" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
        <button type="submit" className="btn btn-primary" disabled={saving}>
          Registrar aporte
        </button>
      </form>
    </Sheet>
  );
}
