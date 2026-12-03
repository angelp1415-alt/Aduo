'use client';

import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { Globe, KeyRound, Plus, User } from 'lucide-react';
import { Field, FormError } from '@/components/ui/Field';
import { Select, type SelectOption } from '@/components/ui/Select';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { suggestTimeZone } from '@/lib/currency';
import { appConfirm } from '@/lib/dialogs';
import { makeMoneyFormat } from '@/lib/money';
import { PERSONAL_COUPLE_NAME } from '@/lib/personal';
import { createCoupleSchema, fieldErrors, formToObject } from '@/lib/validation';
import { createCoupleAction, createPersonalAction, joinCoupleAction } from './actions';

type Mode = 'crear' | 'unirme' | 'personal';

/** Datos de moneda y zona calculados en el servidor (onboarding/page.tsx). */
export interface CoupleLocaleOptions {
  /** Locale de formato de quien crea la pareja (Accept-Language). */
  locale: string;
  currencies: SelectOption[];
  /** Por la region del locale; null = sin sugerencia (el selector queda vacio y es obligatorio). */
  suggestedCurrency: string | null;
}

export function OnboardingForms({ initialMode = 'crear', where }: { initialMode?: Mode; where: CoupleLocaleOptions }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  return (
    <div className="grid gap-4">
      <div className="seg" role="group" aria-label="¿Cómo quieres empezar?">
        <button type="button" aria-pressed={mode === 'crear'} onClick={() => setMode('crear')}>
          <Plus size={20} aria-hidden="true" />
          Crear pareja
        </button>
        <button type="button" aria-pressed={mode === 'personal'} onClick={() => setMode('personal')}>
          <User size={20} aria-hidden="true" />
          Personal
        </button>
        <button type="button" aria-pressed={mode === 'unirme'} onClick={() => setMode('unirme')}>
          <KeyRound size={20} aria-hidden="true" />
          Tengo un código
        </button>
      </div>
      {mode === 'unirme' ? <JoinForm /> : <CreateForm key={mode} where={where} personal={mode === 'personal'} />}
    </div>
  );
}

type CreateField = 'coupleName' | 'displayName' | 'currency' | 'timeZone' | 'income';

/**
 * Crear pareja (1500): la moneda se elige AQUI y no se puede cambiar despues (se sugiere por la region del idioma del
 * navegador). La zona horaria NO se pregunta: se detecta del dispositivo (campo oculto) y, si no se puede, el servidor
 * usa la de Santo Domingo. Quien se une hereda ambas.
 */
