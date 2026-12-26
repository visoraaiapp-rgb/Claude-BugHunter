// Service worker STREAMIX : l'interface reste disponible hors ligne (pour lire les téléchargements).
// Les vidéos et le catalogue en ligne ne passent pas par le cache.
const VERSION = 'streamix-v3';
const SHELL = [
  '/', '/index.html', '/css/app.css', '/js/app.js', '/js/ui.js', '/js/store.js', '/js/auth.js', '/js/plans.js',
  '/js/catalog.js', '/js/player.js', '/js/downloads.js', '/js/views/home.js', '/js/views/browse.js', '/js/views/title.js',
  '/js/views/library.js', '/js/views/account.js', '/js/views/premium.js', '/js/views/legal.js', '/data/catalog.json',
  '/vendor/hls.min.js', '/vendor/supabase.js', '/assets/logo.svg', '/assets/emblem.svg', '/assets/tmdb.png', '/icons/favicon.svg',
  '/icons/icon-192.png', '/manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // réseau d'abord (mises à jour immédiates), cache en secours
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))),
  );
});
