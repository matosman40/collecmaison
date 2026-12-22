// CollecMaison — point d'entrée et navigation
import { $, $$, S, api, closeSheet, sheet, ic, view, esc, openPhoneSheet, countUp, dressMeta, toast } from "./core.js";
import { viewLibrary, invalidateLibrary, closePick } from "./library.js";
import { viewItem, openItemSheet } from "./item.js";
import { viewScan, stopCamera } from "./scan.js";
import { viewLecture, viewSerie } from "./reading.js";
import { viewReader, leaveReader } from "./reader.js";
import { viewStats, viewWishlist, viewSettings, viewHistory } from "./pages.js";
import { viewVideo } from "./video.js";
import { viewQuality } from "./quality.js";
import { viewHome } from "./home.js";
import { viewSaved, saved, ready } from "./offline.js";
import { viewBilan } from "./bilan.js";
import * as mv from "./motion.js";
import { openPalette, closePalette, paletteOpen } from "./palette.js";

// [clé, icône, nom, adresse] ; sur téléphone la barre du bas montre les 4 premières + Scanner, le reste est dans Menu
const NAV = [["accueil", "home", "Accueil", "#/"], ["biblio", "library", "Collection", "#/biblio"], ["lecture", "read", "Lire", "#/lecture"], ["video", "film", "Vidéos", "#/video"], ["envies", "star", "Envies", "#/envies"], ["stats", "chart", "Valeur", "#/stats"]];
const TITLES = { accueil: "Accueil", biblio: "Collection", lecture: "Lire", video: "Vidéos", scan: "Scanner", envies: "Envies", stats: "Valeur", reglages: "Réglages", historique: "Historique", qualite: "Contrôle des fiches", telecharges: "Sur cet appareil", bilan: "Mes lectures" };
// couleur du mur derrière les étagères
export const WALLS = [["vert", "Vert bibliothèque"], ["nuit", "Nuit"], ["encre", "Bleu encre"], ["prune", "Prune"]];
export const wall = (v) => { if (v) { try { localStorage.setItem("cm.wall", v); } catch (e) {} document.documentElement.dataset.wall = v; const c = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(); $('meta[name="theme-color"]').content = c; } return document.documentElement.dataset.wall || "vert"; };
window.__wall = wall; window.__walls = WALLS;

const add = () => openItemSheet({ category: "livre", condition: "bon" });

