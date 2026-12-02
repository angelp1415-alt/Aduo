'use client';

import { useId, useState, useTransition } from 'react';
import { ArrowRight, Info, PiggyBank } from 'lucide-react';
import { Field, FormError } from '@/components/ui/Field';
import { Money } from '@/components/ui/Money';
import { appAlert, appConfirm, appToast } from '@/lib/dialogs';
import {
  NO_CHANGES_MESSAGE,
  SPLIT_MODES,
  SPLIT_MODE_LABELS,
  computeFund,
  formatPct,
  fundDescription,
  parsePctInput,
  shareHundredths,
  type SplitMode,
} from '@/lib/finance';
import { financeSettingsSchema } from '@/lib/validation';
import { saveFinanceSettingsAction, type FinanceField } from './actions';

export interface FinanceIncomeView {
  userId: string;
  displayName: string;
  isMe: boolean;
  /** Ingreso efectivo del mes (el mismo que ya muestra "Ingresos del mes" en Presupuesto). */
  incomeCents: number;
}

const MODE_HELP: Record<SplitMode, string> = {
  off: 'No se calcula ningún balance. Cada uno ve el disponible para gastos y nada más.',
  '50_50': 'Los gastos de las categorías compartidas se dividen a mitades, sin importar cuánto gana cada uno.',
  proporcional: 'Cada uno pone en proporción a lo que aporta al fondo: quien aporta más, paga una parte mayor.',
};

/**
 * Formulario "Fondo comun y reparto" (1300). Vista previa en vivo con las cifras del mes; guardar pide confirmacion
 * (SweetAlert2) y llama a la Server Action, que revalida con zod, manda solo lo que cambio y relee.
 */
