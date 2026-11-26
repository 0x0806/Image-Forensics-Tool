/* Offline cache for the static app shell. Images are never cached or uploaded. */
const CACHE = 'fx-v3.0.0';
const ASSETS = ['./', 'index.html', 'style.css', 'icon.svg', 'manifest.webmanifest', 'js/util.js', 'js/parsers.js', 'js/decoders.js', 'js/analyses.js', 'js/ui.js', 'js/decode.js', 'js/modules1.js', 'js/modules2.js', 'js/app.js',
  'vendor/libheif/libheif-bundle.js', 'vendor/jxl/decode.js', 'vendor/jxl/utils.js', 'vendor/jxl/codec/dec/jxl_dec.js', 'vendor/jxl/codec/dec/jxl_dec.wasm'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // map/weather lookups go straight to the network
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
