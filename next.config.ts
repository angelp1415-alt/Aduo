import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV !== 'production';

/** Origen de Supabase (si esta definido en build) para connect-src; incluye wss para Realtime. */
function supabaseOrigins(): string[] {
  try {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!raw) return [];
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
    return [url.origin, `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}`];
  } catch {
    return [];
  }
}

/**
 * CSP. Next.js inyecta scripts inline (hidratacion) y ThemeScript es inline: sin nonce hace falta
 * 'unsafe-inline' en script-src (ver docs/seguridad/auditoria-01.md, recomendacion CSP con nonce).
 * Aun asi bloquea scripts de otros origenes, plugins, <base> hijacking, framing y form-action externo.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${["'self'", ...supabaseOrigins(), ...(isDev ? ['ws:'] : [])].join(' ')}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ['upgrade-insecure-requests']),
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  // Sin "preload": inscribirse en la lista HSTS preload es decision del dueno del dominio.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Hay un package-lock.json suelto en el home del usuario: fijar la raiz evita que Turbopack lo tome.
  turbopack: { root: process.cwd() },
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        // El enlace de invitacion: el no-referrer del handler lo pisaba la regla global (la ULTIMA regla
        // que coincide gana), por eso esta va despues de '/:path*'. Sin cache: el codigo no se reutiliza.
        source: '/unirse/:codigo',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
      {
        // El service worker nunca se cachea en HTTP para que las actualizaciones lleguen.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/manifest.webmanifest',
        headers: [{ key: 'Content-Type', value: 'application/manifest+json' }],
      },
    ];
  },
};

export default nextConfig;