function buildChrome() {
  const link = ([k, i, l, h]) => `<a href="${h}" data-v="${k}" title="${l}">${ic(i)}<span class="lb">${l}</span></a>`;
  const ver = `v${S.meta.version_short || S.meta.version}`, full = `${ver}${S.meta.build_date ? ` du ${S.meta.build_date}` : ""}`;
  $("#side").innerHTML = `<a class="brand" href="#/"><img src="/static/icon-192.png" alt=""><span>CollecMaison</span></a>
    <button class="s-find" data-a="find" title="Rechercher partout">${ic("search")}<span class="lb">Rechercher</span><kbd>${/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"} K</kbd></button>
    <nav aria-label="Navigation">${NAV.map(link).join("")}</nav>
    <div class="s-act"><a class="btn primary" href="#/scan" data-v="scan" title="Scanner">${ic("scan")}<span class="lb">Scanner</span></a><button class="btn" data-a="add" title="Ajouter à la main">${ic("plus")}<span class="lb">Ajouter</span></button></div>
    <div class="s-foot"><button data-a="phone" title="Ouvrir sur le téléphone">${ic("phone")}<span class="lb">Sur le téléphone</span></button><a href="#/reglages" data-v="reglages" title="Réglages">${ic("gear")}<span class="lb">Réglages</span></a><span class="ver" title="Version installée : ${esc(full)}">${esc(ver)}</span></div>`;
  $("#top").innerHTML = `<a class="brand" href="#/"><img src="/static/icon-192.png" alt=""><span>CollecMaison</span></a><button class="tbtn" data-a="find" aria-label="Rechercher">${ic("search")}</button><button class="tbtn" data-a="menu" aria-label="Menu">${ic("menu")}</button>`;
  $("#tabs-bar").innerHTML = `${NAV.slice(0, 2).map(link).join("")}<a href="#/scan" data-v="scan" class="scan"><span>${ic("scan")}</span><span class="lb">Scanner</span></a>${NAV.slice(2, 4).map(link).join("")}`;
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return;
    if (a === "find") openPalette(); if (a === "add") { closeSheet(true); add(); } if (a === "phone") { closeSheet(true); openPhoneSheet(); } if (a === "menu") menu(full);
  });
  document.title = "CollecMaison";
}
function menu(full) {
  const it = (h, i, l, s, a = "") => `<${h ? `a href="${h}"` : `button data-a="${a}"`} class="m-it">${ic(i)}<span><b>${l}</b><small>${s}</small></span></${h ? "a" : "button"}>`;
  const sh = sheet(`<div class="m-list">${it("#/envies", "star", "Envies", "Ce que tu cherches")}${it("#/stats", "euro", "Valeur", "Estimation, plus-values, exports")}${it("#/bilan", "chart", "Mes lectures", "Pages lues, que lire ensuite")}${it("#/telecharges", "download", "Sur cet appareil", "Tomes à lire sans réseau")}${it("", "plus", "Ajouter à la main", "Sans code-barres", "add")}${it("#/historique", "clock", "Historique des scans", "Tout ce que tu as vérifié")}${it("#/qualite", "check", "Contrôle des fiches", "Titres et jaquettes à valider")}${it("", "phone", "Ouvrir sur un téléphone", "QR code d'accès", "phone")}${it("#/reglages", "gear", "Réglages", S.update ? "Nouvelle version disponible" : full)}</div>`);
  sh.onclick = (e) => { if (e.target.closest("a")) closeSheet(); };
}

