import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Home, LinkIcon } from 'lucide-react';
import {
  ALREADY_IN_COUPLE_MESSAGE,
  ALREADY_IN_COUPLE_NOTICE,
  INVITE_COOKIE,
  INVITE_INTENT_COOKIE,
  JOIN_HANDLER_PATH,
  hasInviteIntent,
  inviteFlowDecision,
} from '@/lib/invite-link';
import { getMembership, getUser } from '@/lib/session';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { JoinConfirm } from './JoinConfirm';
import { JoinTabs } from './JoinTabs';

export const metadata: Metadata = {
  title: 'Te invitaron a una pareja',
  // La pagina es publica pero no tiene nada que indexar.
  robots: { index: false, follow: false },
};

export default async function JoinPage({ searchParams }: { searchParams: Promise<{ aviso?: string | string[] }> }) {
  const jar = await cookies();
  const user = getSupabaseEnv() ? (await getUser()).user : null;
  const membership = user ? await getMembership() : null;
  const decision = inviteFlowDecision({
    hasInvite: jar.get(INVITE_COOKIE) !== undefined,
    hasIntent: hasInviteIntent(jar.get(INVITE_INTENT_COOKIE)?.value, user?.id),
    hasSession: user !== null,
    hasMembership: membership !== null,
  });

  // Un Server Component no puede borrar cookies: el handler decide, limpia y vuelve aqui con un aviso.
  if (decision === 'join-now' || decision === 'already-in-couple') redirect(JOIN_HANDLER_PATH);

  if (decision === 'confirm') return <JoinConfirm />;

  if (decision === 'ignore') {
    const { aviso } = await searchParams;
    if (aviso === ALREADY_IN_COUPLE_NOTICE) {
      return (
        <>
          <div role="status">
            <h1>{ALREADY_IN_COUPLE_MESSAGE}</h1>
            <p className="text-muted">No hace falta usar esta invitación. Ya la quitamos de este dispositivo.</p>
          </div>
          <Link href="/" className="btn btn-primary">
            <Home size={20} aria-hidden="true" />
            Ir al inicio
          </Link>
        </>
      );
    }
    return (
      <>
        <div>
          <h1>No encontramos tu invitación</h1>
          <p className="text-muted">
            El enlace no es válido o ya venció. Pídele a tu pareja uno nuevo, o entra normalmente y escribe el código a
            mano.
          </p>
        </div>
        {user ? (
          <Link href="/onboarding" className="btn btn-primary">
            Continuar
          </Link>
        ) : (
          <div className="grid gap-2">
            <Link href="/registro" className="btn btn-primary">
              Crear cuenta
            </Link>
            <Link href="/login" className="btn btn-secondary">
              Ya tengo cuenta
            </Link>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div>
        <span className="icon-box mb-3 h-12 w-12" aria-hidden="true">
          <LinkIcon size={24} />
        </span>
        <h1>Te invitaron a una pareja</h1>
        <p className="text-muted">
          Crea tu cuenta en unos segundos con tu correo y una contraseña, o entra si ya tienes una. Al hacerlo desde
          aquí quedarás unida o unido a su presupuesto.
        </p>
      </div>
      <JoinTabs />
    </>
  );
}
