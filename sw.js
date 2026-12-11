// Macht die App ohne Internet nutzbar: erst das Netz, sonst die gespeicherte Fassung.
const CACHE = 'notenpult-2';
const FILES = ['./', 'index.html', 'app.js', 'app.css', 'lokal.js', 'programm.js', 'drive.js', 'drive-config.js', 'pdf.mjs', 'pdf.worker.mjs',
  'qrcode.mjs', 'lesen.html', 'lesen.js', 'lesen.css', 'buch.json', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
