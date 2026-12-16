import 'server-only';
import webpush from 'web-push';
import { vapidSubject } from './push-config';
import { siteOrigin } from './site-url';
import { buildPushMessage, type PushEvent } from './push-message';
import type { ServerSupabase } from './supabase/server';

/**
 * Envio de avisos push (Web Push / VAPID). Solo servidor.
 *
 * Seguridad: la clave VAPID PRIVADA vive solo en VAPID_PRIVATE_KEY (nunca en NEXT_PUBLIC_*). Los dispositivos destino salen de
 * public.partner_push_targets (SOLO la pareja activa de la sesion; nunca dispositivos propios ni de otras parejas). El mensaje
 * se arma con push-message.ts (limpio, recortado, sin la nota libre del gasto).
 * Robustez: NUNCA lanza. Un aviso que falla no debe romper el guardado del gasto, el aporte o la confirmacion.
 */
const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;

export function pushConfigured(): boolean {
  return Boolean(PUBLIC_KEY && PRIVATE_KEY);
}

let configured = false;
function configure(): boolean {
  if (!pushConfigured()) return false;
  if (!configured) {
    webpush.setVapidDetails(vapidSubject(process.env.VAPID_SUBJECT, siteOrigin()), PUBLIC_KEY!, PRIVATE_KEY!);
    configured = true;
  }
  return true;
}

export interface NotifyInput {
  event: PushEvent;
  /** Monto en unidades (no centavos) para filtrar por el minimo de cada destinatario. */
  amount: number;
  /** Texto del monto ya formateado con la moneda de la pareja. */
  amountText: string;
  actorName: string;
  /** Categoria (gasto / gasto fijo) o nombre de la meta (aporte). */
  subject: string;
}

const SEND_TIMEOUT_MS = 5000;

/** Avisa a la(s) otra(s) persona(s) ACTIVA(s) de la pareja de la sesion. No lanza nunca. */
export async function notifyPartners(supabase: ServerSupabase, input: NotifyInput): Promise<void> {
  try {
    if (!configure()) return;
    const { data: targets, error } = await supabase.rpc('partner_push_targets', {
      p_event: input.event,
      p_amount: Number.isFinite(input.amount) ? input.amount : 0,
    });
    if (error || !targets || targets.length === 0) return;

    await Promise.allSettled(
      targets.map(async (t) => {
        const payload = buildPushMessage({
          event: input.event,
          actorName: input.actorName,
          amountText: input.amountText,
          subject: input.subject,
          showAmounts: t.show_amounts,
        });
        try {
          await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, JSON.stringify(payload), {
            TTL: 60 * 60 * 24,
            urgency: 'normal',
            timeout: SEND_TIMEOUT_MS,
          });
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          // 404/410: el dispositivo ya no existe (desinstalo la app o revoco el permiso): se retira.
          if (status === 404 || status === 410) await supabase.rpc('prune_push_subscription', { p_endpoint: t.endpoint });
        }
      }),
    );
  } catch {
    /* un aviso fallido nunca debe afectar la accion del usuario */
  }
}

/** Aviso de prueba a UN dispositivo propio (Ajustes). Devuelve false si no se pudo enviar. */
export async function sendTestPush(sub: { endpoint: string; p256dh: string; auth: string }): Promise<boolean> {
  try {
    if (!configure()) return false;
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify({ title: 'Aduo', body: 'Los avisos funcionan en este dispositivo.', tag: 'aduo-test', url: '/ajustes' }),
      { TTL: 300, urgency: 'high', timeout: SEND_TIMEOUT_MS },
    );
    return true;
  } catch {
    return false;
  }
}
