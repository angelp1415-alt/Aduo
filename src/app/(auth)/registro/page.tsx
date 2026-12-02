import type { Metadata } from 'next';
import { SignupForm } from './SignupForm';

export const metadata: Metadata = { title: 'Crear cuenta' };

export default function SignupPage() {
  return (
    <>
      <div>
        <h1>Crea tu cuenta</h1>
        <p className="text-muted">Después creas tu pareja o te unes con un código.</p>
      </div>
      <SignupForm />
    </>
  );
}
