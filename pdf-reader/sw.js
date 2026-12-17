const VERSION = 'pdf-reader-v2';
const BASE = new URL('./', self.location.href).href;
const INDEX = new URL('./index.html', BASE).href;
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/pdf.min.mjs',
  './vendor/pdf.worker.min.mjs',
].map((path) => new URL(path, BASE).href);
const CDN_PREFIX = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    const cache = await caches.open(VERSION);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') {
      // Network first so a fresh deploy is picked up, with the cached shell as fallback.
      event.respondWith(
        fetch(request).catch(async () => {
          const cache = await caches.open(VERSION);
          return (await cache.match(INDEX)) || (await cache.match(BASE)) || Response.error();
        })
      );
      return;
    }
    event.respondWith(cacheFirst(request));
    return;
  }

  // Optional PDF.js assets (CMaps, standard fonts, WASM decoders, ICC profiles) come from the CDN.
  if (request.url.startsWith(CDN_PREFIX)) {
    event.respondWith(cacheFirst(request));
  }
});
