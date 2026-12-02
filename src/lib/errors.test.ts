import { describe, expect, it } from 'vitest';
import { GENERIC_ERROR, PAYER_NOT_ACTIVE_MESSAGE, dbErrorMessage, rpcErrorMessage } from './errors';

describe('rpcErrorMessage: perfil (0900)', () => {
  it('invalid_profile_transition (23514) tiene mensaje propio', () => {
    const msg = rpcErrorMessage({ message: 'invalid_profile_transition', code: '23514' });
    expect(msg).toBe('Tu perfil ya estaba completo; no se puede volver a marcar como pendiente.');
  });

  it('invalid_name (22023) explica que el nombre no puede ser «Pareja»', () => {
    const msg = rpcErrorMessage({ message: 'invalid_name', code: '22023' });
    expect(msg).toBe('Revisa los nombres: son obligatorios y tu nombre no puede ser «Pareja».');
  });

  it('no filtra mensajes crudos desconocidos', () => {
    expect(rpcErrorMessage({ message: 'relation "x" does not exist', code: '42P01' })).toBe(GENERIC_ERROR);
  });
});

describe('rpcErrorMessage: salir de la pareja (1100)', () => {
  it('not_in_couple y not_authenticated tienen mensaje propio', () => {
    expect(rpcErrorMessage({ message: 'not_in_couple' })).toBe('Primero crea o únete a una pareja.');
    expect(rpcErrorMessage({ message: 'not_authenticated' })).toBe('Tu sesión expiró. Vuelve a iniciar sesión.');
  });
});

describe('dbErrorMessage: pagador que ya salio (1200, auditoria-05)', () => {
  it('payer_not_active (23514) tiene mensaje propio', () => {
    expect(dbErrorMessage({ message: 'payer_not_active', code: '23514' })).toBe(PAYER_NOT_ACTIVE_MESSAGE);
  });

  it('otro 23514 sigue siendo el mensaje generico de valor no valido', () => {
    expect(dbErrorMessage({ message: 'new row violates check constraint "x"', code: '23514' })).toBe(
      'Algún valor no es válido.',
    );
  });
});
