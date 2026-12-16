/**
 * Decodifica un QR desde una imagen o un cuadro de video (SOLO en el navegador). Usa BarcodeDetector cuando existe
 * (Chrome/Android) y jsQR (JavaScript puro) como respaldo (Safari, Firefox, imagenes). Devuelve el TEXTO del QR; no lo interpreta.
 */
import jsQR from 'jsqr';

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

let detector: BarcodeDetectorLike | null | undefined;

function nativeDetector(): BarcodeDetectorLike | null {
  if (detector !== undefined) return detector;
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  try {
    detector = Ctor ? new Ctor({ formats: ['qr_code'] }) : null;
  } catch {
    detector = null;
  }
  return detector;
}

/** Lado maximo del lienzo de analisis: suficiente para un QR y barato en CPU. */
const MAX_SIDE = 1280;

export function drawToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  canvas: HTMLCanvasElement,
): CanvasRenderingContext2D | null {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx;
}

/** Texto del primer QR del lienzo, o null. */
export async function decodeCanvas(canvas: HTMLCanvasElement): Promise<string | null> {
  const native = nativeDetector();
  if (native) {
    try {
      const found = await native.detect(canvas);
      if (found[0]?.rawValue) return found[0].rawValue;
    } catch {
      /* cae al respaldo */
    }
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Lee un QR de un archivo de imagen (foto de la factura). */
export async function decodeImageFile(file: File): Promise<string | null> {
  if (!file.type.startsWith('image/') || file.size > MAX_IMAGE_BYTES) return null;
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    if (!drawToCanvas(bitmap, bitmap.width, bitmap.height, canvas)) return null;
    return await decodeCanvas(canvas);
  } finally {
    bitmap.close();
  }
}
