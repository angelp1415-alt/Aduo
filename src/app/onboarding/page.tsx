import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { HeartHandshake } from 'lucide-react';
import { getMembership, getUser } from '@/lib/session';
import { OnboardingForms } from './OnboardingForms';

export const metadata: Metadata = { title: 'Empezar' };

export default async function OnboardingPage() {
  const { user } = await getUser();
  if (!user) redirect('/login');
  if (await getMembership()) redirect('/');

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
      <span className="icon-box h-12 w-12" aria-hidden="true">
        <HeartHandshake size={28} />
      </span>
      <div>
        <h1>Empecemos</h1>
        <p className="text-muted">Crea el presupuesto de su pareja o únete con el código que te compartieron.</p>
      </div>
      <main id="main">
        <OnboardingForms />
      </main>
      <p className="footer-motto">Disciplina hoy, tranquilidad mañana</p>
    </div>
  );
}
