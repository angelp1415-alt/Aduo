'use client';

import { useActionState, useState } from 'react';
import { KeyRound, Plus } from 'lucide-react';
import { Field, FormError } from '@/components/ui/Field';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { createCoupleAction, joinCoupleAction } from './actions';

type Mode = 'crear' | 'unirme';

export function OnboardingForms({ initialMode = 'crear' }: { initialMode?: Mode }) {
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
      {mode === 'crear' ? <CreateForm /> : <JoinForm />}
    </div>
  );
}

function CreateForm() {
  const [state, action] = useActionState<ActionState<'coupleName' | 'displayName' | 'income'>, FormData>(
    createCoupleAction,
    {},
  );
  return (
    <form action={action} className="card grid gap-4" noValidate aria-labelledby="h-crear">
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
        error={state.fieldErrors?.coupleName}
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
        error={state.fieldErrors?.displayName}
      />
      <Field
        id="income"
        name="income"
        label="Tu ingreso mensual (RD$)"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        defaultValue={state.values?.income}
        hint="Opcional: si lo dejas vacío queda en RD$ 0. Lo puedes completar luego en Presupuesto."
        error={state.fieldErrors?.income}
      />
      <p className="text-[13px] font-semibold text-muted">
        Creamos las categorías (Fijos, Variables e Hijo(a)) con todos los montos en RD$ 0: ustedes escriben cada cifra.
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
        Después de unirte te pediremos tu nombre y tu ingreso mensual: es un paso obligatorio.
      </p>
      <SubmitButton pendingText="Uniéndome...">Unirme</SubmitButton>
    </form>
  );
}
