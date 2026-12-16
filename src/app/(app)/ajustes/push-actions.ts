'use server';

import { z } from 'zod';
import { dbErrorMessage } from '@/lib/errors';
import { fromCents } from '@/lib/money';
import { getMoneyFormat } from '@/lib/money-server';
import { sendTestPush, pushConfigured } from '@/lib/push';
import { requireMembership } from '@/lib/session';
import { moneyField } from '@/lib/validation';

export interface PushResult {
  ok?: boolean;
  error?: string;
}

const base64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/, { error: 'Clave no válida' });
const subscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/, error: 'Dispositivo no válido' }).max(1000),
  p256dh: base64url.min(20).max(200),
  auth: base64url.min(8).max(100),
  userAgent: z.string().max(300).optional(),
});

/** Registra ESTE dispositivo para la persona de la sesion (si el navegador era de otra cuenta, pasa a la actual). */
export async function savePushSubscriptionAction(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}): Promise<PushResult> {
  const s = await requireMembership();
  const parsed = subscriptionSchema.safeParse(input);
  if (!parsed.success) return { error: 'No pudimos registrar este dispositivo.' };
  const { error } = await s.supabase.rpc('save_push_subscription', {
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.p256dh,
    p_auth: parsed.data.auth,
    p_user_agent: parsed.data.userAgent ?? null,
  });
  if (error) return { error: dbErrorMessage(error) };
  return { ok: true };
}

export async function removePushSubscriptionAction(endpoint: string): Promise<PushResult> {
  const s = await requireMembership();
  const parsed = z.url({ protocol: /^https$/ }).safeParse(endpoint);
  if (!parsed.success) return { ok: true };
  const { error } = await s.supabase.from('push_subscriptions').delete().eq('endpoint', parsed.data).eq('user_id', s.user.id);
  if (error) return { error: dbErrorMessage(error) };
  return { ok: true };
}

export async function savePushPrefsAction(input: {
  onExpense: boolean;
  onRecurring: boolean;
  onGoal: boolean;
  showAmounts: boolean;
  minAmount: string;
}): Promise<PushResult> {
  const s = await requireMembership();
  const money = await getMoneyFormat();
  const min = moneyField({ positive: false, emptyAsZero: true }, money).safeParse(input.minAmount ?? '');
  if (!min.success) return { error: min.error.issues[0]?.message ?? 'Monto mínimo no válido' };
  const { error } = await s.supabase.from('notification_prefs').upsert(
    {
      user_id: s.user.id,
      on_expense: !!input.onExpense,
      on_recurring: !!input.onRecurring,
      on_goal: !!input.onGoal,
      show_amounts: !!input.showAmounts,
      min_amount: fromCents(min.data),
    },
    { onConflict: 'user_id' },
  );
  if (error) return { error: dbErrorMessage(error) };
  return { ok: true };
}

/** Aviso de prueba al dispositivo indicado, SOLO si es de la persona de la sesion (RLS + filtro). */
export async function sendTestPushAction(endpoint: string): Promise<PushResult> {
  const s = await requireMembership();
  if (!pushConfigured()) return { error: 'Los avisos aún no están activados en el servidor.' };
  const { data, error } = await s.supabase
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth')
    .eq('endpoint', endpoint)
    .eq('user_id', s.user.id)
    .maybeSingle();
  if (error) return { error: dbErrorMessage(error) };
  if (!data) return { error: 'Este dispositivo no está registrado. Actívalo de nuevo.' };
  const ok = await sendTestPush(data);
  return ok ? { ok: true } : { error: 'No pudimos enviar el aviso de prueba. Intenta activar los avisos otra vez.' };
}
