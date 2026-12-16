import { describe, expect, it } from 'vitest';
import { parseInvoiceQr } from './invoice-qr';

const STD =
  'https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=131880681&RncComprador=101010101&ENCF=E310000000001&FechaEmision=05-12-2026&MontoTotal=1250.50&FechaFirma=05-12-2026%2010:30:00&CodigoSeguridad=AbC123';
const FC = 'https://fc.dgii.gov.do/eCF/ConsultaTimbreFC?RNCEmisor=131880681&ENCF=E320000000123&MontoTotal=980.00&CodigoSeguridad=Z9y8X7';

describe('parseInvoiceQr: facturas validas', () => {
  it('e-CF estandar: RNC, comprobante, monto en centavos y fecha', () => {
    const r = parseInvoiceQr(STD);
    expect(r).toEqual({
      ok: true,
      invoice: { rnc: '131880681', ncf: 'E310000000001', amountCents: 125_050, date: '2026-12-05', isConsumer: false },
    });
  });
  it('factura de consumo (fc): sin fecha', () => {
    const r = parseInvoiceQr(FC);
    expect(r).toEqual({
      ok: true,
      invoice: { rnc: '131880681', ncf: 'E320000000123', amountCents: 98_000, date: null, isConsumer: true },
    });
  });
  it('acepta RNC de 11 digitos (cedula), montos sin decimales o con uno y parametros en otra capitalizacion', () => {
    const url = 'https://ecf.dgii.gov.do/certecf/consultatimbre?rncemisor=00112345678&encf=e310000000009&montototal=75.5';
    const r = parseInvoiceQr(url);
    expect(r.ok && r.invoice.amountCents).toBe(7_550);
    expect(r.ok && r.invoice.ncf).toBe('E310000000009');
    const whole = parseInvoiceQr(STD.replace('1250.50', '300'));
    expect(whole.ok && whole.invoice.amountCents).toBe(30_000);
  });
  it('ignora espacios alrededor', () => {
    expect(parseInvoiceQr(`  ${STD}\n`).ok).toBe(true);
  });
});

describe('parseInvoiceQr: rechazos', () => {
  it('vacio y no-URL', () => {
    expect(parseInvoiceQr('')).toEqual({ ok: false, error: 'empty' });
    expect(parseInvoiceQr('   ')).toEqual({ ok: false, error: 'empty' });
    expect(parseInvoiceQr('hola mundo')).toEqual({ ok: false, error: 'not_url' });
    expect(parseInvoiceQr('x'.repeat(5000))).toEqual({ ok: false, error: 'not_url' });
  });
  it('solo https y solo los dos hosts exactos de la DGII', () => {
    for (const bad of [
      STD.replace('https:', 'http:'),
      STD.replace('ecf.dgii.gov.do', 'evil.com'),
      STD.replace('ecf.dgii.gov.do', 'ecf.dgii.gov.do.evil.com'),
      STD.replace('ecf.dgii.gov.do', 'evilecf.dgii.gov.do'),
      STD.replace('ecf.dgii.gov.do', 'ecf.dgii.gov.do:8443'),
      STD.replace('https://', 'https://user:pass@'),
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
    ]) {
      expect(parseInvoiceQr(bad).ok, bad).toBe(false);
    }
  });
  it('la ruta debe ser de consulta de timbre', () => {
    expect(parseInvoiceQr(STD.replace('ConsultaTimbre', 'Otra')).ok).toBe(false);
  });
  it('faltan datos', () => {
    expect(parseInvoiceQr(STD.replace('MontoTotal=1250.50&', '')).ok).toBe(false);
    expect(parseInvoiceQr('https://ecf.dgii.gov.do/ecf/ConsultaTimbre?RncEmisor=131880681')).toEqual({ ok: false, error: 'missing' });
  });
  it('RNC, comprobante, monto y fecha invalidos', () => {
    expect(parseInvoiceQr(STD.replace('131880681', '12ab')).ok).toBe(false);
    expect(parseInvoiceQr(STD.replace('E310000000001', 'X1')).ok).toBe(false);
    for (const amount of ['0', '0.00', '-5', '1e3', '12.345', 'abc', '1,250.50', '']) {
      expect(parseInvoiceQr(STD.replace('1250.50', amount)).ok, amount).toBe(false);
    }
    expect(parseInvoiceQr(STD.replace('05-12-2026', '31-02-2026'))).toEqual({ ok: false, error: 'date' });
    expect(parseInvoiceQr(STD.replace('05-12-2026', '2026-12-05'))).toEqual({ ok: false, error: 'date' });
  });
});
