// Service Worker v12: giữ ứng dụng ổn định khi mạng 4G/Wi-Fi chập chờn hoặc chuyển nền trên điện thoại
const CACHE_NAME = 'onluyen-lythuyet-v12';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/admin.html',
  '/manifest.json',
  '/js/offline-queue.js',
  '/js/doc-processor.js',
  '/js/quiz-template.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;
  const url = new URL(req.url);

  // Không cache API động
  if (url.pathname.startsWith('/api/')) return;

  // Network-first cho các file nội bộ (có dự phòng cache khi mất mạng)
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.status === 200) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(req))
    );
  }
});
