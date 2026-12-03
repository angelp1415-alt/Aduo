'use client';

import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { Globe, KeyRound, Plus } from 'lucide-react';
import { Field, FormError } from '@/components/ui/Field';
import { Select, type SelectOption } from '@/components/ui/Select';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { suggestTimeZone, timeZoneLabel } from '@/lib/currency';
import { appConfirm } from '@/lib/dialogs';
import { makeMoneyFormat } from '@/lib/money';
import { createCoupleSchema, fieldErrors, formToObject } from '@/lib/validation';
import { createCoupleAction, joinCoupleAction } from './actions';

type Mode = 'crear' | 'unirme';

/** Datos de moneda y zona calculados en el servidor (onboarding/page.tsx). */
export interface CoupleLocaleOptions {
  /** Locale de formato de quien crea la pareja (Accept-Language). */
  locale: string;
  currencies: SelectOption[];
  /** Por la region del locale; null = sin sugerencia (el selector queda vacio y es obligatorio). */
  suggestedCurrency: string | null;
  timeZones: string[];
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
        <button type="button" aria-pressed={mode === 'unirme'} onClick={() => setMode('unirme')}>
          <KeyRound size={20} aria-hidden="true" />
          Tengo un código
        </button>
      </div>
      {mode === 'crear' ? <CreateForm where={where} /> : <JoinForm />}
    </div>
  );
}

type CreateField = 'coupleName' | 'displayName' | 'currency' | 'timeZone' | 'income';

/**
 * Crear pareja (1500): moneda y zona horaria se eligen AQUI y no se pueden cambiar despues. La moneda se sugiere por la
 * region del idioma del navegador y la zona por la del dispositivo; sin sugerencia, el selector queda vacio y es
 * obligatorio. La persona siempre confirma ambas antes de crear (SweetAlert2). Quien se une las hereda.
 */
function CreateForm({ where }: { where: CoupleLocaleOptions }) {
  const [state, action] = useActionState<ActionState<CreateField>, FormData>(createCoupleAction, {});
  const [currency, setCurrency] = useState(where.suggestedCurrency ?? '');
  const [timeZone, setTimeZone] = useState('');
  const [deviceZone, setDeviceZone] = useState<string | null>(null);
  const [clientErrors, setClientErrors] = useState<Partial<Record<CreateField, string>>>({});
  const confirmed = useRef(false);

  // La zona del dispositivo solo se conoce en el navegador (en el servidor seria la del servidor): se sugiere tras montar.
  useEffect(() => {
    const tz = suggestTimeZone();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dato del navegador, no existe en el render del servidor
    setDeviceZone(tz);
    if (tz) setTimeZone((current) => current || tz);
  }, []);

  // Tras un error del servidor, se conservan la moneda y la zona que se enviaron.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-pintar lo enviado tras la respuesta de la accion
    if (state.values?.currency) setCurrency(state.values.currency);
    if (state.values?.timeZone) setTimeZone(state.values.timeZone);
  }, [state.values?.currency, state.values?.timeZone]);

  const zoneOptions = useMemo<SelectOption[]>(() => {
    const list =
      deviceZone && !where.timeZones.includes(deviceZone) ? [...where.timeZones, deviceZone].sort() : where.timeZones;
    return [{ value: '', label: 'Elige la zona horaria' }, ...list.map((tz) => ({ value: tz, label: timeZoneLabel(tz) }))];
  }, [where.timeZones, deviceZone]);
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
    const parsed = createCoupleSchema(where.locale).safeParse(formToObject(new FormData(form)));
    if (!parsed.success) {
      setClientErrors(fieldErrors<CreateField>(parsed.error));
      return;
    }
    setClientErrors({});
    const ok = await appConfirm(
      '¿Confirmas la moneda y la zona horaria?',
      `Moneda: ${currencyLabel}. Zona horaria: ${timeZoneLabel(parsed.data.timeZone)}. ` +
        'La moneda y la zona horaria no se pueden cambiar después.',
      { confirmText: 'Sí, crear pareja', cancelText: 'Revisar' },
    );
    if (!ok) return;
    confirmed.current = true;
    form.requestSubmit();
  };

  const errors = { ...state.fieldErrors, ...clientErrors };

  return (
    <form action={action} onSubmit={onSubmit} className="card grid gap-4" noValidate aria-labelledby="h-crear">
      <h2 id="h-crear">Crear nuestra pareja</h2>
      <FormError message={state.error} />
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
        label="Moneda de la pareja"
        options={currencyOptions}
        value={currency}
        onChange={setCurrency}
        searchable
        error={errors.currency}
      />
      <Select
        id="timeZone"
        name="timeZone"
        label="Zona horaria de la pareja"
        options={zoneOptions}
        value={timeZone}
        onChange={setTimeZone}
        searchable
        maxOptions={1000}
        error={errors.timeZone}
      />
      <p className="flex items-start gap-2 rounded-md bg-warn-soft px-3 py-3 text-[13px] font-semibold" role="note">
        <Globe size={20} className="mt-0.5 flex-none text-warn" aria-hidden="true" />
        <span>
          La moneda y la zona horaria no se pueden cambiar después. La zona define qué día es «hoy» y cuándo empieza cada
          mes para los dos.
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
        Creamos las categorías (Fijos, Variables e Hijo(a)) con todos los montos en {zero}: ustedes escriben cada cifra.
      </p>
      <SubmitButton pendingText="Creando...">Crear pareja</SubmitButton>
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
        Después de unirte te pediremos tu nombre y tu ingreso mensual: es un paso obligatorio. La moneda y la zona horaria
        son las que eligió tu pareja al crearla.
      </p>
      <SubmitButton pendingText="Uniéndome...">Unirme</SubmitButton>
    </form>
  );
}
