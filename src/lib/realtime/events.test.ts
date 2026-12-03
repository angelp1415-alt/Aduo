import { describe, expect, it } from 'vitest';
import { makeMoneyFormat } from '@/lib/money';
import { coupleTopic, isSelfLeave, parseRealtimeEvent, realtimeMessage, type RealtimeEvent } from './events';

const DOP = makeMoneyFormat('DOP', 'es-DO');

const COUPLE = '11111111-1111-4111-8111-111111111111';
const OTHER_COUPLE = '22222222-2222-4222-8222-222222222222';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARTNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ROW = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CAT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const session = { coupleId: COUPLE, userId: ME };

const expense = (over: Record<string, unknown> = {}) => ({
  op: 'INSERT',
  id: ROW,
  couple_id: COUPLE,
  amount: 1500,
  category_id: CAT,
  category: 'Comida',
  actor_id: PARTNER,
  actor_name: 'Ana',
  ...over,
});

const income = (over: Record<string, unknown> = {}) => ({
  op: 'INSERT',
  id: ROW,
  couple_id: COUPLE,
  member_id: PARTNER,
  kind: 'sumar',
  amount: 5000,
  label: 'Bono',
  actor_id: PARTNER,
  actor_name: 'Ana',
  ...over,
});

const parseMsg = (event: string, payload: unknown) => {
  const evt = parseRealtimeEvent(event, payload, session);
  return evt ? realtimeMessage(evt, DOP) : null;
};

describe('coupleTopic', () => {
  it('usa el formato couple:<uuid en minusculas> que exige la politica', () => {
    expect(coupleTopic('11111111-1111-4111-8111-11111111ABCD')).toBe('couple:11111111-1111-4111-8111-11111111abcd');
  });
});

