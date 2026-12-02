'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { BadgeCheck, Compass, Copy, Download, EllipsisVertical, Share, SquarePlus, type LucideIcon } from 'lucide-react';
import { appToast } from '@/lib/dialogs';

type Platform = 'ios' | 'android';

/** Evento no estandar de Chromium (no esta en lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface Env {
  platform: Platform;
  standalone: boolean;
  iosNotSafari: boolean;
}

function detect(): Env {
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  // Chrome/Firefox/Edge en iOS y navegadores embebidos (Instagram, Facebook...) no instalan PWA.
  const iosNotSafari = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS|Instagram|FBAN|FBAV|Line\//.test(ua);
  return { platform: isIOS ? 'ios' : 'android', standalone, iosNotSafari };
}

function Step({ Icon, children }: { Icon: LucideIcon; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 rounded-md bg-surface p-4 shadow-1">
      <span className="icon-box" aria-hidden="true">
        <Icon size={24} />
      </span>
      <span className="pt-2.5">{children}</span>
    </li>
  );
}

// El entorno no cambia durante la vida de la pagina: se detecta una vez y se cachea
// (useSyncExternalStore exige un snapshot estable).
let cachedEnv: Env | null = null;
const getEnv = (): Env => (cachedEnv ??= detect());
const getServerEnv = (): Env | null => null;
const noopSubscribe = () => () => {};

export function InstallGuide() {
  const env = useSyncExternalStore<Env | null>(noopSubscribe, getEnv, getServerEnv);
  const [chosen, setChosen] = useState<Platform | null>(null);
  const [installed, setInstalled] = useState(false);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const platform: Platform = chosen ?? env?.platform ?? 'android';
  const setPlatform = setChosen;

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (env?.standalone || installed) {
    return (
      <div className="card flex items-center gap-3" role="status">
        <BadgeCheck size={32} className="flex-none text-ok" aria-hidden="true" />
        <p className="font-bold">Ya está instalada. Ábrela desde tu pantalla de inicio.</p>
      </div>
    );
  }

  const install = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    setInstallEvent(null);
    if (choice.outcome === 'accepted') await appToast('Instalando Pareja');
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      await appToast('Enlace copiado');
    } catch {
      await appToast('No se pudo copiar el enlace', 'warning');
    }
  };

  return (
    <div className="grid gap-3">
      <div className="seg" role="group" aria-label="Tipo de teléfono">
        <button type="button" aria-pressed={platform === 'ios'} onClick={() => setPlatform('ios')}>
          iPhone
        </button>
        <button type="button" aria-pressed={platform === 'android'} onClick={() => setPlatform('android')}>
          Android
        </button>
      </div>

      {platform === 'ios' ? (
        <>
          {env?.iosNotSafari ? (
            <div className="flex items-center gap-3 rounded-md border-l-4 border-warn-fill bg-warn-soft p-3" role="status">
              <p className="flex-1">Copia el enlace y ábrelo en Safari.</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={copyLink}>
                <Copy size={20} aria-hidden="true" />
                Copiar
              </button>
            </div>
          ) : null}
          <ol className="grid gap-3" aria-label="Pasos para iPhone">
            <Step Icon={Compass}>
              Abre la app en <strong>Safari</strong> (no en Chrome ni dentro de otra app).
            </Step>
            <Step Icon={Share}>
              Toca <strong>Compartir</strong> en la barra de Safari.
            </Step>
            <Step Icon={SquarePlus}>
              Toca <strong>Añadir a pantalla de inicio</strong>.
            </Step>
            <Step Icon={BadgeCheck}>
              Toca <strong>Añadir</strong> y ábrela desde el nuevo icono.
            </Step>
          </ol>
          <p className="text-[13px] font-semibold text-muted">Requiere iOS 16.4 o superior para recibir avisos.</p>
        </>
      ) : (
        <>
          <button type="button" className="btn btn-primary" onClick={install} disabled={!installEvent}>
            <Download size={24} aria-hidden="true" />
            Instalar app
          </button>
          {!installEvent ? (
            <p className="text-[13px] font-semibold text-muted">
              Si el botón no se activa, sigue estos pasos en Chrome:
            </p>
          ) : null}
          <ol className="grid gap-3" aria-label="Pasos para Android">
            <Step Icon={EllipsisVertical}>
              Toca el <strong>menú</strong> de Chrome (tres puntos).
            </Step>
            <Step Icon={Download}>
              Elige <strong>Instalar aplicación</strong> o <strong>Añadir a pantalla de inicio</strong>.
            </Step>
            <Step Icon={BadgeCheck}>
              Toca <strong>Instalar</strong>.
            </Step>
          </ol>
        </>
      )}
    </div>
  );
}
