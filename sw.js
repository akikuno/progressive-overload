// キャッシュをすぐ返し、裏で更新を確認する。変わっていたら画面に知らせる。
const PREFIX = 'progressive-overload-';
const CACHE = `${PREFIX}v2`;
const FILES = [
  './', 'css/style.css', 'manifest.webmanifest',
  'js/app.js', 'js/model.js', 'js/progression.js', 'js/store.js', 'js/chart.js',
  'js/config.js', 'js/sync.js', 'js/merge.js', 'js/log.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// HTTPキャッシュ(GitHub Pages は10分)を通さず、必ずサーバーに確認する
async function refresh(request, hit) {
  const res = await fetch(request.url, { cache: 'no-cache' });
  if (!res.ok) return res;
  const changed = hit && (await hit.clone().text()) !== (await res.clone().text());
  await (await caches.open(CACHE)).put(request, res.clone());
  if (changed) for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage('updated');
  return res;
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const hit = caches.open(CACHE).then((c) => c.match(e.request));
  const fresh = hit.then((h) => refresh(e.request, h?.clone()));
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(hit.then((h) => h ?? fresh));
});
