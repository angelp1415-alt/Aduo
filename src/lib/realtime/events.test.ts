import { describe, expect, it } from 'vitest';
import { coupleTopic, isSelfLeave, parseRealtimeEvent, realtimeMessage, type RealtimeEvent } from './events';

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
  return evt ? realtimeMessage(evt) : null;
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
    const msg = realtimeMessage(evt);
    expect(msg.startsWith('Ana agregó <img src=x')).toBe(true);
    expect(msg).toContain('…');
    expect(msg.endsWith('RD$ 1')).toBe(true);
  });
});
