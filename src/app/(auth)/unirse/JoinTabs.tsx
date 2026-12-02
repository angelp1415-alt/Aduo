'use client';

import { useState } from 'react';
import { LogIn, UserPlus } from 'lucide-react';
import { LoginForm } from '../login/LoginForm';
import { SignupForm } from '../registro/SignupForm';

type Mode = 'crear' | 'entrar';

/**
 * Registro o login para quien llega con un enlace de invitacion. Reutiliza SignupForm/LoginForm (y sus
 * server actions: misma validacion zod). El codigo NO esta aqui: vive solo en la cookie httpOnly.
 * Los formularios embebidos mandan el campo oculto de intencion: tras el exito la accion fija la cookie de intencion y /onboarding delega en /onboarding/enlace, que une.
 */
export function JoinTabs() {
  const [mode, setMode] = useState<Mode>('crear');
  return (
    <div className="grid gap-4">
      <div className="seg" role="group" aria-label="¿Ya tienes cuenta?">
        <button type="button" aria-pressed={mode === 'crear'} onClick={() => setMode('crear')}>
          <UserPlus size={20} aria-hidden="true" />
          Crear cuenta
        </button>
        <button type="button" aria-pressed={mode === 'entrar'} onClick={() => setMode('entrar')}>
          <LogIn size={20} aria-hidden="true" />
          Ya tengo cuenta
        </button>
      </div>
      {mode === 'crear' ? <SignupForm embedded /> : <LoginForm next="/onboarding" embedded />}
    </div>
  );
}