export function FinanceSettingsForm({
  monthLabel,
  initialPct,
  initialMode,
  neverConfigured,
  incomes,
}: {
  monthLabel: string;
  /** Texto del porcentaje vigente ("100" si nunca se configuro). */
  initialPct: string;
  initialMode: SplitMode;
  neverConfigured: boolean;
  incomes: FinanceIncomeView[];
}) {
  const uid = useId();
  const [pct, setPct] = useState(initialPct);
  const [mode, setMode] = useState<SplitMode>(initialMode);
  const [errors, setErrors] = useState<Partial<Record<FinanceField, string>>>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [saving, startSaving] = useTransition();

  const parsedPct = parsePctInput(pct);
  const preview = parsedPct.ok
    ? computeFund(
        [...incomes].sort((a, b) => (a.userId < b.userId ? -1 : 1)).map((i) => ({
          userId: i.userId,
          displayName: i.displayName,
          incomeCents: i.incomeCents,
        })),
        parsedPct.hundredths,
      )
    : null;
  const shares =
    preview && mode !== 'off' && preview.members.length === 2
      ? shareHundredths(mode, preview.members[0]?.contributionCents ?? 0, preview.members[1]?.contributionCents ?? 0)
      : null;
  const nameOf = (id: string) => {
    const m = incomes.find((i) => i.userId === id);
    return m ? `${m.displayName}${m.isMe ? ' (tú)' : ''}` : '';
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    setFormError(undefined);
    const input = { contributionPct: pct, splitMode: mode };
    const check = financeSettingsSchema.safeParse(input);
    if (!check.success) {
      const errs: Partial<Record<FinanceField, string>> = {};
      for (const issue of check.error.issues) {
        const key = issue.path[0];
        if (typeof key === 'string' && !(key in errs)) errs[key as FinanceField] = issue.message;
      }
      setErrors(errs);
      return;
    }
    setErrors({});
    startSaving(async () => {
      const ok = await appConfirm(
        '¿Guardar el fondo común y el reparto?',
        `Aporte: ${formatPct(check.data.contributionPct)} % · Reparto: ${SPLIT_MODE_LABELS[check.data.splitMode]}. Esto vale desde ${monthLabel} en adelante; los meses anteriores no cambian. Tu pareja recibirá un aviso.`,
        { confirmText: 'Sí, guardar', cancelText: 'Cancelar' },
      );
      if (!ok) return;
      // Con los valores con que se abrio: la accion solo envia lo que cambiaste aqui (no revierte un cambio de tu pareja).
      const res = await saveFinanceSettingsAction({ ...input, prevContributionPct: initialPct, prevSplitMode: initialMode });
      if (res.fieldErrors) setErrors(res.fieldErrors);
      if (res.error) {
        setFormError(res.error);
        await appAlert('No se pudo guardar', res.error, 'danger');
        return;
      }
      if (res.ok) {
        if (res.values?.contributionPct) setPct(res.values.contributionPct);
        await appToast(res.message ?? 'Guardado', res.message === NO_CHANGES_MESSAGE ? 'info' : 'success');
      }
    });
  };

  return (
    <form className="grid gap-4" onSubmit={onSubmit} noValidate aria-describedby={`${uid}-nota`}>
      <FormError message={formError} />

      <div>
        <Field
          id={`${uid}-pct`}
          name="contributionPct"
          label="Porcentaje que aporta cada uno (%)"
          inputMode="decimal"
          autoComplete="off"
          value={pct}
          onChange={(e) => setPct(e.target.value)}
          maxLength={6}
          hint="Entre 0 y 100, con hasta 2 decimales. Es el mismo para los dos."
          error={errors.contributionPct}
        />
        {neverConfigured ? (
          <p className="mt-2 flex items-start gap-2 rounded-md bg-surface-2 px-3 py-2 text-[13px] font-semibold text-muted">
            <Info size={18} className="mt-0.5 flex-none" aria-hidden="true" />
            Aún no lo configuraron: cuentan el 100 % de los ingresos.
          </p>
        ) : null}
      </div>

      <fieldset className="grid gap-2" aria-describedby={errors.splitMode ? `${uid}-mode-error` : undefined}>
        <legend className="label">Reparto de gastos compartidos</legend>
        {SPLIT_MODES.map((m) => (
          <label
            key={m}
            className={`flex min-h-[52px] cursor-pointer items-start gap-3 rounded-md border-2 px-3.5 py-2.5 ${
              mode === m ? 'border-accent bg-accent-soft' : 'border-border-strong'
            }`}
          >
            <input
              type="radio"
              name="splitMode"
              value={m}
              checked={mode === m}
              onChange={() => setMode(m)}
              className="mt-1 h-5 w-5 flex-none accent-[rgb(var(--accent))]"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-bold">{SPLIT_MODE_LABELS[m]}</span>
              <span className="mt-0.5 block text-[13px] font-semibold text-muted">{MODE_HELP[m]}</span>
            </span>
          </label>
        ))}
        {errors.splitMode ? (
          <p id={`${uid}-mode-error`} className="field-error">
            {errors.splitMode}
          </p>
        ) : null}
      </fieldset>

      <section className="grid gap-2 rounded-md border border-border p-3" aria-labelledby={`${uid}-prev`} aria-live="polite">
        <h3 id={`${uid}-prev`} className="flex items-center gap-2 text-[17px] font-bold">
          <PiggyBank size={20} aria-hidden="true" />
          Vista previa de {monthLabel}
        </h3>
        {preview ? (
          <>
            <ul className="grid gap-1 text-[15px]">
              {preview.members.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-semibold">{nameOf(m.userId)}</span>
                  <span className="inline-flex items-center gap-1.5">
                    <Money cents={m.incomeCents} className="num text-muted" />
                    <ArrowRight size={14} className="text-muted" aria-hidden="true" />
                    <span className="sr-only">aporta</span>
                    <Money cents={m.contributionCents} className="num font-bold" />
                  </span>
                </li>
              ))}
            </ul>
            <p className="flex items-baseline justify-between gap-2 border-t border-border pt-2 font-bold">
              <span>Disponible para gastos ({fundDescription(parsedPct.ok ? parsedPct.hundredths : 0)})</span>
              <Money cents={preview.poolCents} className="num text-lg font-extrabold" />
            </p>
            {mode === 'off' ? (
              <p className="text-[13px] font-semibold text-muted">Sin reparto: no se calcula balance.</p>
            ) : shares ? (
              <p className="text-[13px] font-semibold text-muted">
                Reparto de lo compartido:{' '}
                {preview.members.map((m, i) => `${m.displayName} ${formatPct(shares[i] ?? 0)} %`).join(' · ')}
              </p>
            ) : (
              <p className="text-[13px] font-semibold text-muted">
                El reparto se calcula cuando los dos tienen su perfil completo.
              </p>
            )}
          </>
        ) : (
          <p className="text-[13px] font-semibold text-muted">Escribe un porcentaje válido para ver las cifras.</p>
        )}
      </section>

      <p id={`${uid}-nota`} className="text-[13px] font-semibold text-muted">
        Vale desde {monthLabel} en adelante; los meses anteriores no cambian. Tu pareja recibe un aviso.
      </p>

      <button type="submit" className="btn btn-primary" disabled={saving} aria-busy={saving}>
        {saving ? 'Guardando...' : 'Guardar'}
      </button>
    </form>
  );
}
