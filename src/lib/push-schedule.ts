import 'server-only';
import { after } from 'next/server';
import { fromCents, makeMoneyFormat, type Cents } from './money';
import { notifyPartners } from './push';
import type { PushEvent } from './push-message';
import type { requireMembership } from './session';

type Session = Awaited<ReturnType<typeof requireMembership>>;

/**
 * Programa el aviso a la pareja DESPUES de responder al usuario (next/server `after`): el guardado no espera al servicio push y,
 * pase lo que pase con el aviso, no afecta el resultado. Sin pareja activa o sin claves VAPID no hace nada.
 */
export function scheduleNotify(
  s: Session,
  input: { event: PushEvent; amountCents: Cents; subject: string },
): void {
  if (s.isPersonal) return; // sin otra persona activa no hay a quien avisar
  const amountText = makeMoneyFormat(s.couple.currency, 'es-DO').format(input.amountCents);
  const actorName = s.me.display_name;
  after(() =>
    notifyPartners(s.supabase, {
      event: input.event,
      amount: fromCents(input.amountCents),
      amountText,
      actorName,
      subject: input.subject,
    }),
  );
}
