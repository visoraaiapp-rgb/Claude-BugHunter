// Service worker : rend le jeu installable et charge l'interface même avec un réseau lent.
// Le jeu lui-même reste en ligne (multijoueur).
const CACHE = 'san-v7';
const SHELL = ['/jeu/', '/jeu/jeu.css', '/jeu/jeu.js', '/jeu/art.js', '/jeu/boot.js', '/jeu/icon-192.png', '/jeu/icon-512.png', '/jeu/logo.png', '/fonts/LuckiestGuy.ttf'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Réseau d'abord (toujours la dernière version), cache en secours.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && (url.pathname.startsWith('/jeu/') || url.pathname.startsWith('/fonts/'))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});