describe('parseRealtimeEvent: validacion y descarte', () => {
  it('acepta un gasto de la pareja hecho por el otro miembro', () => {
    expect(parseRealtimeEvent('expense', expense(), session)).toEqual({
      type: 'expense',
      op: 'INSERT',
      amountCents: 150000,
      category: 'Comida',
      actorName: 'Ana',
    });
  });

  it('ignora eventos propios (el emisor tambien recibe su mensaje)', () => {
    expect(parseRealtimeEvent('expense', expense({ actor_id: ME }), session)).toBeNull();
    expect(parseRealtimeEvent('income_adjustment', income({ actor_id: ME }), session)).toBeNull();
    const member = { op: 'INSERT', couple_id: COUPLE, user_id: ME, display_name: 'Yo' };
    expect(parseRealtimeEvent('member_joined', member, session)).toBeNull();
  });

  it('compara ids sin distinguir mayusculas', () => {
    expect(parseRealtimeEvent('expense', expense({ actor_id: ME.toUpperCase() }), session)).toBeNull();
    expect(parseRealtimeEvent('expense', expense({ couple_id: COUPLE.toUpperCase() }), session)).not.toBeNull();
  });

  it('ignora eventos de otra pareja', () => {
    expect(parseRealtimeEvent('expense', expense({ couple_id: OTHER_COUPLE }), session)).toBeNull();
    expect(parseRealtimeEvent('income_adjustment', income({ couple_id: OTHER_COUPLE }), session)).toBeNull();
  });

  it('ignora op no permitido, tipos incorrectos y payloads vacios', () => {
    expect(parseRealtimeEvent('expense', expense({ op: 'TRUNCATE' }), session)).toBeNull();
    expect(parseRealtimeEvent('expense', expense({ amount: 'mucho' }), session)).toBeNull();
    expect(parseRealtimeEvent('expense', expense({ id: 'no-uuid' }), session)).toBeNull();
    expect(parseRealtimeEvent('expense', null, session)).toBeNull();
    expect(parseRealtimeEvent('expense', 'texto', session)).toBeNull();
    expect(parseRealtimeEvent('income_adjustment', income({ kind: 'multiplicar' }), session)).toBeNull();
  });

  it('ignora eventos desconocidos', () => {
    expect(parseRealtimeEvent('budget', expense(), session)).toBeNull();
  });

  it('member_joined admite INSERT y UPDATE (reingreso) pero no DELETE; member_profile_completed solo UPDATE', () => {
    const base = { couple_id: COUPLE, user_id: PARTNER, display_name: 'Ana' };
    expect(parseRealtimeEvent('member_joined', { ...base, op: 'INSERT' }, session)).toEqual({
      type: 'member_joined',
      op: 'INSERT',
      displayName: 'Ana',
    });
    expect(parseRealtimeEvent('member_joined', { ...base, op: 'UPDATE' }, session)).toEqual({
      type: 'member_joined',
      op: 'UPDATE',
      displayName: 'Ana',
    });
    expect(parseRealtimeEvent('member_joined', { ...base, op: 'DELETE' }, session)).toBeNull();
    expect(parseRealtimeEvent('member_profile_completed', { ...base, op: 'INSERT' }, session)).toBeNull();
    expect(parseRealtimeEvent('member_profile_completed', { ...base, op: 'UPDATE' }, session)).toEqual({
      type: 'member_profile_completed',
      displayName: 'Ana',
    });
  });

  it('member_left (1100): claves exactas, solo UPDATE, misma pareja', () => {
    const left = { op: 'UPDATE', couple_id: COUPLE, user_id: PARTNER, display_name: 'Ana' };
    expect(parseRealtimeEvent('member_left', left, session)).toEqual({
      type: 'member_left',
      displayName: 'Ana',
      self: false,
    });
    expect(parseRealtimeEvent('member_left', { ...left, op: 'INSERT' }, session)).toBeNull();
    expect(parseRealtimeEvent('member_left', { ...left, op: 'DELETE' }, session)).toBeNull();
    expect(parseRealtimeEvent('member_left', { ...left, couple_id: OTHER_COUPLE }, session)).toBeNull();
    expect(parseRealtimeEvent('member_left', { ...left, user_id: 'no-uuid' }, session)).toBeNull();
    expect(parseRealtimeEvent('member_left', { op: 'UPDATE', couple_id: COUPLE }, session)).toBeNull();
    expect(parseRealtimeEvent('member_left', null, session)).toBeNull();
    // claves extra se descartan
    expect(JSON.stringify(parseRealtimeEvent('member_left', { ...left, monthly_income: 99999 }, session))).not.toContain(
      '99999',
    );
  });

  it('member_left del propio usuario NO se ignora: se marca self para cerrar el canal y salir', () => {
    const own = { op: 'UPDATE', couple_id: COUPLE, user_id: ME, display_name: 'Yo' };
    const evt = parseRealtimeEvent('member_left', own, session);
    expect(evt).toEqual({ type: 'member_left', displayName: 'Yo', self: true });
    expect(evt && isSelfLeave(evt)).toBe(true);
    expect(isSelfLeave({ type: 'member_left', displayName: 'Ana', self: false })).toBe(false);
    expect(isSelfLeave({ type: 'member_joined', op: 'INSERT', displayName: 'Ana' })).toBe(false);
  });

  it('member_joined propio (alta o reingreso) se ignora', () => {
    const own = { couple_id: COUPLE, user_id: ME, display_name: 'Yo' };
    expect(parseRealtimeEvent('member_joined', { ...own, op: 'UPDATE' }, session)).toBeNull();
  });

  it('acepta amount como string numerico y categoria nula (categoria borrada)', () => {
    expect(parseRealtimeEvent('expense', expense({ amount: '250.50', category: null }), session)).toMatchObject({
      amountCents: 25050,
      category: null,
    });
  });

  it('descarta claves extra del payload', () => {
    const evt = parseRealtimeEvent('expense', expense({ note: 'secreto' }), session);
    expect(evt).not.toBeNull();
    expect(JSON.stringify(evt)).not.toContain('secreto');
  });
});

