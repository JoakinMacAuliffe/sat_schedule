// Offline app shell. VERSION is replaced with the commit id when the site is deployed.
// The satellite data has its own cache, managed by js/data.js.
const VERSION = 'dev';
const SHELL = `sat-shell-${VERSION}`;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css', 'i18n/en.json',
  'js/advice.js', 'js/alerts.js', 'js/antenna.js', 'js/app.js', 'js/data.js', 'js/expect.js', 'js/facts.js', 'js/i18n.js', 'js/info.js', 'js/orbit.js', 'js/overrides.js', 'js/places.js', 'js/plots.js', 'js/radio.js', 'js/setup.js', 'js/store.js', 'js/story.js', 'js/sync-form.js', 'js/sync.js', 'js/ui.js', 'js/worker.js',
  'config/antennas.json', 'config/decoders.json', 'config/receivers.json', 'config/satellites.json', 'config/software.json', 'vendor/satellite.js',
  'fonts/b612-latin-400-normal.woff2', 'fonts/b612-latin-700-normal.woff2', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
];

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const c = await caches.open(SHELL);
  await c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('sat-shell-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  const root = new URL('./', self.location).pathname;
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || !u.pathname.startsWith(root) || u.pathname.startsWith(`${root}data/`)) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match(e.request.mode === 'navigate' ? 'index.html' : e.request, { ignoreSearch: true });
    // While developing, prefer the files on disk.
    if (hit && VERSION !== 'dev') return hit;
    try { return await fetch(e.request); } catch (err) { if (hit) return hit; throw err; }
  })());
});
