/* 版本化缓存：改任何文件时同步升级 CACHE，避免旧 shell + 新 JS 的 DOM 契约不一致 */
const CACHE = 'cuoti-pro-v11';

// 全部依赖本地化，首访后断网也能打开、也能生成 PDF（jsPDF 不依赖 CDN）
const CORE = [
  './', './index.html', './style.css',
  './db.js', './image.js', './pdf.js', './app.js',
  './extra.js', './extra.css',
  './jspdf.umd.min.js',
  './manifest.json', './icon.svg',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(CORE.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      return fetch(e.request).then(res => {
        if (res && res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => {
        if (e.request.mode === 'navigate') return caches.match('./index.html');
        return hit || Response.error();
      });
    })
  );
});
