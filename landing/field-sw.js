// Grill Field Companion · Service Worker (no Workbox).
// P5 (R = 109): cache "grill-109-v1". Bump to -v2 when any file changes; activate deletes the old cache.
const CACHE = 'grill-109-v1';

// The app shell: every file the page needs, including the worker and the modules it imports.
// If one name here is wrong, cache.addAll rejects and the whole install fails.
const SHELL = [
  './field.html',
  './css/field.css',
  './js/field-app.js',
  './js/field-db.js',
  './js/field-geo.js',
  './js/field-storage.js',
  './js/field-analysis.js',
  './js/field-chart.js',
  './js/field-worker.js',
  './field-manifest.json',
  './assets/field-icon-192.png',
  './assets/field-icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()), // take over without waiting for old tabs to close
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('grill-109-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Cache first, then the network. A page navigation that is not cached (for example "/" offline)
// gets the cached app page, so the app never shows the browser's offline error.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).catch(() => {
        if (req.mode === 'navigate') return caches.match('./field.html');
        return new Response('Offline and not cached', { status: 503, statusText: 'Offline' });
      });
    }),
  );
});
