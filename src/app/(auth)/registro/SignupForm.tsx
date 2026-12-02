'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { MailCheck } from 'lucide-react';
import { Field, FormError } from '@/components/ui/Field';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { INVITE_FORM_FIELD } from '@/lib/invite-link';
import { signupAction } from '../actions';

type SignupField = 'email' | 'password' | 'confirm';

export function SignupForm({ embedded = false }: { embedded?: boolean }) {
  const [state, action] = useActionState<ActionState<SignupField>, FormData>(signupAction, {});

  if (state.ok && state.message) {
    return (
      <div className="card grid gap-3" role="status">
        <MailCheck size={40} className="text-accent" aria-hidden="true" />
        <p className="text-[17px] font-bold">Revisa tu correo</p>
        <p className="text-muted">{state.message}</p>
        <Link href="/login" className="btn btn-secondary">
          Ir a entrar
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormError message={state.error} />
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
        autoComplete="new-password"
        minLength={8}
        required
        hint="Al menos 8 caracteres."
        error={state.fieldErrors?.password}
      />
      <Field
        id="confirm"
        name="confirm"
        label="Repite la contraseña"
        type="password"
        autoComplete="new-password"
        required
        error={state.fieldErrors?.confirm}
      />
      <SubmitButton pendingText="Creando cuenta...">Crear cuenta</SubmitButton>
      {embedded ? null : (
        <p className="text-center text-[15px]">
          ¿Ya tienes cuenta?{' '}
          <Link href="/login" className="font-bold text-accent underline-offset-2 hover:underline">
            Entra
          </Link>
        </p>
      )}
    </form>
  );
}
