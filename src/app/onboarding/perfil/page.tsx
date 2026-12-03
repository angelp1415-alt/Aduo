import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { UserRound } from 'lucide-react';
import { LogoutButton } from '@/components/layout/LogoutButton';
import { getMoneyFormat } from '@/lib/money-server';
import { profilePrefill, profileRedirect } from '@/lib/profile';
import { getMembership, getUser } from '@/lib/session';
import { LeaveCoupleButton } from '../../(app)/ajustes/LeaveCoupleButton';
import { ProfileForm } from './ProfileForm';

export const metadata: Metadata = { title: 'Tu perfil' };

/**
 * Paso obligatorio para quien se une con un codigo. Vive FUERA del grupo (app) para que el gate del
 * layout (app) no cree un bucle de redirecciones, y no monta el RealtimeProvider.
 */
export default async function ProfilePage() {
  const { user } = await getUser();
  if (!user) redirect('/login');
  const membership = await getMembership();
  if (!membership) redirect('/onboarding');
  const to = profileRedirect(membership.profileCompleted, 'profile');
  if (to) redirect(to);

  // Reingreso (1100): la fila reactivada conserva nombre e ingreso reales -> se preprellenan (se pueden cambiar).
  // Una fila nueva (nombre provisional "Pareja") no tiene nada que prellenar.
  const prefill = profilePrefill(membership.me);
  const money = await getMoneyFormat();

  return (
    <div
      className="mx-auto grid min-h-dvh w-full max-w-app content-start gap-4 px-4"
      style={{
        paddingTop: 'calc(env(safe-area-inset-top) + 24px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)',
      }}
    >
      <a className="skip-link" href="#main">
        Saltar al contenido
      </a>
      <div className="flex items-start justify-between gap-2">
        <span className="icon-box h-12 w-12" aria-hidden="true">
          <UserRound size={28} />
        </span>
        <LogoutButton />
      </div>
      <div>
        <h1>{prefill ? 'Bienvenido de vuelta' : 'Ya estás en la pareja'}</h1>
        <p className="text-muted">
          {prefill
            ? 'Revisa tu nombre y tu ingreso mensual antes de entrar; puedes cambiarlos.'
            : 'Antes de entrar, cuéntanos tu nombre y cuánto ganas al mes.'}
        </p>
      </div>
      <main id="main">
        <ProfileForm
          initialValues={prefill ? { displayName: prefill.displayName, income: money.input(prefill.incomeCents) } : undefined}
          returning={prefill !== null}
        />
        {/* auditoria-05: quien entro por error (codigo equivocado) puede salir sin escribir su nombre ni su ingreso.
            leaveCoupleAction no exige perfil completo (la BD tampoco). */}
        <section className="card mt-4 grid gap-3" aria-labelledby="h-salir">
          <h2 id="h-salir">¿Te uniste por error?</h2>
          <p className="text-muted">Puedes salir de esta pareja sin poner tu nombre ni tu ingreso.</p>
          <LeaveCoupleButton activeMemberCount={membership.members.length} />
        </section>
      </main>
      <p className="footer-motto">Disciplina hoy, tranquilidad mañana</p>
    </div>
  );
}
