// Service worker : rend l'appli installable et garde l'interface en cache (jamais les données).
const CACHE = "collecmaison-v37";
const SHELL = ["/", "/static/css/app.css?v=32", "/static/js/main.js?v=32", "/static/js/core.js", "/static/js/library.js", "/static/js/item.js", "/static/js/scan.js",
  "/static/js/reading.js", "/static/js/pages.js", "/static/js/barcode.js", "/static/js/reader.js", "/static/js/panels.js", "/static/js/textfit.js", "/static/js/cuts.js", "/static/js/bubbles.js", "/static/js/stage.js", "/static/js/home.js", "/static/js/palette.js", "/static/css/shell.css", "/static/css/reader.css", "/static/js/spines.js", "/static/js/video.js", "/static/js/shelf.js", "/static/vendor/zxing.min.js", "/static/icon-192.png", "/static/fonts/inter.woff2", "/static/fonts/fraunces.woff2"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname.startsWith("/media/")) return;
  e.respondWith(fetch(e.request).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request)));
});
