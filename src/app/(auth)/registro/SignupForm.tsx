'use client';

import { useActionState, useState } from 'react';
import Link from 'next/link';
import { MailCheck } from 'lucide-react';
import { Field, FormError } from '@/components/ui/Field';
import { SubmitButton } from '@/components/ui/SubmitButton';
import type { ActionState } from '@/lib/action-state';
import { applyEmailDomain, EMAIL_DOMAINS, matchedEmailDomain } from '@/lib/email-domains';
import { INVITE_FORM_FIELD } from '@/lib/invite-link';
import { signupAction } from '../actions';
import { GoogleButton } from '../GoogleButton';

type SignupField = 'email' | 'password' | 'confirm';

export function SignupForm({ embedded = false }: { embedded?: boolean }) {
  const [state, action] = useActionState<ActionState<SignupField>, FormData>(signupAction, {});
  const [email, setEmail] = useState(state.values?.email ?? '');
  const activeDomain = matchedEmailDomain(email);

  const pickDomain = (domain: string) => {
    const next = applyEmailDomain(email, domain);
    setEmail(next);
    const input = document.getElementById('email') as HTMLInputElement | null;
    if (!input) return;
    input.focus();
    // Sin usuario escrito todavia: el cursor queda antes de la @ para que lo escriban.
    if (next.startsWith('@')) requestAnimationFrame(() => input.setSelectionRange(0, 0));
  };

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
    <div className="grid gap-4">
    <GoogleButton next="/onboarding" />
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
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoCapitalize="none"
        spellCheck={false}
        error={state.fieldErrors?.email}
      />
      <div className="-mt-2 flex flex-wrap gap-2" role="group" aria-label="Proveedores de correo">
        {EMAIL_DOMAINS.map((d) => (
          <button key={d} type="button" className="chip" aria-pressed={activeDomain === d} onClick={() => pickDomain(d)}>
            @{d}
          </button>
        ))}
      </div>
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
    </div>
  );
}
