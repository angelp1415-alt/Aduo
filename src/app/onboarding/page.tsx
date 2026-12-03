import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { HeartHandshake } from 'lucide-react';
import { FormError } from '@/components/ui/Field';
import { currencyOptions, DEFAULT_CURRENCY } from '@/lib/currency';
import {
  INVITE_COOKIE,
  INVITE_INTENT_COOKIE,
  JOIN_HANDLER_PATH,
  JOIN_PAGE_PATH,
  hasInviteIntent,
  inviteFlowDecision,
  inviteNoticeMessage,
} from '@/lib/invite-link';
import { LEFT_NOTICE_PARAM, leftNoticeMessage } from '@/lib/leave-couple';
import { getRequestLocale } from '@/lib/money-server';
import { PROFILE_PATH } from '@/lib/profile';
import { getMembership, getUser } from '@/lib/session';
import { OnboardingForms } from './OnboardingForms';

export const metadata: Metadata = { title: 'Empezar' };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ enlace?: string | string[]; salio?: string | string[] }> }) {
  const { user } = await getUser();
  if (!user) redirect('/login');
  const membership = await getMembership();
  const jar = await cookies();
  // Con pareja y una invitacion pendiente (p. ej. entro desde /unirse con "Ya tengo cuenta"): el handler la
  // clasifica como 'already-in-couple', BORRA ambas cookies y avisa. Antes se iba a '/' dejandolas vivas
  // (1 h / 15 min) para la siguiente cuenta que usara este navegador (auditoria-04 L-1).
  if (membership && jar.get(INVITE_COOKIE) !== undefined) redirect(JOIN_HANDLER_PATH);
  if (membership) redirect(membership.profileCompleted ? '/' : PROFILE_PATH);

  // Invitacion por enlace pendiente (aqui ya hay sesion y NO hay pareja): sin intencion explicita se pide
  // confirmacion; con intencion (de ESTE usuario) + invitacion, el handler une y borra las cookies.
  const decision = inviteFlowDecision({
    hasInvite: jar.get(INVITE_COOKIE) !== undefined,
    hasIntent: hasInviteIntent(jar.get(INVITE_INTENT_COOKIE)?.value, user.id),
    hasSession: true,
    hasMembership: false,
  });
  if (decision === 'join-now') redirect(JOIN_HANDLER_PATH);
  if (decision === 'confirm') redirect(JOIN_PAGE_PATH);

  const { enlace, [LEFT_NOTICE_PARAM]: salio } = await searchParams;
  const notice = inviteNoticeMessage(typeof enlace === 'string' ? enlace : undefined);
  // Aviso tras salir de la pareja (clave fija ?salio=1; cualquier otro valor se ignora).
  const leftNotice = leftNoticeMessage(salio);

  // 1500: listas calculadas en el SERVIDOR y pasadas como datos (los nombres de moneda y la lista de zonas dependen
  // de la version de ICU: calcularlas en servidor y cliente podria dar textos distintos y un error de hidratacion).
  const locale = await getRequestLocale();
  const where = {
    locale,
    currencies: currencyOptions(locale).map((o) => ({ value: o.code, label: o.label })),
    suggestedCurrency: DEFAULT_CURRENCY, // peso dominicano por defecto; se puede cambiar antes de crear
  };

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
        <p className="text-muted">Usa Aduo tú solo/a, crea el presupuesto de tu pareja o únete con el código que te compartieron.</p>
      </div>
      <main id="main" className="grid gap-4">
        {leftNotice ? (
          <p className="card text-ink" role="status">
            {leftNotice}
          </p>
        ) : null}
        <FormError message={notice} />
        <OnboardingForms initialMode={notice ? 'unirme' : 'crear'} where={where} />
      </main>
      <p className="footer-motto">Disciplina hoy, tranquilidad mañana</p>
    </div>
  );
}

