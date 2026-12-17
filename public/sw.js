const CACHE_NAME = 'comuna-rider-jujuy-v3';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Nunca cachear endpoints dinámicos de API, sw.js ni el manifiesto de versión nativa
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/sw.js' ||
    url.pathname === '/app-version.json'
  ) {
    return;
  }

  // Navegación SPA: network-first con fallback a /index.html cacheado
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cachedHtml = await caches.match('/index.html');
          return cachedHtml || caches.match('/') || Response.error();
        })
    );
    return;
  }

  // Assets estáticos: solo cachear respuestas válidas (status 200) y evitar guardar HTML bajo /assets/
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        const isAssetHtmlMismatch =
          url.pathname.startsWith('/assets/') && contentType.includes('text/html');
        if (response.ok && response.status === 200 && !isAssetHtmlMismatch) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification.data?.url || '/';
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          const clientOrigin = new URL(client.url).origin;
          if (clientOrigin === self.location.origin) {
            if (typeof client.navigate === 'function') {
              try {
                await client.navigate(targetUrl);
              } catch {
                // Ignora si no se puede navegar
              }
            }
            if (typeof client.focus === 'function') {
              return client.focus();
            }
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
