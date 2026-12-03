'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { PiggyBank, Receipt, Scale, UserCheck, UserMinus, UserPlus, Wallet, X, type LucideIcon } from 'lucide-react';
import { useMoney } from '@/components/money/MoneyProvider';
import { createClient } from '@/lib/supabase/client';
import { LEFT_REDIRECT_PATH } from '@/lib/leave-couple';
import {
  REALTIME_EVENTS,
  REALTIME_RECONNECT_EVENT,
  coupleTopic,
  isSelfLeave,
  parseRealtimeEvent,
  realtimeMessage,
  type RealtimeEvent,
} from '@/lib/realtime/events';
import {
  REFRESH_DEBOUNCE_MS,
  RESUME_RECONNECT_MS,
  backoffDelay,
  createDebouncer,
} from '@/lib/realtime/schedule';

const TOAST_MS = 4_500;
const MAX_TOASTS = 3;

const ICONS: Record<RealtimeEvent['type'], LucideIcon> = {
  expense: Receipt,
  income_adjustment: Wallet,
  member_joined: UserPlus,
  member_profile_completed: UserCheck,
  member_left: UserMinus,
  settings_changed: PiggyBank,
  category_shared_changed: Scale,
};

interface Toast {
  id: number;
  text: string;
  icon: LucideIcon;
}

/**
 * Tiempo real de la pareja: escucha el canal Broadcast privado `couple:<id>` y, ante un cambio del otro
 * miembro, refresca los datos del servidor (router.refresh con debounce) y muestra un aviso breve.
 * coupleId/userId vienen del layout de servidor (sesion validada), nunca de URL ni almacenamiento local.
 * Sin canal (error, iOS en segundo plano, sin red) el respaldo es refrescar al volver/reconectar.
 */
export function RealtimeProvider({ coupleId, userId }: { coupleId: string; userId: string }) {
  const router = useRouter();
  const money = useMoney();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer !== undefined) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (evt: RealtimeEvent) => {
      const id = ++nextId.current;
      setToasts((list) => [...list, { id, text: realtimeMessage(evt, money), icon: ICONS[evt.type] }].slice(-MAX_TOASTS));
      toastTimers.current.set(
        id,
        setTimeout(() => dismiss(id), TOAST_MS),
      );
    },
    [dismiss, money],
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const supabase = createClient();
    const topic = coupleTopic(coupleId);
    const session = { coupleId, userId };
    const refresh = createDebouncer(() => router.refresh(), REFRESH_DEBOUNCE_MS);

    let disposed = false;
    let channel: RealtimeChannel | null = null;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let connecting = false;
    let hiddenAt: number | null = null;

    const clearRetry = () => {
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      retryTimer = undefined;
    };

    const dropChannel = async () => {
      const old = channel;
      channel = null;
      if (old) await supabase.removeChannel(old);
    };

    const scheduleRetry = () => {
      if (disposed || retryTimer !== undefined) return;
      const delay = backoffDelay(attempt);
      // Agotado: queda el respaldo (visibilitychange/online/pageshow reinician el ciclo).
      if (delay === null) return;
      attempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void connect();
      }, delay);
    };

    async function connect(): Promise<void> {
      if (disposed || connecting) return;
      connecting = true;
      clearRetry();
      try {
        await dropChannel();
        // supabase.channel() reutiliza un canal vivo con el mismo topic: se quita cualquiera que haya quedado
        // (p.ej. de un montaje anterior cuyo removeChannel aun no termino) para no duplicar suscripciones.
        for (const stale of supabase.getChannels()) {
          if (stale.topic === `realtime:${topic}`) await supabase.removeChannel(stale);
        }
        // Token del usuario para el canal privado (la politica RLS de realtime.messages lo evalua).
        await supabase.realtime.setAuth();
        if (disposed) return;

        const ch = supabase.channel(topic, { config: { private: true } });
        for (const name of REALTIME_EVENTS) {
          ch.on('broadcast', { event: name }, (message) => {
            if (disposed || channel !== ch) return;
            const evt = parseRealtimeEvent(name, message.payload, session);
            if (!evt) return;
            // El servidor dice que ESTE usuario salio (no deberia llegar: la accion ya navega): cerrar el canal y salir.
            if (isSelfLeave(evt)) {
              disposed = true;
              clearRetry();
              refresh.cancel();
              void supabase.removeChannel(ch).finally(() => router.replace(LEFT_REDIRECT_PATH));
              return;
            }
            refresh.call();
            pushToast(evt);
          });
        }
        channel = ch;
        const wasRetry = attempt > 0;
        ch.subscribe((status) => {
          if (disposed || channel !== ch) return;
          if (status === 'SUBSCRIBED') {
            // Tras un corte pudo perderse algun evento: se refresca una vez.
            if (wasRetry) refresh.call();
            attempt = 0;
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            scheduleRetry();
          }
        });
      } catch {
        scheduleRetry();
      } finally {
        connecting = false;
      }
    }

    /** Volver a primer plano, recuperar red o reabrir la PWA: refrescar y, si hace falta, rehacer el canal. */
    const resume = (force: boolean) => {
      if (disposed) return;
      refresh.call();
      if (force || channel?.state !== 'joined') {
        attempt = 0;
        void connect();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const longAway = hiddenAt !== null && Date.now() - hiddenAt >= RESUME_RECONNECT_MS;
      hiddenAt = null;
      resume(longAway);
    };
    const onOnline = () => resume(true);
    // Un componente propio cerro el canal (salir de la pareja) y la salida fallo: se rehace.
    const onReconnect = () => resume(true);
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) resume(true);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener(REALTIME_RECONNECT_EVENT, onReconnect);
    void connect();

    return () => {
      disposed = true;
      clearRetry();
      refresh.cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener(REALTIME_RECONNECT_EVENT, onReconnect);
      void dropChannel();
    };
  }, [coupleId, userId, router, pushToast]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 z-toast mx-auto flex w-full max-w-app flex-col gap-2 px-4"
      style={{ bottom: 'calc(104px + env(safe-area-inset-bottom))' }}
    >
      {toasts.map(({ id, text, icon: Icon }) => (
        <div
          key={id}
          className="rt-toast pointer-events-auto flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink shadow-2"
        >
          <Icon className="h-5 w-5 shrink-0 text-accent" aria-hidden="true" focusable="false" />
          <p className="min-w-0 flex-1 break-words">{text}</p>
          <button
            type="button"
            onClick={() => dismiss(id)}
            className="-mr-1 inline-flex min-h-tap min-w-tap shrink-0 items-center justify-center rounded-sm text-muted"
            aria-label="Cerrar aviso"
          >
            <X className="h-4 w-4" aria-hidden="true" focusable="false" />
          </button>
        </div>
      ))}
    </div>
  );
}
