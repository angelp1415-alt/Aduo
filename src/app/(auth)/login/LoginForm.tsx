'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { Field, FormError } from '@/components/ui/Field';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { INVITE_FORM_FIELD } from '@/lib/invite-link';
import { loginAction } from '../actions';
import { GoogleButton } from '../GoogleButton';

type LoginField = 'email' | 'password';

export function LoginForm({ next, embedded = false }: { next?: string; embedded?: boolean }) {
  const [state, action] = useActionState<ActionState<LoginField>, FormData>(loginAction, {});
  return (
    <div className="grid gap-4">
    <GoogleButton next={embedded ? '/onboarding' : next} />
    <form action={action} className="grid gap-4" noValidate>
      <FormError message={state.error} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {embedded ? <input type="hidden" name={INVITE_FORM_FIELD} value="1" /> : null}
      <Field
        id="email"
        name="email"
        label="Correo"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={state.values?.email}
        error={state.fieldErrors?.email}
      />
      <Field
        id="password"
        name="password"
        label="Contraseña"
        type="password"
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
      />
      <SubmitButton pendingText="Entrando...">Entrar</SubmitButton>
      {embedded ? null : (
        <p className="text-center text-[15px]">
          ¿No tienes cuenta?{' '}
          <Link href="/registro" className="font-bold text-accent underline-offset-2 hover:underline">
            Crea una
          </Link>
        </p>
      )}
    </form>
    </div>
  );
}
