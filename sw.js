// Tiene l'app disponibile anche senza rete. Cambia VERSIONE a ogni aggiornamento.
const VERSIONE = 'bubu-spese-1';
const FILE = ['./', 'index.html', 'app.js', 'stile.css', 'manifest.webmanifest',
  'icone/icona.svg', 'icone/icona-192.png', 'icone/icona-512.png', 'icone/icona-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(FILE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSIONE).map(x => caches.delete(x))))
    .then(() => self.clients.claim()));
});

// prima la rete (così gli aggiornamenti arrivano subito), poi la copia salvata
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      const copia = r.clone();
      caches.open(VERSIONE).then(c => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
