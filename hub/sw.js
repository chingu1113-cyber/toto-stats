/* 4방 앱 (로또 · 토토 · 농배 · 주식) — cache-first service worker
   scope: /toto-stats/hub/  ·  설치 시 cache: 'reload'로 네트워크 원본을 받습니다.
   자기 캐시(toto-hub-*)만 읽고 써서, 루트 '토토 통계' 캐시와 섞이지 않게 합니다. */
const CACHE_NAME = 'toto-hub-v8';
const SCOPE = new URL('./', self.location).pathname;
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  '../icon-192.png',
  '../icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('toto-hub-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // hub 바깥(토토 통계 본편) 요청은 이 워커가 가로채지 않는다.
  if (!url.pathname.startsWith(SCOPE)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req, { ignoreSearch: true }).then((cached) => {
        if (cached) return cached;

        return fetch(req).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(req, response.clone()).catch(() => {});
          }
          return response;
        }).catch(() =>
          cache.match('./index.html').then((fallback) => fallback || cache.match('./'))
        );
      })
    )
  );
});