function CreateForm({ where, personal }: { where: CoupleLocaleOptions; personal: boolean }) {
  const [state, action] = useActionState<ActionState<CreateField>, FormData>(
    personal ? createPersonalAction : createCoupleAction,
    {},
  );
  const [currency, setCurrency] = useState(where.suggestedCurrency ?? '');
  const [timeZone, setTimeZone] = useState('');
  const [clientErrors, setClientErrors] = useState<Partial<Record<CreateField, string>>>({});
  const confirmed = useRef(false);

  // La zona del dispositivo solo se conoce en el navegador (en el servidor seria la del servidor): se sugiere tras montar.
  useEffect(() => {
    const tz = suggestTimeZone();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dato del navegador, no existe en el render del servidor
    if (tz) setTimeZone(tz);
  }, []);

  // Tras un error del servidor, se conserva la moneda que se envio.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-pintar lo enviado tras la respuesta de la accion
    if (state.values?.currency) setCurrency(state.values.currency);
  }, [state.values?.currency]);

  const currencyOptions = useMemo<SelectOption[]>(
    () => [{ value: '', label: 'Elige la moneda' }, ...where.currencies],
    [where.currencies],
  );

  // Formato del ingreso con la moneda ELEGIDA y el locale de esta persona (el servidor lo interpreta igual).
  const money = useMemo(() => (currency ? makeMoneyFormat(currency, where.locale) : null), [currency, where.locale]);
  const zero = money ? money.format(0) : '0';
  const currencyLabel = where.currencies.find((c) => c.value === currency)?.label ?? currency;

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    // Segundo envio (tras validar y confirmar): dejar que React ejecute la Server Action.
    if (confirmed.current) {
      confirmed.current = false;
      return;
    }
    event.preventDefault();
    const form = event.currentTarget;
    const parsed = createCoupleSchema(where.locale).safeParse({
      ...formToObject(new FormData(form)),
      ...(personal ? { coupleName: PERSONAL_COUPLE_NAME } : {}),
    });
    if (!parsed.success) {
      setClientErrors(fieldErrors<CreateField>(parsed.error));
      return;
    }
    setClientErrors({});
    const ok = await appConfirm(
      '¿Confirmas la moneda?',
      `Moneda: ${currencyLabel}. La moneda no se puede cambiar después.`,
      { confirmText: personal ? 'Sí, empezar' : 'Sí, crear pareja', cancelText: 'Revisar' },
    );
    if (!ok) return;
    confirmed.current = true;
    form.requestSubmit();
  };

  const errors = { ...state.fieldErrors, ...clientErrors };

  return (
    <form action={action} onSubmit={onSubmit} className="card grid gap-4" noValidate aria-labelledby="h-crear">
      <h2 id="h-crear">{personal ? 'Usar Aduo yo solo/a' : 'Crear nuestra pareja'}</h2>
      <FormError message={state.error} />
      {personal ? null : (
        <Field
          id="coupleName"
          name="coupleName"
          label="Nombre de la pareja"
          placeholder="Escribe el nombre de la pareja"
          maxLength={80}
          required
          defaultValue={state.values?.coupleName}
          hint="Obligatorio. Lo ven los dos."
          error={errors.coupleName}
        />
      )}
      <Field
        id="displayName"
        name="displayName"
        label="¿Cómo te llamamos?"
        placeholder="Escribe tu nombre"
        maxLength={60}
        autoComplete="given-name"
        required
        defaultValue={state.values?.displayName}
        error={errors.displayName}
      />
      <Select
        id="currency"
        name="currency"
        label={personal ? 'Moneda' : 'Moneda de la pareja'}
        options={currencyOptions}
        value={currency}
        onChange={setCurrency}
        searchable
        error={errors.currency}
      />
      <input type="hidden" name="timeZone" value={timeZone} />
      <p className="flex items-start gap-2 rounded-md bg-warn-soft px-3 py-3 text-[13px] font-semibold" role="note">
        <Globe size={20} className="mt-0.5 flex-none text-warn" aria-hidden="true" />
        <span>
          La moneda no se puede cambiar después.{personal ? '' : ' Elige la que usan los dos para sus gastos.'}
        </span>
      </p>
      <Field
        id="income"
        name="income"
        label={money ? `Tu ingreso mensual (${money.symbol})` : 'Tu ingreso mensual'}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        defaultValue={state.values?.income}
        hint={`Opcional: si lo dejas vacío queda en ${zero}. Lo puedes completar luego en Presupuesto.`}
        error={errors.income}
      />
      <p className="text-[13px] font-semibold text-muted">
        Creamos las categorías (Fijos, Variables e Hijo(a)) con todos los montos en {zero}: {personal ? 'tú escribes' : 'ustedes escriben'} cada cifra.
      </p>
      <SubmitButton pendingText="Creando...">{personal ? 'Empezar' : 'Crear pareja'}</SubmitButton>
    </form>
  );
}

function JoinForm() {
  const [state, action] = useActionState<ActionState<'code'>, FormData>(
    joinCoupleAction,
    {},
  );
  return (
    <form action={action} className="card grid gap-4" noValidate aria-labelledby="h-unirme">
      <h2 id="h-unirme">Unirme con un código</h2>
      <FormError message={state.error} />
      <Field
        id="code"
        name="code"
        label="Código de invitación"
        placeholder="ABCDE-23456"
        autoComplete="one-time-code"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={16}
        required
        className="input font-extrabold uppercase tracking-[0.2em]"
        defaultValue={state.values?.code}
        error={state.fieldErrors?.code}
      />
      <p className="text-[13px] font-semibold text-muted">
        Después de unirte te pediremos tu nombre y tu ingreso mensual: es un paso obligatorio. La moneda es la que eligió tu pareja
        al crearla.
      </p>
      <SubmitButton pendingText="Uniéndome...">Unirme</SubmitButton>
    </form>
  );
}
