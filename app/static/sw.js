// Service worker : appli installable, interface disponible sans réseau, tomes téléchargés lus depuis l'appareil.
const CACHE = "collecmaison-v41", OFF = "cm-offline";
const SHELL = ["/", "/static/css/app.css?v=36", "/static/css/shell.css?v=36", "/static/css/reader.css?v=36", "/static/js/main.js?v=36", ...["core", "library", "item", "scan", "reading", "pages", "barcode", "reader", "panels", "textfit", "seams", "analyse", "analyse.worker", "bubbles", "stage", "home", "palette", "spines", "video", "shelf", "quality", "offline", "paneledit", "bilan", "motion", "ambient"].map((f) => `/static/js/${f}.js`),
  "/static/vendor/zxing.min.js", "/static/icon-192.png", "/static/img/wood.webp", "/static/img/wall.webp", "/static/fonts/inter.woff2", "/static/fonts/fraunces.woff2"];
const good = (r) => r.ok && !r.redirected;                 // jamais la page de connexion à la place de l'interface
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => fetch(u, { cache: "no-cache" }).then((r) => good(r) && c.put(u, r)).catch(() => {}))))); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== OFF).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
const IMG = /^\/api\/komga\/(books\/[\w-]+\/pages\/\d+|thumb\/books\/[\w-]+)$/, DATA = /^\/api\/(komga\/books\/[\w-]+|meta|reading-marks)$/, ALWAYS = /^\/api\/(meta|reading-marks)$/;
const late = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("lent")), ms))]);
// réseau d'abord ; copie gardée si le réseau manque, traîne ou si le serveur est en panne
async function netFirst(req, box, opt, ms, save) {
  const c = await caches.open(box), hit = await c.match(req, opt);
  const net = fetch(req).then((r) => { if (good(r) && (save || hit)) c.put(req, r.clone()).catch(() => {}); return r; });
  if (!hit) return net;
  net.catch(() => {});
  try { const r = await late(net, ms); return r.status >= 500 ? hit : r; } catch (e) { return hit; }
}
self.addEventListener("fetch", (e) => {
  const q = e.request, u = new URL(q.url), p = u.pathname;
  if (q.method !== "GET" || u.origin !== location.origin || p.startsWith("/media/") || p === "/login" || p === "/logout") return;
  if (p.startsWith("/api/")) {
    if (q.headers.get("X-Direct")) return;
    if (IMG.test(p)) return e.respondWith(caches.open(OFF).then((c) => c.match(q, { ignoreVary: true })).then((h) => h || fetch(q)));
    if (DATA.test(p)) return e.respondWith(netFirst(q, OFF, { ignoreVary: true }, 5000, ALWAYS.test(p)));
    return;
  }
  e.respondWith(netFirst(q, CACHE, { ignoreVary: true, ignoreSearch: true }, 4000, true));
});
