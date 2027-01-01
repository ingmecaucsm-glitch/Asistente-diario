// Permite abrir la app sin internet. "Red primero": con internet carga siempre
// la versión más nueva; sin internet usa la copia guardada.
// Otras apps del mismo sitio comparten el almacén de copias: aquí solo se
// borran las que empiezan con "despensa-".
const PREFIJO = 'despensa-';
const CACHE = PREFIJO + 'v1';
const ARCHIVOS = ['./', 'index.html', 'styles.css', 'app.js', 'sync.js', 'firebase-config.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'lib/firebase/firebase-app.js', 'lib/firebase/firebase-auth.js', 'lib/firebase/firebase-firestore.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIJO) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok) e.waitUntil(cache.put(req, res.clone()));
      return res;
    } catch (err) {
      const r = await cache.match(req, { ignoreSearch: true });
      if (r) return r;
      if (req.mode === 'navigate') return cache.match('index.html');
      throw err;
    }
  })());
});
