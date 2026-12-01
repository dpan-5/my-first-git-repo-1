/* Lumen Deep service worker: offline-first app shell.
 *
 * All paths are relative to this file so the site works under a GitHub Pages sub-path.
 * Bump CACHE when shipping changes so clients pick up the new shell.
 *
 * Regenerate the module list in PRECACHE (from the repo root):
 *   find src -name '*.js' | sort | sed "s#.*#  './&',#"
 */
const CACHE = 'lumen-deep-v2';
const FONT_CACHE = 'lumen-deep-fonts-v1';

const PRECACHE = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './src/audio/audio.js',
  './src/recorder/recorder.js',
  './src/report/report.js',
  './src/challenges/challenges.js',
  './src/challenges/panel.js',
  './src/chronicle/chronicle.js',
  './src/chronicle/panel.js',
  './src/cinema/director.js',
  './src/controls/controls.js',
  './src/fieldguide/fieldguide.js',
  './src/lab/design.js',
  './src/lab/lab.js',
  './src/lens/lens.js',
  './src/lineage/tree.js',
  './src/main.js',
  './src/minimap/minimap.js',
  './src/persist/persist.js',
  './src/pwa.js',
  './src/photo/photo.js',
  './src/render/renderer.js',
  './src/scenarios/scenarios.js',
  './src/sim/genome.js',
  './src/sim/names.js',
  './src/sim/rng.js',
  './src/sim/serialize.js',
  './src/sim/world.js',
  './src/timeline/panel.js',
  './src/timeline/timeline.js',
  './src/tour/tour.js',
  './src/ui/chart.js',
  './src/ui/dom.js',
  './src/ui/feed.js',
  './src/ui/inspector.js',
  './src/ui/radar.js',
  './src/ui/season.js',
  './src/ui/species.js',
  './src/ui/ui.js',
];

const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('lumen-deep-') && k !== CACHE && k !== FONT_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (FONT_HOSTS.has(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event, req));
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Deep links carry query params (?seed=…); serve the cached shell regardless.
    event.respondWith(networkFirst(req, { ignoreSearch: true }, './index.html'));
    return;
  }
  // Network-first so new deploys (and local development) are picked up
  // immediately; the cache is only the offline fallback.
  event.respondWith(networkFirst(req));
});

async function networkFirst(req, matchOpts, fallback) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, matchOpts);
    if (hit) return hit;
    if (fallback) {
      const shell = await cache.match(fallback);
      if (shell) return shell;
    }
    throw err;
  }
}

async function cacheFirst(req, matchOpts, fallback) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, matchOpts);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  } catch (err) {
    if (fallback) {
      const shell = await cache.match(fallback);
      if (shell) return shell;
    }
    throw err;
  }
}

async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(FONT_CACHE);
  const hit = await cache.match(req);
  const network = fetch(req)
    .then((res) => {
      // Opaque (no-cors) responses have status 0; cache them too so fonts work offline.
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit);
  if (hit) {
    event.waitUntil(network.then(() => undefined));
    return hit;
  }
  const res = await network;
  return res || Response.error();
}
