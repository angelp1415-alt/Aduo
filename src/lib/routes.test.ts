import { describe, expect, it } from 'vitest';
import { isPublicPath, safeNextPath } from './routes';

describe('isPublicPath', () => {
  it('login, registro, instalar y callbacks de auth son publicos', () => {
    expect(isPublicPath('/login')).toBe(true);
    expect(isPublicPath('/registro')).toBe(true);
    expect(isPublicPath('/instalar')).toBe(true);
    expect(isPublicPath('/privacidad')).toBe(true);
    expect(isPublicPath('/terminos')).toBe(true);
    expect(isPublicPath('/auth/callback')).toBe(true);
  });

  it('el resto es privado', () => {
    expect(isPublicPath('/')).toBe(false);
    expect(isPublicPath('/presupuesto')).toBe(false);
    expect(isPublicPath('/loginx')).toBe(false);
  });
});

describe('safeNextPath (open redirect)', () => {
  it('permite rutas internas', () => {
    expect(safeNextPath('/presupuesto')).toBe('/presupuesto');
    expect(safeNextPath('/gastos/nuevo?x=1')).toBe('/gastos/nuevo?x=1');
  });

  it('rechaza destinos externos o raros', () => {
    expect(safeNextPath('https://evil.com')).toBe('/');
    expect(safeNextPath('//evil.com')).toBe('/');
    expect(safeNextPath('/\\evil.com')).toBe('/');
    expect(safeNextPath('/login')).toBe('/');
    expect(safeNextPath(null)).toBe('/');
  });

  it('rechaza trucos de parser (controles, backslash, tab entre barras)', () => {
    expect(safeNextPath('/\t/evil.com')).toBe('/');
    expect(safeNextPath('/\n/evil.com')).toBe('/');
    expect(safeNextPath('/\u0000/evil.com')).toBe('/');
    expect(safeNextPath('/a\\..\\..\\evil')).toBe('/');
    expect(safeNextPath('/x?u=https://evil.com')).toBe('/');
    expect(safeNextPath(`/${'a'.repeat(600)}`)).toBe('/');
  });

  it('el resultado siempre resuelve al mismo origen', () => {
    const base = 'https://pareja.example';
    for (const input of ['/presupuesto', '//evil.com', '/\\evil.com', '/\t/evil.com', '/%2F%2Fevil.com', '/.//evil.com']) {
      expect(new URL(safeNextPath(input), base).origin).toBe(base);
    }
  });
});

describe('isPublicPath: invitacion por enlace', () => {
  it('/unirse y /unirse/<codigo> son publicos', () => {
    expect(isPublicPath('/unirse')).toBe(true);
    expect(isPublicPath('/unirse/ABCDE23456')).toBe(true);
  });

  it('/onboarding/enlace y prefijos parecidos siguen privados', () => {
    expect(isPublicPath('/onboarding')).toBe(false);
    expect(isPublicPath('/onboarding/enlace')).toBe(false);
    expect(isPublicPath('/unirsex')).toBe(false);
  });

  it('las rutas publicas existentes no cambian', () => {
    for (const p of ['/login', '/registro', '/instalar', '/offline', '/auth/callback']) expect(isPublicPath(p)).toBe(true);
  });
});
