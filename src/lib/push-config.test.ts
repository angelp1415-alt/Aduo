import { describe, expect, it } from 'vitest';
import { vapidSubject } from './push-config';

describe('vapidSubject', () => {
  it('usa el valor explicito si es https o mailto', () => {
    expect(vapidSubject('mailto:yo@ejemplo.com', null)).toBe('mailto:yo@ejemplo.com');
    expect(vapidSubject(' https://aduo.app ', 'https://otro.app')).toBe('https://aduo.app');
  });
  it('ignora un valor invalido y usa el sitio https', () => {
    expect(vapidSubject('http://localhost:3000', 'https://aduo-gamma.vercel.app')).toBe('https://aduo-gamma.vercel.app');
    expect(vapidSubject(undefined, 'https://aduo-gamma.vercel.app')).toBe('https://aduo-gamma.vercel.app');
  });
  it('en local (sin https) usa un mailto de respaldo valido', () => {
    expect(vapidSubject('http://localhost:3000', 'http://localhost:3000')).toBe('mailto:avisos@aduo.invalid');
    expect(vapidSubject(undefined, null)).toBe('mailto:avisos@aduo.invalid');
  });
});
