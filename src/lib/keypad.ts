/**
 * Teclado numerico propio de "Nuevo gasto". El monto vive como texto ("1250.5") para no
 * perder ceros/punto mientras se escribe; se convierte con parseMoney al guardar.
 */
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'del';

export const MAX_INT_DIGITS = 9;
export const MAX_DECIMALS = 2;

export function pressKey(current: string, key: KeypadKey): string {
  if (key === 'del') return current.slice(0, -1);
  if (key === '.') {
    if (current.includes('.')) return current;
    return current === '' ? '0.' : `${current}.`;
  }
  const [intPart = '', decPart] = current.split('.');
  if (decPart !== undefined) {
    return decPart.length >= MAX_DECIMALS ? current : `${current}${key}`;
  }
  if (intPart === '0') return key === '0' ? current : key; // sin ceros a la izquierda
  if (intPart.length >= MAX_INT_DIGITS) return current;
  return `${current}${key}`;
}

/** Sanea lo que llega del teclado del sistema: solo digitos y un punto, con los mismos limites. */
export function sanitizeAmount(raw: string): string {
  let out = '';
  for (const ch of raw.replace(/,/g, '')) {
    if (/\d/.test(ch)) out = pressKey(out, ch as KeypadKey);
    else if (ch === '.') out = pressKey(out, '.');
  }
  return out;
}

/**
 * "1250.5" -> "1,250.5"; vacio -> "0". Conserva el separador final mientras se escribe ("12.").
 * `decimal` = separador decimal del locale (1500): con "," se muestra "1.250,5". El valor interno sigue canonico.
 */
export function displayAmount(raw: string, decimal: string = '.'): string {
  if (raw === '') return '0';
  const comma = decimal === ',';
  const [intPart = '0', decPart] = raw.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, comma ? '.' : ',');
  return decPart === undefined ? grouped : `${grouped}${comma ? ',' : '.'}${decPart}`;
}

/** Valor canonico ("12.5") -> lo que se ve en el input del teclado del sistema ("12,5" si el locale usa coma). */
export function toLocaleTyping(raw: string, decimal: string): string {
  return decimal === ',' ? raw.replace('.', ',') : raw;
}

/**
 * Lo que escribe la persona en el teclado del sistema -> forma que entiende sanitizeAmount (punto decimal).
 * Con coma decimal los puntos son de miles: se quitan y la coma pasa a punto.
 */
export function fromLocaleTyping(text: string, decimal: string): string {
  return decimal === ',' ? text.replace(/\./g, '').replace(/,/g, '.') : text;
}
