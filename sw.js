/* Service Worker - Apotek Ellise Stock Opname PWA */
const VERSION = 'ellise-v1.0.0';
const SHELL_CACHE = 'shell-' + VERSION;
const RUNTIME_CACHE = 'runtime-' + VERSION;

/* App shell: file lokal yang wajib tersedia offline */
const SHELL_ASSETS = [
  './',
  './index.html',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './favicon-64.png'
];

/* CDN pihak ketiga (di-cache saat pertama dipakai) */
const CDN_HOSTS = ['cdn.jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.addAll(SHELL_ASSETS).catch(() => {
        /* jika satu gagal, tetap lanjut agar SW terpasang */
      })
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; /* POST ke Apps Script: jangan disentuh SW */

  const url = new URL(req.url);

  /* Panggilan ke Google Apps Script / API: selalu network, jangan di-cache */
  if (
    url.hostname.endsWith('script.google.com') ||
    url.hostname.endsWith('googleusercontent.com') ||
    url.search.includes('action=')
  ) {
    return; /* biarkan browser handle (app.js sudah punya fallback IndexedDB) */
  }

  /* CDN libs: stale-while-revalidate */
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(req));
    return;
  }

  /* Navigasi (buka halaman): network-first, fallback ke index.html offline */
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html'))
    );
    return;
  }

  /* Aset lokal lain (same-origin): cache-first */
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetchAndCache(req, SHELL_CACHE))
    );
    return;
  }

  /* default: coba network, fallback cache */
  event.respondWith(fetch(req).catch(() => caches.match(req)));
});

function fetchAndCache(req, cacheName) {
  return fetch(req).then((res) => {
    if (res && res.status === 200) {
      const copy = res.clone();
      caches.open(cacheName).then((c) => c.put(req, copy));
    }
    return res;
  });
}

function staleWhileRevalidate(req) {
  return caches.open(RUNTIME_CACHE).then((cache) =>
    cache.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            cache.put(req, res.clone());
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
}