// chaque étape de l'historique porte un numéro : on sait si on avance ou si on revient, et où on en était dans la page
let at = 0, lastY = 0; const spots = new Map();
try { history.scrollRestoration = "manual"; } catch (e) {}
addEventListener("scroll", () => { lastY = scrollY; }, { passive: true });
// sens du glissement : vers la droite ou la gauche entre onglets, vers l'avant quand on ouvre une fiche
let moveDir = null, tabNow = -1;
const dirTo = (v) => { const k = NAV.findIndex((n) => n[0] === v), d = k < 0 ? 1 : tabNow < 0 ? 0 : Math.sign(k - tabNow); return d; };
async function route() {
  spots.set(at, lastY); const at0 = at;
  const i = history.state?.i, back = i !== undefined && i <= at;   // égal : la page se rafraîchit sur place
  if (i === undefined) { if (!S.swap) at++; history.replaceState({ i: at }, ""); } else at = i;
  const here = at, y = back ? spots.get(at) || 0 : 0;
  S.canBack = at > 1; const same = i === at0, swap = S.swap; S.swap = false; lastY = 0;
  const to = (location.hash || "#/").split("/")[1] || "accueil";
  if (!same && !swap) mv.leave(to, back);
  mv.visit(back); moveDir = same || swap || to === "lire" ? null : back ? -1 : dirTo(to);
  try { await routeInner(); } finally { if (here === at) mv.arrive(); }
  if (y && here === at) { const t0 = performance.now(); const go = () => { if (here !== at || (scrollY && Math.abs(scrollY - y) < 2)) return; if (document.documentElement.scrollHeight - innerHeight >= y || performance.now() - t0 > 1500) scrollTo(0, y); else setTimeout(go, 60); }; go(); }
  const v = $("#view"); if (!v || location.hash.startsWith("#/lire")) return;
  setTimeout(() => countUp(v), 60);
}
async function routeInner() {
  const [, v = "", a, b] = (location.hash || "#/").split("/");
  if (v !== "scan") await stopCamera();
  if (v !== "lire") { leaveReader(); document.body.classList.remove("reading"); }
  closeSheet(true); closePick(); closePalette();
  const tab = { "": "accueil", item: "biblio", serie: "biblio", qualite: "biblio", kserie: "lecture", lire: "lecture", telecharges: "lecture", bilan: "lecture", historique: "scan" }[v] || v;
  $$("[data-v]", document.body).forEach((x) => { if (x.closest("#side, #tabs-bar")) { x.classList.toggle("active", x.dataset.v === tab); x.dataset.v === tab ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current"); } });
  document.title = `${TITLES[v || "accueil"] ? `${TITLES[v || "accueil"]} · ` : ""}CollecMaison`;
  document.body.dataset.page = v || "accueil";
  scrollTo(0, 0); mv.navMark(); tabNow = NAV.findIndex((n) => n[0] === tab);
  if (moveDir !== null) mv.enter(moveDir);
  try {
    if (v === "telecharges") return await viewSaved(!navigator.onLine);
    if (!navigator.onLine && v !== "lire") return await viewSaved(true);
    if (v === "bilan") return await viewBilan();
    if (!v || v === "accueil") return await viewHome();
    if (v === "scan") return await viewScan();
    if (v === "lecture") return await viewLecture();
    if (v === "video") return await viewVideo(a ? decodeURIComponent(a) : "");
    if (v === "qualite") return await viewQuality();
    if (v === "lire" && a) return await viewReader(a, b);
    if (v === "envies") return await viewWishlist();
    if (v === "stats") return await viewStats();
    if (v === "reglages") return await viewSettings(a || "");
    if (v === "historique") return await viewHistory();
    if (v === "item" && a) return await viewItem(a);
    if (v === "serie" && a) return await viewSerie("papier", a, b || "");
    if (v === "kserie" && a) return await viewSerie("komga", a);
    if (v !== "biblio") { location.replace("#/"); return; }
    return await viewLibrary();
  } catch (e) {
    // serveur injoignable : on propose ce qui est sur l'appareil
    if (e instanceof TypeError && /fetch|load|network/i.test(e.message)) { await ready; if (saved().length) return viewSaved(true); }
    view().innerHTML = `<div class="empty"><div class="e">${ic("warn")}</div><h3>Cette page n'a pas pu s'ouvrir</h3>${esc(e.message)}<br><br><button class="btn" onclick="location.reload()">Recharger</button></div>`; }
}

(async function init() {
  try { S.meta = dressMeta(await api("/api/meta")); }
  catch (e) { view().innerHTML = `<div class="empty"><div class="e">${ic("server")}</div><h3>Le serveur ne répond pas</h3>Vérifie que CollecMaison est démarré dans CasaOS.<br><br><button class="btn primary" onclick="location.reload()">Réessayer</button></div>`; return; }
  let w = "vert"; try { w = localStorage.getItem("cm.wall") || "vert"; } catch (e) {} wall(w);
  buildChrome();
  addEventListener("hashchange", route);
  addEventListener("cm:changed", invalidateLibrary);
  addEventListener("online", () => { if ($(".off-note")) route(); });
  addEventListener("keydown", (e) => {
    const typing = e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); paletteOpen() ? closePalette() : openPalette(); }
    else if (e.key === "/" && !typing && !document.body.classList.contains("reading")) { e.preventDefault(); openPalette(); }
    else if (e.key === "Escape" && !document.body.classList.contains("reading")) closeSheet();
  });
  route(); document.fonts?.ready.then(mv.navMark);
  // nouvelle version publiée sur GitHub mais pas encore installée sur le serveur ?
  setTimeout(async () => { try { const u = await api("/api/update-check"); if (u.update) { S.update = u; document.body.classList.add("has-update"); } } catch (e) {} }, 2500);
  if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});
})();
