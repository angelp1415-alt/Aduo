import { describe, expect, it } from 'vitest';
import { buildPushMessage, cleanForPush } from './push-message';

const base = { actorName: 'Lisbeth', amountText: 'RD$ 1,250.50', subject: 'Alimentación', showAmounts: true };

describe('buildPushMessage', () => {
  it('gasto nuevo con monto', () => {
    expect(buildPushMessage({ ...base, event: 'expense' })).toEqual({
      title: 'Aduo',
      body: 'Lisbeth registró RD$ 1,250.50 en Alimentación',
      tag: 'aduo-expense',
      url: '/gastos',
    });
  });
  it('sin montos si el destinatario los oculta', () => {
    expect(buildPushMessage({ ...base, event: 'expense', showAmounts: false }).body).toBe('Lisbeth registró un gasto en Alimentación');
    expect(buildPushMessage({ ...base, event: 'goal', showAmounts: false }).body).toBe('Lisbeth hizo un aporte a la meta Alimentación');
  });
  it('gasto fijo confirmado y aporte a meta', () => {
    expect(buildPushMessage({ ...base, event: 'recurring', subject: 'Luz' })).toMatchObject({
      body: 'Lisbeth confirmó el gasto fijo Luz: RD$ 1,250.50',
      url: '/gastos',
      tag: 'aduo-recurring',
    });
    expect(buildPushMessage({ ...base, event: 'goal', subject: 'Viaje' })).toMatchObject({
      body: 'Lisbeth aportó RD$ 1,250.50 a la meta Viaje',
      url: '/metas',
    });
  });
  it('limpia saltos de linea, controles y recorta lo largo', () => {
    const r = buildPushMessage({ ...base, event: 'expense', actorName: 'Ana\nMaría\u0007', subject: 'x'.repeat(200) });
    expect(r.body).not.toMatch(/[\n\u0007]/);
    expect(r.body.length).toBeLessThanOrEqual(140);
    expect(r.body.startsWith('Ana María registró')).toBe(true);
  });
  it('valores vacios usan textos neutros', () => {
    expect(buildPushMessage({ ...base, event: 'expense', actorName: '  ', subject: '' }).body).toBe('Tu pareja registró RD$ 1,250.50 en una categoría');
  });
  it('cleanForPush', () => {
    expect(cleanForPush('  a   b  ')).toBe('a b');
    expect(cleanForPush('abcdefghij', 5)).toBe('abcd…');
  });
});
