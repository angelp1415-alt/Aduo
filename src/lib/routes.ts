/** Rutas accesibles sin sesion. Todo lo demas exige usuario autenticado (src/proxy.ts). */
export const LOGIN_PATH = '/login';

const PUBLIC_PATHS = ['/login', '/registro', '/instalar', '/offline', '/unirse', '/privacidad', '/terminos'] as const;
// '/unirse/<codigo>' es un handler GET que solo guarda una cookie y redirige (no une: hace falta intencion explicita) (src/app/(auth)/unirse/[codigo]).
const PUBLIC_PREFIXES = ['/auth/', '/unirse/'] as const;

export function isPublicPath(pathname: string): boolean {
  if ((PUBLIC_PATHS as readonly string[]).includes(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Sanea el parametro ?next= para evitar open redirects: solo rutas internas absolutas.
 * Rechaza "//evil.com", "/\\evil.com", esquemas y rutas de auth.
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || typeof next !== 'string') return '/';
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  // Controles (el parser de URL los elimina y puede "unir" barras), backslash (equivale a "/"
  // en URLs http) y esquemas embebidos.
  if (/[\u0000-\u001f\u007f\\]/.test(next) || next.includes('://')) return '/';
  if (next.length > 512) return '/';
  if (next.startsWith('/login') || next.startsWith('/registro') || next.startsWith('/auth/')) return '/';
  return next;
}
