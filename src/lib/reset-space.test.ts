import { describe, expect, it } from 'vitest';
import { isResetConfirmation, RESET_CONFIRM_WORD } from './reset-space';

describe('isResetConfirmation', () => {
  it('acepta la palabra sin importar mayusculas ni espacios', () => {
    expect(RESET_CONFIRM_WORD).toBe('REINICIAR');
    for (const ok of ['REINICIAR', 'reiniciar', '  Reiniciar  ']) expect(isResetConfirmation(ok), ok).toBe(true);
  });
  it('rechaza cualquier otra cosa', () => {
    for (const bad of ['', 'reinicia', 'reiniciarr', 'borrar', 'REINICIAR TODO', 'rei niciar']) expect(isResetConfirmation(bad), bad).toBe(false);
  });
});
