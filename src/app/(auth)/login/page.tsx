import type { Metadata } from 'next';
import { FormError } from '@/components/ui/Field';
import { safeNextPath } from '@/lib/routes';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { LoginForm } from './LoginForm';

export const metadata: Metadata = { title: 'Entrar' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const rawNext = typeof params.next === 'string' ? params.next : undefined;
  const next = rawNext ? safeNextPath(rawNext) : undefined;
  const linkError = params.error === 'enlace';
  const googleError = params.error === 'google';

  return (
    <>
      <div>
        <h1>Hola de nuevo</h1>
        <p className="text-muted">Entra para ver cómo van este mes.</p>
      </div>
      {!getSupabaseEnv() ? (
        <FormError message="La app aún no está conectada a Supabase. Copia .env.example a .env.local y completa los valores." />
      ) : null}
      {linkError ? <FormError message="El enlace no es válido o expiró. Inicia sesión o regístrate de nuevo." /> : null}
      {googleError ? <FormError message="No pudimos entrar con Google. Inténtalo de nuevo o usa tu correo." /> : null}
      <LoginForm next={next && next !== '/' ? next : undefined} />
    </>
  );
}
