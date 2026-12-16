'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { BellOff, BellRing, Send } from 'lucide-react';
import { useMoney } from '@/components/money/MoneyProvider';
import { Field } from '@/components/ui/Field';
import { Toggle } from '@/components/ui/Toggle';
import { appAlert, appToast } from '@/lib/dialogs';
import {
  removePushSubscriptionAction,
  savePushPrefsAction,
  savePushSubscriptionAction,
  sendTestPushAction,
} from './push-actions';

export interface PushPrefsView {
  onExpense: boolean;
  onRecurring: boolean;
  onGoal: boolean;
  showAmounts: boolean;
  minAmount: string;
}

type Status = 'checking' | 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on';

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Avisos push de ESTE dispositivo + preferencias de la persona. Solo se muestra en parejas con claves configuradas. */
export function PushSettings({ initial }: { initial: PushPrefsView }) {
  const money = useMoney();
  const [status, setStatus] = useState<Status>('checking');
  const [busy, setBusy] = useState(false);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<PushPrefsView>(initial);

  const refresh = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return setStatus(isIos() && !isStandalone() ? 'needs-install' : 'unsupported');
    }
    if (isIos() && !isStandalone()) return setStatus('needs-install');
    if (Notification.permission === 'denied') return setStatus('blocked');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setEndpoint(sub?.endpoint ?? null);
      setStatus(sub && Notification.permission === 'granted' ? 'on' : 'off');
    } catch {
      setStatus('unsupported');
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura del estado del navegador tras hidratar
    void refresh();
  }, [refresh]);

  async function enable() {
    if (busy) return;
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setStatus(permission === 'denied' ? 'blocked' : 'off');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(PUBLIC_KEY) }));
      const json = sub.toJSON();
      const result = await savePushSubscriptionAction({
        endpoint: sub.endpoint,
        p256dh: json.keys?.p256dh ?? '',
        auth: json.keys?.auth ?? '',
        userAgent: navigator.userAgent.slice(0, 300),
      });
      if (!result.ok) {
        await sub.unsubscribe().catch(() => undefined);
        await appAlert('No se pudo activar', result.error ?? 'Inténtalo de nuevo.', 'danger');
        return;
      }
      setEndpoint(sub.endpoint);
      setStatus('on');
      void appToast('Avisos activados en este dispositivo');
    } catch {
      await appAlert('No se pudo activar', 'Este navegador no permitió registrar los avisos. Prueba desde la app instalada.', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await removePushSubscriptionAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setEndpoint(null);
      setStatus('off');
      void appToast('Avisos desactivados en este dispositivo');
    } catch {
      await appAlert('No se pudo desactivar', 'Inténtalo de nuevo.', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    if (!endpoint || busy) return;
    setBusy(true);
    try {
      const result = await sendTestPushAction(endpoint);
      if (result.ok) void appToast('Aviso de prueba enviado');
      else await appAlert('No se pudo enviar', result.error ?? 'Inténtalo de nuevo.', 'danger');
    } catch {
      await appAlert('No se pudo enviar', 'Revisa tu conexión e intenta de nuevo.', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function save(next: PushPrefsView) {
    setPrefs(next);
    try {
      const result = await savePushPrefsAction(next);
      if (!result.ok) await appAlert('No se pudo guardar', result.error ?? 'Inténtalo de nuevo.', 'danger');
    } catch {
      await appAlert('No se pudo guardar', 'Revisa tu conexión e intenta de nuevo.', 'danger');
    }
  }

  return (
    <div className="grid gap-3">
      {status === 'checking' ? <p className="text-muted">Comprobando este dispositivo...</p> : null}
      {status === 'unsupported' ? (
        <p className="text-muted">Este navegador no admite avisos. Prueba con Chrome, Edge o Safari actualizado.</p>
      ) : null}
      {status === 'needs-install' ? (
        <p className="text-muted">
          En iPhone los avisos solo funcionan con Aduo instalada en la pantalla de inicio.{' '}
          <Link href="/instalar" className="font-bold text-accent">
            Cómo instalarla
          </Link>
        </p>
      ) : null}
      {status === 'blocked' ? (
        <p className="text-muted">Bloqueaste los avisos para este sitio. Permítelos en la configuración del navegador y vuelve aquí.</p>
      ) : null}
      {status === 'off' ? (
        <button type="button" className="btn btn-primary justify-self-start" onClick={() => void enable()} disabled={busy}>
          <BellRing size={20} aria-hidden="true" />
          Activar avisos en este dispositivo
        </button>
      ) : null}
      {status === 'on' ? (
        <>
          <p className="flex items-center gap-2 font-bold text-ok">
            <BellRing size={20} aria-hidden="true" /> Avisos activados en este dispositivo
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void sendTest()} disabled={busy}>
              <Send size={18} aria-hidden="true" />
              Enviar aviso de prueba
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void disable()} disabled={busy}>
              <BellOff size={18} aria-hidden="true" />
              Desactivar
            </button>
          </div>
        </>
      ) : null}

      <div className="grid gap-2">
        <Toggle id="avisos-gasto" label="Cuando tu pareja registra un gasto" checked={prefs.onExpense} onChange={(v) => void save({ ...prefs, onExpense: v })} />
        <Toggle id="avisos-fijo" label="Cuando confirma un gasto fijo" checked={prefs.onRecurring} onChange={(v) => void save({ ...prefs, onRecurring: v })} />
        <Toggle id="avisos-meta" label="Cuando aporta a una meta" checked={prefs.onGoal} onChange={(v) => void save({ ...prefs, onGoal: v })} />
        <Toggle
          id="avisos-montos"
          label="Mostrar el monto en el aviso"
          hint="Si lo apagas, el aviso dice «registró un gasto» sin la cifra, útil si otros ven tu pantalla bloqueada."
          checked={prefs.showAmounts}
          onChange={(v) => void save({ ...prefs, showAmounts: v })}
        />
        <Field
          id="avisos-minimo"
          name="minAmount"
          label={`Avisar solo desde este monto (${money.symbol})`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          hint="Déjalo en 0 para recibir todos los avisos."
          value={prefs.minAmount}
          onChange={(e) => setPrefs({ ...prefs, minAmount: e.target.value })}
          onBlur={() => void save(prefs)}
        />
      </div>
    </div>
  );
}
