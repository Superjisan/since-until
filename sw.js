const CACHE_NAME = 'since-until-v7';
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'js/countdown.js',
  'js/analytics.js',
  'js/app.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'favicon.ico',
  'apple-touch-icon.png',
  'icons/icon-32.png',
  'icons/icon-192.png',
  'icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname.startsWith('/s/')) {
    event.respondWith(fetch(event.request).catch(() => caches.match('/').then((cached) => cached || Response.error())));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(event.request).then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(event.request, response.clone());
      }
      return response;
    }).catch(() => caches.match(event.request).then((cached) => cached || Response.error())));
    return;
  }
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => cached || fetch(event.request))
  );
});
