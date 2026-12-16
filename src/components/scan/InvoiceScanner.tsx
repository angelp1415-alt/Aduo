'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ImageUp, Link2, LoaderCircle } from 'lucide-react';
import { Sheet } from '@/components/ui/Sheet';
import { decodeCanvas, decodeImageFile, drawToCanvas, MAX_IMAGE_BYTES } from '@/lib/qr-decode';

/**
 * "Escanear factura": camara en vivo + foto del QR + pegar el enlace. Solo entrega el TEXTO leido a `onScan`; quien la usa
 * lo valida en el servidor. La camara se apaga al cerrar, al leer un QR y al desmontar (sin pistas colgadas).
 */
export function InvoiceScanner({
  open,
  onClose,
  onScan,
}: {
  open: boolean;
  onClose: () => void;
  onScan: (text: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<'idle' | 'starting' | 'scanning' | 'denied' | 'unsupported'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [busyFile, setBusyFile] = useState(false);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const finish = useCallback(
    (text: string) => {
      stopCamera();
      onScan(text);
    },
    [onScan, stopCamera],
  );

  // Camara: solo mientras la hoja esta abierta.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let timer: number | undefined;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unsupported');
        return;
      }
      setStatus('starting');
      setMessage(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        setStatus('scanning');

        const canvas = (canvasRef.current ??= document.createElement('canvas'));
        let busy = false;
        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          if (!busy && videoRef.current.readyState >= 2 && videoRef.current.videoWidth > 0) {
            busy = true;
            try {
              const v = videoRef.current;
              if (drawToCanvas(v, v.videoWidth, v.videoHeight, canvas)) {
                const text = await decodeCanvas(canvas);
                if (text && !cancelled) {
                  cancelled = true;
                  finish(text);
                  return;
                }
              }
            } finally {
              busy = false;
            }
          }
          timer = window.setTimeout(tick, 150);
        };
        void tick();
      } catch (err) {
        if (cancelled) return;
        setStatus(err instanceof DOMException && err.name === 'NotAllowedError' ? 'denied' : 'unsupported');
      }
    }

    void start();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      stopCamera();
      setStatus('idle');
    };
  }, [open, finish, stopCamera]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    if (!file.type.startsWith('image/')) return setMessage('Elige una foto.');
    if (file.size > MAX_IMAGE_BYTES) return setMessage('La foto es demasiado grande (máximo 8 MB).');
    setBusyFile(true);
    try {
      const text = await decodeImageFile(file);
      if (text) finish(text);
      else setMessage('No encontramos un código QR en esa foto. Acércate y que se vea completo.');
    } catch {
      setMessage('No pudimos abrir esa foto.');
    } finally {
      setBusyFile(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Escanear factura">
      <div className="grid gap-3">
        <div className="relative overflow-hidden rounded-lg bg-black" style={{ aspectRatio: '4 / 3' }}>
          <video ref={videoRef} className="h-full w-full object-cover" playsInline muted aria-label="Vista de la cámara" />
          {status === 'scanning' ? (
            <div className="pointer-events-none absolute inset-8 rounded-lg border-2 border-white/80" aria-hidden="true" />
          ) : (
            <div className="absolute inset-0 grid place-items-center p-4 text-center text-white">
              {status === 'starting' ? (
                <span className="inline-flex items-center gap-2">
                  <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> Abriendo la cámara...
                </span>
              ) : status === 'denied' ? (
                <span>Permite el uso de la cámara en tu navegador, o usa una de las opciones de abajo.</span>
              ) : status === 'unsupported' ? (
                <span>Este dispositivo no permite usar la cámara aquí. Usa una foto o pega el enlace.</span>
              ) : null}
            </div>
          )}
        </div>
        <p className="text-[13px] font-semibold text-muted" role="status">
          {status === 'scanning' ? 'Apunta al código QR de la factura. Se lee solo.' : 'Escanea el QR de una factura electrónica.'}
        </p>
        {message ? (
          <p className="form-error" role="alert">
            {message}
          </p>
        ) : null}

        <label className="btn btn-secondary cursor-pointer">
          {busyFile ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <ImageUp size={20} aria-hidden="true" />}
          Subir una foto del QR
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const text = link.trim();
            if (text) finish(text);
          }}
        >
          <label className="label" htmlFor="invoice-link">
            <Link2 size={16} className="mr-1 inline" aria-hidden="true" />
            O pega el enlace de la factura
          </label>
          <input
            id="invoice-link"
            className="input"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://ecf.dgii.gov.do/..."
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <button type="submit" className="btn btn-ghost" disabled={!link.trim()}>
            <Camera size={20} aria-hidden="true" />
            Usar enlace
          </button>
        </form>
      </div>
    </Sheet>
  );
}
