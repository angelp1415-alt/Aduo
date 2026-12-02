import { describe, expect, it } from 'vitest';
import { authCallbackUrl, siteOrigin } from './site-url';

describe('siteOrigin (anti host header injection)', () => {
  it('usa NEXT_PUBLIC_SITE_URL normalizado a origin', () => {
    expect(siteOrigin('https://pareja.example/', 'production')).toBe('https://pareja.example');
    expect(siteOrigin('https://pareja.example/algo?x=1', 'production')).toBe('https://pareja.example');
  });

  it('en desarrollo sin valor cae a localhost', () => {
    expect(siteOrigin(undefined, 'development')).toBe('http://localhost:3000');
    expect(siteOrigin('', 'test')).toBe('http://localhost:3000');
  });

  it('en produccion sin valor o invalido devuelve null (Supabase usa su Site URL)', () => {
    expect(siteOrigin(undefined, 'production')).toBeNull();
    expect(siteOrigin('no es url', 'production')).toBeNull();
    expect(siteOrigin('javascript:alert(1)', 'production')).toBeNull();
    expect(siteOrigin('http://pareja.example', 'production')).toBeNull();
    expect(siteOrigin('https://user:pass@pareja.example', 'production')).toBeNull();
  });

  it('permite http://localhost en produccion local (next start)', () => {
    expect(siteOrigin('http://localhost:3000', 'production')).toBe('http://localhost:3000');
  });
});

describe('authCallbackUrl', () => {
  it('arma el callback con next interno', () => {
    const url = new URL(authCallbackUrl('/onboarding', 'https://pareja.example') ?? '');
    expect(url.origin).toBe('https://pareja.example');
    expect(url.pathname).toBe('/auth/callback');
    expect(url.searchParams.get('next')).toBe('/onboarding');
  });

  it('sin origen confiable devuelve null', () => {
    expect(authCallbackUrl('/onboarding', null)).toBeNull();
  });
});
