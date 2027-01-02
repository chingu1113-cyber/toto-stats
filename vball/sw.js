/* 배구 전용(/vball/) — NETWORK-FIRST service worker
   항상 최신 버전을 먼저 불러오고, 오프라인일 때만 캐시를 사용합니다.
   (배포 직후 HTTP 캐시의 옛 파일이 섞이지 않도록 cache: 'reload'로 네트워크 원본을 받습니다.) */
const CACHE_NAME = 'vball-v1';
const SHELL = ['./', './index.html', './styles.css', './data.js', './app.js', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('vball-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(new Request(e.request.url, { cache: 'reload' }))
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
