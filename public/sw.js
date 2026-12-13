/*
 * 오프라인 지원 (PWA)
 *  - 온라인이면 항상 네트워크에서 최신 파일을 받고(받은 것은 저장), 오프라인일 때만 저장해 둔 것을 쓴다.
 *    → 새 배포 직후에 옛 파일과 새 파일이 섞이는 일이 없음
 *  - 저장할 때는 브라우저 HTTP 캐시를 건너뛰고(cache: 'reload') 받아 항상 같은 버전끼리 저장
 *  - /api 는 저장하지 않음
 * __V__ 는 배포할 때 버전(커밋)으로 바뀐다.
 */
const VERSION = '__V__';
const CACHE = 'subway-fighter-' + VERSION;
const ASSETS = ['./', 'index.html', 'config.js', 'style.css', 'data.js', 'schematic.js', 'schedule.js', 'netmap.js', 'route.js', 'congestion.js', 'app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html')))
  );
});
