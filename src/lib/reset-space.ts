/** Palabra que la persona debe escribir para confirmar "Empezar de cero" (acciones destructivas: confirmacion escrita). */
export const RESET_CONFIRM_WORD = 'REINICIAR';

/** Compara sin importar mayusculas, tildes ni espacios alrededor. */
export function isResetConfirmation(text: string): boolean {
  const normalized = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toUpperCase();
  return normalized === RESET_CONFIRM_WORD;
}
