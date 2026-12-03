import { describe, expect, it } from 'vitest';
import { displayAmount, fromLocaleTyping, pressKey, sanitizeAmount, toLocaleTyping, type KeypadKey } from './keypad';

const type = (keys: KeypadKey[]) => keys.reduce<string>((acc, k) => pressKey(acc, k), '');

describe('teclado numerico', () => {
  it('escribe digitos y borra el ultimo', () => {
    expect(type(['1', '2', '5', '0'])).toBe('1250');
    expect(type(['1', '2', 'del'])).toBe('1');
    expect(type(['del'])).toBe('');
  });
  it('sin ceros a la izquierda', () => {
    expect(type(['0', '0', '5'])).toBe('5');
    expect(type(['0', '0'])).toBe('0');
  });
  it('punto: uno solo, y al inicio da "0."', () => {
    expect(type(['.'])).toBe('0.');
    expect(type(['1', '.', '.', '5'])).toBe('1.5');
  });
  it('maximo 2 decimales', () => {
    expect(type(['1', '.', '2', '3', '4'])).toBe('1.23');
  });
  it('maximo 9 digitos enteros (cabe en numeric(12,2))', () => {
    expect(type(Array(12).fill('9') as KeypadKey[])).toBe('999999999');
  });
  it('sanitizeAmount limpia texto del teclado del sistema', () => {
    expect(sanitizeAmount('RD$ 1,250.505')).toBe('1250.50');
    expect(sanitizeAmount('abc')).toBe('');
    expect(sanitizeAmount('-5')).toBe('5');
  });
  it('displayAmount agrupa miles y conserva el punto pendiente', () => {
    expect(displayAmount('')).toBe('0');
    expect(displayAmount('1250')).toBe('1,250');
    expect(displayAmount('1250.')).toBe('1,250.');
    expect(displayAmount('1234567.5')).toBe('1,234,567.5');
  });
});

describe('teclado con coma decimal (locale es-ES, 1500)', () => {
  it('muestra con coma decimal y punto de miles; el valor interno sigue canonico', () => {
    expect(displayAmount('1234567.5', ',')).toBe('1.234.567,5');
    expect(displayAmount('12.', ',')).toBe('12,');
  });
  it('teclado del sistema: ida y vuelta entre lo escrito y lo canonico', () => {
    expect(sanitizeAmount(fromLocaleTyping('1.250,5', ','))).toBe('1250.5');
    expect(toLocaleTyping('1250.5', ',')).toBe('1250,5');
    expect(sanitizeAmount(fromLocaleTyping('1,250.5', '.'))).toBe('1250.5');
    expect(toLocaleTyping('1250.5', '.')).toBe('1250.5');
  });
});
