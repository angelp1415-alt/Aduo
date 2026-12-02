/* Service worker minimo de Pareja.
 * Politica (ver docs/arquitectura.md):
 *  - Precache: pagina offline, manifest e iconos.
 *  - Cache-first SOLO para estaticos inmutables del mismo origen (/_next/static/*, /icons/*, fuentes).
 *  - Navegaciones (HTML): siempre red; si no hay red -> /offline.html. NUNCA se cachea HTML:
 *    las paginas de la app son autenticadas y contienen datos de la pareja.
 *  - Nada de otros origenes (Supabase API/Auth) ni requests no-GET pasa por la cache.
 */
const VERSION = 'v1';
const SHELL_CACHE = `pareja-shell-${VERSION}`;
const STATIC_CACHE = `pareja-static-${VERSION}`;
const OFFLINE_URL = '/offline.html';
const PRECACHE = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('pareja-') && key !== SHELL_CACHE && key !== STATIC_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isImmutableStatic(url) {
  return (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    /\.(?:woff2?|ttf|otf)$/.test(url.pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Supabase y terceros: directo a red.

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL).then((res) => res || Response.error())),
    );
    return;
  }

  if (isImmutableStatic(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(request).then(
          (cached) =>
            cached ||
            fetch(request).then((response) => {
              if (response.ok && response.type === 'basic') cache.put(request, response.clone());
              return response;
            }),
        ),
      ),
    );
  }
  // Resto (RSC payloads, /api, imagenes dinamicas): red normal, sin cache.
});
