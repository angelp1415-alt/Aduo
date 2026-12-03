'use client';

import { useActionState } from 'react';
import { Copy, KeyRound, Link2, Share } from 'lucide-react';
import { useCoupleTimeZone, useMoney } from '@/components/money/MoneyProvider';
import { FormError } from '@/components/ui/Field';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { textLocale } from '@/lib/currency';
import { appToast } from '@/lib/dialogs';
import { createInvitationAction, type InvitationState } from './actions';

/** "ABCDE23456" -> "ABCDE-23456" (legible al dictarlo). */
function pretty(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

/** Vencimiento en la zona de la PAREJA (1500), con el locale de esta persona (en espanol: la UI es solo en espanol). */
function formatExpiry(iso: string, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(textLocale(locale), { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(
    new Date(iso),
  );
}

export function InviteCode() {
  const [state, action] = useActionState<InvitationState>(createInvitationAction, {});
  const { locale } = useMoney();
  const timeZone = useCoupleTimeZone();

  const copy = async (value: string, okMessage: string, failMessage: string) => {
    try {
      await navigator.clipboard.writeText(value);
      await appToast(okMessage);
    } catch {
      await appToast(failMessage, 'warning');
    }
  };

  const copyLink = (link: string) => copy(link, 'Enlace copiado', 'No se pudo copiar el enlace');
  const copyCode = (code: string) => copy(code, 'Código copiado', 'No se pudo copiar; anótalo a mano');

  /** navigator.share si existe (móvil); si no, o si falla algo distinto a cancelar, copia. */
  const share = async (code: string, link: string | undefined) => {
    if (!navigator.share) return link ? copyLink(link) : copyCode(code);
    try {
      if (link) {
        await navigator.share({ title: 'Aduo', text: 'Únete a nuestro presupuesto en Aduo:', url: link });
      } else {
        await navigator.share({
          title: 'Aduo',
          text: `Únete a nuestro presupuesto en Aduo con el código ${pretty(code)}`,
        });
      }
    } catch (e) {
      // AbortError = la persona cerró el diálogo de compartir: no es un fallo.
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        await (link ? copyLink(link) : copyCode(code));
      }
    }
  };

  if (state.code && state.expiresAt) {
    const { code, link } = state;
    return (
      <section className="card grid gap-4" aria-labelledby="h-code">
        <h2 id="h-code">{link ? 'Tu enlace de invitación' : 'Tu código'}</h2>
        {link ? (
          <p className="text-muted">
            Envíaselo a tu pareja: lo abre, crea su cuenta y queda unida sin escribir nada.
          </p>
        ) : null}
        <p
          className="rounded-md bg-accent-soft py-4 text-center text-[32px] font-extrabold tracking-[0.15em] text-ink"
          aria-label={`Código: ${code.split('').join(' ')}`}
        >
          {pretty(code)}
        </p>
        <p className="text-[13px] font-semibold text-muted" role="status">
          Válido hasta el {formatExpiry(state.expiresAt, locale, timeZone)}. Sirve una sola vez. Solo se muestra esta vez: si lo pierdes,
          genera otro.
        </p>
        <div className="grid grid-cols-2 gap-2">
          {link ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyLink(link)}>
              <Link2 size={20} aria-hidden="true" />
              Copiar enlace
            </button>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyCode(code)}>
              <Copy size={20} aria-hidden="true" />
              Copiar
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => share(code, link)}>
            <Share size={20} aria-hidden="true" />
            Compartir
          </button>
        </div>
        {link ? (
          <button type="button" className="btn btn-ghost btn-sm justify-self-center" onClick={() => copyCode(code)}>
            <Copy size={20} aria-hidden="true" />
            Copiar solo el código
          </button>
        ) : null}
      </section>
    );
  }

  return (
    <form action={action} className="card grid gap-4" aria-labelledby="h-gen">
      <div className="flex items-center gap-3">
        <span className="icon-box" aria-hidden="true">
          <KeyRound size={24} />
        </span>
        <h2 id="h-gen">Invitar con un enlace</h2>
      </div>
      <p className="text-muted">
        Generamos un enlace para tu pareja: lo abre, crea su cuenta y queda unida. También puede elegir &quot;Tengo un
        código&quot; y escribirlo. Dura 48 horas y sirve una sola vez.
      </p>
      <FormError message={state.error} />
      <SubmitButton pendingText="Generando...">Generar enlace</SubmitButton>
    </form>
  );
}
