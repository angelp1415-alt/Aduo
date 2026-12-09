import { describe, expect, it } from 'vitest';
import { applyEmailDomain, emailLocalPart, matchedEmailDomain } from './email-domains';

describe('atajos de dominio de correo', () => {
  it('agrega el dominio al usuario escrito', () => {
    expect(applyEmailDomain('ana', 'gmail.com')).toBe('ana@gmail.com');
    expect(applyEmailDomain('  ana  ', 'icloud.com')).toBe('ana@icloud.com');
  });
  it('reemplaza un dominio previo o parcial', () => {
    expect(applyEmailDomain('ana@gmail.com', 'icloud.com')).toBe('ana@icloud.com');
    expect(applyEmailDomain('ana@gm', 'outlook.com')).toBe('ana@outlook.com');
  });
  it('sin usuario deja solo el dominio para que escriban antes', () => {
    expect(applyEmailDomain('', 'gmail.com')).toBe('@gmail.com');
    expect(emailLocalPart('@gmail.com')).toBe('');
  });
  it('detecta el atajo activo', () => {
    expect(matchedEmailDomain('ana@Gmail.com')).toBe('gmail.com');
    expect(matchedEmailDomain('ana@empresa.do')).toBeNull();
    expect(matchedEmailDomain('ana')).toBeNull();
  });
});
