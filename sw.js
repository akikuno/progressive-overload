// キャッシュをすぐ返し、裏で更新する。更新は次に開いたときに反映される。
const PREFIX = 'progressive-overload-';
const CACHE = `${PREFIX}v1`;
const FILES = [
  './', 'css/style.css', 'manifest.webmanifest',
  'js/app.js', 'js/model.js', 'js/progression.js', 'js/store.js', 'js/chart.js',
  'js/config.js', 'js/sync.js', 'js/merge.js', 'js/log.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const cached = caches.open(CACHE).then((c) => c.match(e.request));
  const fresh = fetch(e.request).then(async (res) => {
    if (res.ok) {
      const copy = res.clone();
      await (await caches.open(CACHE)).put(e.request, copy);
    }
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(cached.then((hit) => hit ?? fresh));
});