describe('realtimeMessage', () => {
  it('gastos', () => {
    expect(parseMsg('expense', expense())).toBe('Ana agregó Comida RD$ 1,500');
    expect(parseMsg('expense', expense({ op: 'UPDATE' }))).toBe('Ana editó un gasto');
    expect(parseMsg('expense', expense({ op: 'DELETE' }))).toBe('Ana borró un gasto');
    expect(parseMsg('expense', expense({ category: null, amount: 99.5 }))).toBe('Ana agregó un gasto de RD$ 99.50');
  });

  it('ajustes de ingreso', () => {
    expect(parseMsg('income_adjustment', income())).toBe('Ana registró un ingreso extra: Bono +RD$ 5,000');
    expect(parseMsg('income_adjustment', income({ kind: 'restar', label: 'Seguro', amount: 1200 }))).toBe(
      'Ana registró un descuento: Seguro -RD$ 1,200',
    );
    expect(parseMsg('income_adjustment', income({ kind: 'reemplazar', amount: 40000 }))).toBe(
      'Ana cambió su ingreso del mes',
    );
    expect(parseMsg('income_adjustment', income({ label: '  ' }))).toBe('Ana registró un ingreso extra +RD$ 5,000');
  });

  it('miembros', () => {
    const base = { couple_id: COUPLE, user_id: PARTNER };
    expect(parseMsg('member_joined', { ...base, op: 'INSERT', display_name: 'Pareja' })).toBe(
      'Pareja se unió a la pareja',
    );
    expect(parseMsg('member_profile_completed', { ...base, op: 'UPDATE', display_name: 'Ana' })).toBe(
      'Ana completó su perfil',
    );
    expect(parseMsg('member_left', { ...base, op: 'UPDATE', display_name: 'Ana' })).toBe('Ana salió de la pareja');
    expect(parseMsg('member_left', { ...base, op: 'UPDATE', display_name: null })).toBe(
      'Tu pareja salió de la pareja',
    );
    expect(parseMsg('member_joined', { ...base, op: 'UPDATE', display_name: 'Ana' })).toBe('Ana volvió a la pareja');
  });

  it('sin nombre del actor usa "Tu pareja"', () => {
    expect(parseMsg('expense', expense({ actor_name: null, op: 'DELETE' }))).toBe('Tu pareja borró un gasto');
  });

  it('recorta textos largos y no interpreta HTML (texto plano)', () => {
    const evt: RealtimeEvent = {
      type: 'expense',
      op: 'INSERT',
      amountCents: 100,
      category: '<img src=x onerror=alert(1)>'.repeat(3),
      actorName: 'Ana',
    };
    const msg = realtimeMessage(evt, DOP);
    expect(msg.startsWith('Ana agregó <img src=x')).toBe(true);
    expect(msg).toContain('…');
    expect(msg.endsWith('RD$ 1')).toBe(true);
  });

  it('usa la moneda de la pareja y el locale de quien recibe el aviso (1500)', () => {
    const gasto = parseRealtimeEvent('expense', expense({ amount: 1250.5 }), session);
    const extra = parseRealtimeEvent('income_adjustment', income({ kind: 'restar', label: 'Seguro', amount: 1200 }), session);
    if (!gasto || !extra) throw new Error('evento descartado');
    expect(realtimeMessage(gasto, makeMoneyFormat('USD', 'en-US'))).toBe('Ana agregó Comida $1,250.50');
    expect(realtimeMessage(gasto, makeMoneyFormat('EUR', 'es-ES'))).toBe('Ana agregó Comida 1250,50 €');
    expect(realtimeMessage(extra, makeMoneyFormat('MXN', 'es-MX'))).toBe('Ana registró un descuento: Seguro -$1,200');
    expect(realtimeMessage(gasto, makeMoneyFormat('COP', 'es-CO'))).not.toContain('RD$');
  });
});

