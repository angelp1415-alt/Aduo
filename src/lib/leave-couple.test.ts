import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR } from './errors';
import {
  LEFT_NOTICE_MESSAGE,
  LEFT_REDIRECT_PATH,
  leaveConfirmText,
  leaveDecision,
  leftNoticeMessage,
} from './leave-couple';

describe('leaveDecision (resultado de rpc leave_couple)', () => {
  it('sin error: salio', () => {
    expect(leaveDecision(null)).toEqual({ kind: 'left' });
    expect(leaveDecision(undefined)).toEqual({ kind: 'left' });
  });
  it('not_in_couple (doble clic / otra pestana) es exito silencioso', () => {
    expect(leaveDecision({ message: 'not_in_couple' })).toEqual({ kind: 'left' });
    expect(leaveDecision({ message: ' not_in_couple ' })).toEqual({ kind: 'left' });
  });
  it('not_authenticated manda a iniciar sesion', () => {
    expect(leaveDecision({ message: 'not_authenticated' })).toEqual({ kind: 'login' });
  });
  it('cualquier otro error es un fallo con mensaje seguro (sin filtrar el crudo)', () => {
    const d = leaveDecision({ message: 'deadlock detected', code: '40P01' });
    expect(d).toEqual({ kind: 'error', message: GENERIC_ERROR });
    expect(JSON.stringify(d)).not.toContain('deadlock');
  });
});

describe('aviso y destino tras salir', () => {
  it('el destino es /onboarding con una clave fija, sin datos', () => {
    expect(LEFT_REDIRECT_PATH).toBe('/onboarding?salio=1');
    expect(LEFT_REDIRECT_PATH).not.toMatch(/@|uuid|name/i);
  });
  it('solo la clave exacta muestra el aviso; nada recibido se refleja', () => {
    expect(leftNoticeMessage('1')).toBe(LEFT_NOTICE_MESSAGE);
    expect(LEFT_NOTICE_MESSAGE).toBe('Saliste de la pareja. Puedes crear una pareja nueva o unirte a otra.');
    for (const v of [undefined, '', '0', 'true', '<script>', ['1']]) expect(leftNoticeMessage(v)).toBeNull();
  });
});

describe('leaveConfirmText', () => {
  it('con pareja: texto base, sin la advertencia de pareja huerfana', () => {
    const t = leaveConfirmText(2);
    expect(t).toContain('Dejarás de ver los gastos, ingresos y metas de esta pareja.');
    expect(t).toContain('Tu pareja conserva todo.');
    expect(t).toContain('Podrás crear otra pareja o unirte a otra con un código.');
    expect(t).not.toContain('sin acceso para nadie');
  });
  it('siendo el unico miembro activo suma la advertencia', () => {
    const t = leaveConfirmText(1);
    expect(t).toContain('la pareja quedará sin acceso para nadie');
    expect(t).toContain('no se podrán recuperar desde la app');
  });
});
