const CACHE_VERSION = 'patchwork-pwa-__BUILD_VERSION__';
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const PRECACHE_ASSETS = __PRECACHE_ASSETS__;
const LEAFLET_ORIGIN = 'https://unpkg.com';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('patchwork-pwa-') && key !== CACHE_VERSION && key !== RUNTIME_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function cachePut(cacheName, request, response) {
  if (!response || (!response.ok && response.type !== 'opaque')) return;
  caches.open(cacheName).then((cache) => cache.put(request, response)).catch(() => {});
}

function networkFirstNavigation(request) {
  return fetch(request)
    .then((response) => {
      const contentType = response.headers.get('content-type') || '';
      if (response.ok && contentType.includes('text/html')) {
        cachePut(CACHE_VERSION, '/index.html', response.clone());
      }
      return response;
    })
    .catch(async () => {
      const cached = await caches.match('/index.html');
      return cached || Response.error();
    });
}

function cacheFirstStaticAsset(request) {
  return caches.match(request).then((cached) => {
    if (cached) return cached;
    return fetch(request).then((response) => {
      cachePut(CACHE_VERSION, request, response.clone());
      return response;
    });
  });
}

function staleWhileRevalidate(request) {
  return caches.open(RUNTIME_CACHE).then(async (cache) => {
    const cached = await cache.match(request);
    const networkPromise = fetch(request)
      .then((response) => {
        if (response.ok || response.type === 'opaque') {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
      .catch(() => null);

    if (cached) return cached;
    const networkResponse = await networkPromise;
    return networkResponse || Response.error();
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/api/') || url.pathname === '/health.json' || url.pathname === '/version.json')
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(cacheFirstStaticAsset(request));
    return;
  }

  if (url.origin === LEAFLET_ORIGIN) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
