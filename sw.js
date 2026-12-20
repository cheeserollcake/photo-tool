// 서비스워커: 앱 파일(HTML/JS/CSS/라이브러리)만 캐시해서 설치·오프라인 실행을 돕습니다.
// 사진, 템플릿, 결과물은 이 파일을 거치지 않으며 어디에도 저장되지 않습니다.
const CACHE = 'photo-tool-v1';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // 네트워크 우선(항상 최신 버전), 실패 시 캐시
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req)));
});
