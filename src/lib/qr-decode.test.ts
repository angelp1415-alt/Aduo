import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { parseInvoiceQr } from './invoice-qr';

/** Dibuja un QR real como pixeles RGBA (con zona silenciosa) para probar el decodificador sin camara. */
function qrPixels(text: string, scale = 6, margin = 4) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const size = (n + margin * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.modules.get(x, y)) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + margin) * scale + dy) * size + (x + margin) * scale + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  return { data, size };
}

const URL_OK =
  'https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=131880681&RncComprador=101010101&ENCF=E310000000001&FechaEmision=05-12-2026&MontoTotal=1250.50&FechaFirma=05-12-2026%2010:30:00&CodigoSeguridad=AbC123';

describe('QR real -> jsQR -> parseInvoiceQr', () => {
  it('decodifica el QR de una factura y se interpreta', () => {
    const { data, size } = qrPixels(URL_OK);
    const decoded = jsQR(data, size, size);
    expect(decoded?.data).toBe(URL_OK);
    const parsed = parseInvoiceQr(decoded?.data ?? '');
    expect(parsed.ok && parsed.invoice.amountCents).toBe(125_050);
  });
  it('un QR de otra cosa se decodifica pero se rechaza como factura', () => {
    const { data, size } = qrPixels('https://evil.example/ConsultaTimbre?RncEmisor=131880681&ENCF=E310000000001&MontoTotal=1');
    const decoded = jsQR(data, size, size);
    expect(decoded?.data).toBeTruthy();
    expect(parseInvoiceQr(decoded?.data ?? '')).toEqual({ ok: false, error: 'host' });
  });
  it('una imagen en blanco no tiene QR', () => {
    const size = 100;
    expect(jsQR(new Uint8ClampedArray(size * size * 4).fill(255), size, size)).toBeNull();
  });
});
