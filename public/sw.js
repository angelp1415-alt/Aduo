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

/* ---------------------------------------------------------------- Avisos push (v0.8.0)
 * El servidor manda un JSON { title, body, tag, url }. Se valida todo: solo se muestran textos cortos y la ruta debe ser
 * INTERNA (empieza con una sola "/"): un aviso nunca puede abrir otro sitio.
 */
function safeText(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '';
}
function safePath(value) {
  return typeof value === 'string' && /^\/(?!\/)[A-Za-z0-9\-._~\/?=&%]*$/.test(value) ? value : '/';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = safeText(data.title, 60) || 'Aduo';
  const body = safeText(data.body, 160);
  if (!body) return;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: safeText(data.tag, 40) || 'aduo',
      renotify: true,
      data: { url: safePath(data.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          return client.focus().then(() => ('navigate' in client ? client.navigate(target) : undefined));
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
