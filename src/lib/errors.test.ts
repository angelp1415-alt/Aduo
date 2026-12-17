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

describe('rpcErrorMessage: fondo comun y reparto (1300)', () => {
  it('traduce los errores de set_finance_settings', () => {
    expect(rpcErrorMessage({ message: 'invalid_contribution_pct' })).toBe('El porcentaje debe estar entre 0 y 100.');
    expect(rpcErrorMessage({ message: 'invalid_split_mode' })).toContain('Elige cómo repartir');
    expect(rpcErrorMessage({ message: 'profile_incomplete' })).toContain('Completa tu nombre e ingreso');
    expect(rpcErrorMessage({ message: 'nothing_to_change' })).toBe('No hay cambios que guardar');
  });

  it('nunca expone el mensaje crudo de un error desconocido', () => {
    expect(rpcErrorMessage({ message: 'secreto interno', code: 'XX000' })).toBe('Algo salió mal. Intenta de nuevo.');
  });
});

describe('moneda y zona horaria (1500)', () => {
  it('invalid_currency e invalid_time_zone (22023) tienen mensaje propio, no el de "nombres"', () => {
    expect(rpcErrorMessage({ message: 'invalid_currency', code: '22023' })).toBe(
      'Esa moneda no está disponible. Elige una moneda de la lista (con 2 decimales).',
    );
    expect(rpcErrorMessage({ message: 'invalid_time_zone', code: '22023' })).toBe(
      'No pudimos detectar tu zona horaria. Intenta de nuevo.',
    );
  });

  it('factura duplicada (23505 uq_expenses_invoice) tiene mensaje propio', () => {
    expect(dbErrorMessage({ message: 'duplicate key value violates unique constraint "uq_expenses_invoice"', code: '23505' })).toBe(
      'Esa factura ya está registrada.',
    );
    expect(dbErrorMessage({ message: 'duplicate key ... "otro"', code: '23505' })).toBe('Ya existe un elemento con ese nombre.');
  });

  it('gasto fijo ya resuelto (23505) y no encontrado', () => {
    expect(dbErrorMessage({ message: 'duplicate key value violates unique constraint "recurring_occurrences_pkey"', code: '23505' })).toBe(
      'Ese gasto fijo ya fue confirmado u omitido este mes.',
    );
    expect(dbErrorMessage({ message: 'recurring_not_found', code: 'P0002' })).toBe('No encontramos ese gasto fijo.');
  });

  it('reiniciar acompanado (P0001 not_alone)', () => {
    expect(dbErrorMessage({ message: 'not_alone', code: 'P0001' })).toBe(
      'Solo puedes empezar de cero cuando eres la única persona en el espacio.',
    );
  });

  it('currency_immutable (23514) por RPC o por UPDATE directo', () => {
    const msg = 'La moneda de la pareja no se puede cambiar después de crearla.';
    expect(rpcErrorMessage({ message: 'currency_immutable', code: '23514' })).toBe(msg);
    expect(dbErrorMessage({ message: 'currency_immutable', code: '23514' })).toBe(msg);
    expect(dbErrorMessage({ message: 'otro check', code: '23514' })).toBe('Algún valor no es válido.');
  });
});
