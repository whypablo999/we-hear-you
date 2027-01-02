/**
 * We Hear You (WHY) — Service Worker for Offline-Ready "Serasa Offline" Play
 * - App shell (HTML/CSS/JS/Stage art): Cache-first with background refresh
 * - Song manifest: Network-first with offline cache fallback (picks up new GitHub songs fast!)
 * - Song audio & pre-baked charts: Cache-first (0ms latency on replay!)
 */
const SHELL_CACHE = 'why-shell-v4';
const SONG_CACHE = 'why-songs-v3';

const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './assets/stage-bg.webp',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './js/config.js',
  './js/storage.js',
  './js/audio-engine.js',
  './js/chart-analyzer.js',
  './js/demo-tracks.js',
  './js/renderer.js',
  './js/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== SONG_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Always check network first for manifest.json so new Flow Music songs show up immediately
  if (url.pathname.endsWith('/songs/manifest.json')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches.open(SONG_CACHE).then((c) => c.put('./songs/manifest.json', clone));
          return res;
        })
        .catch(() => caches.match('./songs/manifest.json'))
    );
    return;
  }

  // Audio files, charts, and album covers -> Cache-first for instant repeat play
  if (url.pathname.includes('/songs/')) {
    event.respondWith(
      caches.open(SONG_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const fresh = await fetch(req);
        if (fresh.ok) cache.put(req, fresh.clone());
        return fresh;
      })
    );
    return;
  }

  // App shell -> Cache-first + silent background update
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      const net = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);
      return hit || (await net) || caches.match('./index.html');
    })
  );
});