describe('settings_changed (1300): fondo comun y reparto', () => {
  const settings = (over: Record<string, unknown> = {}) => ({
    op: 'UPDATE',
    couple_id: COUPLE,
    effective_from: '2026-12-01',
    contribution_pct: 50,
    split_mode: 'proporcional',
    actor_id: PARTNER,
    actor_name: 'Ana',
    ...over,
  });

  it('acepta el payload exacto del trigger y lo normaliza', () => {
    expect(parseRealtimeEvent('settings_changed', settings(), session)).toEqual({
      type: 'settings_changed',
      op: 'UPDATE',
      pctHundredths: 5000,
      mode: 'proporcional',
      actorName: 'Ana',
    });
    expect(parseRealtimeEvent('settings_changed', settings({ op: 'INSERT' }), session)).toMatchObject({ op: 'INSERT' });
  });

  it('acepta la clave `id` que realtime.send agrega a todo payload objeto (verificado en vivo)', () => {
    const withId = settings({ id: '8f1c1a3e-6a7e-4c5d-9a6b-0e2d3c4b5a69' });
    expect(parseRealtimeEvent('settings_changed', withId, session)).toMatchObject({
      type: 'settings_changed',
      pctHundredths: 5000,
    });
    // un `id` que no sea uuid sigue descartando el evento
    expect(parseRealtimeEvent('settings_changed', settings({ id: 'no-uuid' }), session)).toBeNull();
  });

  it('contribution_pct puede ser numero o texto numerico, con decimales', () => {
    expect(parseRealtimeEvent('settings_changed', settings({ contribution_pct: '33.33' }), session)).toMatchObject({
      pctHundredths: 3333,
    });
    expect(parseRealtimeEvent('settings_changed', settings({ contribution_pct: 33.33 }), session)).toMatchObject({
      pctHundredths: 3333,
    });
    expect(parseRealtimeEvent('settings_changed', settings({ contribution_pct: 0 }), session)).toMatchObject({
      pctHundredths: 0,
    });
    expect(parseRealtimeEvent('settings_changed', settings({ contribution_pct: '100.00' }), session)).toMatchObject({
      pctHundredths: 10000,
    });
  });

  it('rechaza pct fuera de rango o no numerico', () => {
    for (const bad of [101, -1, 'mucho', '', null, '1e2', Number.NaN, '50%']) {
      expect(parseRealtimeEvent('settings_changed', settings({ contribution_pct: bad }), session), String(bad)).toBeNull();
    }
  });

  it('claves exactas: una clave extra, o una que falta, descarta el evento', () => {
    expect(parseRealtimeEvent('settings_changed', settings({ monthly_income: 99999 }), session)).toBeNull();
    const without = (key: string) => {
      const payload: Record<string, unknown> = settings();
      delete payload[key];
      return payload;
    };
    expect(parseRealtimeEvent('settings_changed', without('split_mode'), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', without('effective_from'), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', without('contribution_pct'), session)).toBeNull();
  });

  it('effective_from debe ser YYYY-MM-DD; op, modo y uuid validos', () => {
    for (const bad of ['2026-12', '12/01/2026', '', null, 20261201]) {
      expect(parseRealtimeEvent('settings_changed', settings({ effective_from: bad }), session)).toBeNull();
    }
    expect(parseRealtimeEvent('settings_changed', settings({ op: 'DELETE' }), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', settings({ split_mode: 'mitad' }), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', settings({ couple_id: 'no-uuid' }), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', null, session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', 'texto', session)).toBeNull();
  });

  it('ignora eventos propios y de otra pareja (sin distinguir mayusculas)', () => {
    expect(parseRealtimeEvent('settings_changed', settings({ actor_id: ME }), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', settings({ actor_id: ME.toUpperCase() }), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', settings({ couple_id: OTHER_COUPLE }), session)).toBeNull();
    expect(parseRealtimeEvent('settings_changed', settings({ couple_id: COUPLE.toUpperCase() }), session)).not.toBeNull();
  });

  it('mensaje: "{actor} cambió el fondo común a {pct} % y el reparto a {modo}"', () => {
    expect(parseMsg('settings_changed', settings())).toBe('Ana cambió el fondo común a 50 % y el reparto a proporcional');
    expect(parseMsg('settings_changed', settings({ contribution_pct: '33.33', split_mode: '50_50' }))).toBe(
      'Ana cambió el fondo común a 33.33 % y el reparto a 50-50',
    );
    expect(parseMsg('settings_changed', settings({ contribution_pct: 100, split_mode: 'off' }))).toBe(
      'Ana cambió el fondo común a 100 % y el reparto a apagado',
    );
  });

  it('sin nombre del actor usa "Tu pareja" y recorta nombres largos', () => {
    expect(parseMsg('settings_changed', settings({ actor_name: null, actor_id: null }))).toBe(
      'Tu pareja cambió el fondo común a 50 % y el reparto a proporcional',
    );
    expect(parseMsg('settings_changed', settings({ actor_name: 'x'.repeat(100) }))).toContain('…');
  });

  it('el evento solo lleva lo necesario (sin ids ni fechas en el resultado)', () => {
    const json = JSON.stringify(parseRealtimeEvent('settings_changed', settings(), session));
    expect(json).not.toContain(COUPLE);
    expect(json).not.toContain(PARTNER);
    expect(json).not.toContain('2026-12-01');
  });
});

describe('category_shared_changed (1400): aviso al marcar/desmarcar compartidas', () => {
  it('acepta la clave `id` que realtime.send agrega al payload (verificado en vivo)', () => {
    const base = {
      op: 'UPDATE',
      couple_id: COUPLE,
      shared_count: 1,
      unshared_count: 0,
      category: 'Luz',
      actor_id: PARTNER,
      actor_name: 'Ana',
    };
    const withId = { ...base, id: '8f1c1a3e-6a7e-4c5d-9a6b-0e2d3c4b5a69' };
    expect(parseRealtimeEvent('category_shared_changed', withId, session)).not.toBeNull();
    expect(parseRealtimeEvent('category_shared_changed', { ...base, id: 'no-uuid' }, session)).toBeNull();
  });

  const shared = (over: Record<string, unknown> = {}) => ({
    op: 'UPDATE',
    couple_id: COUPLE,
    shared_count: 1,
    unshared_count: 0,
    category: 'Luz',
    actor_id: PARTNER,
    actor_name: 'Ana',
    ...over,
  });

  it('mensajes: una categoria (marcar / quitar), varias y mezcla', () => {
    expect(parseMsg('category_shared_changed', shared())).toBe(
      'Ana marcó Luz como compartida (cambia el balance de todos los meses)',
    );
    expect(parseMsg('category_shared_changed', shared({ shared_count: 0, unshared_count: 1 }))).toBe(
      'Ana quitó Luz de compartidas (cambia el balance de todos los meses)',
    );
    expect(parseMsg('category_shared_changed', shared({ shared_count: 3, category: null }))).toBe(
      'Ana marcó 3 categorías como compartidas (cambia el balance de todos los meses)',
    );
    expect(parseMsg('category_shared_changed', shared({ shared_count: 0, unshared_count: 2, category: null }))).toBe(
      'Ana quitó 2 categorías de compartidas (cambia el balance de todos los meses)',
    );
    expect(parseMsg('category_shared_changed', shared({ shared_count: 1, unshared_count: 1, category: null }))).toBe(
      'Ana cambió qué categorías son compartidas (cambia el balance de todos los meses)',
    );
  });

  it('descarta forma invalida: claves extra/ausentes, op, conteos', () => {
    expect(parseRealtimeEvent('category_shared_changed', { ...shared(), extra: 1 }, session)).toBeNull();
    const { category: _omit, ...sinCategoria } = shared();
    void _omit;
    expect(parseRealtimeEvent('category_shared_changed', sinCategoria, session)).not.toBeNull(); // nullish
    const { shared_count: _sc, ...sinConteo } = shared();
    void _sc;
    expect(parseRealtimeEvent('category_shared_changed', sinConteo, session)).toBeNull();
    expect(parseRealtimeEvent('category_shared_changed', shared({ op: 'INSERT' }), session)).toBeNull();
    expect(parseRealtimeEvent('category_shared_changed', shared({ shared_count: 0, unshared_count: 0 }), session)).toBeNull();
    expect(parseRealtimeEvent('category_shared_changed', shared({ shared_count: -1 }), session)).toBeNull();
    expect(parseRealtimeEvent('category_shared_changed', shared({ shared_count: 1.5 }), session)).toBeNull();
    expect(parseRealtimeEvent('category_shared_changed', shared({ shared_count: '1' }), session)).toBeNull();
  });

  it('ignora eventos propios y de otra pareja', () => {
    expect(parseRealtimeEvent('category_shared_changed', shared({ actor_id: ME }), session)).toBeNull();
    expect(parseRealtimeEvent('category_shared_changed', shared({ couple_id: OTHER_COUPLE }), session)).toBeNull();
  });

  it('textos del payload solo como texto y recortados', () => {
    const msg = parseMsg('category_shared_changed', shared({ category: '<img src=x onerror=alert(1)>'.repeat(5) }));
    expect(msg).toContain('…');
    expect(parseMsg('category_shared_changed', shared({ actor_name: '   ', actor_id: null }))).toMatch(/^Tu pareja marcó/);
  });
});
