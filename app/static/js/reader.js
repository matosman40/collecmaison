// Liseuse Komga : manga (droite → gauche), classique / BD (gauche → droite), webtoon (défilement continu),
// vertical page par page, double page, et lecture guidée vignette par vignette.
import { $, $$, api, esc, toast, sheet, closeSheet, ic, view, S, popover } from "./core.js";
import { analyse, known } from "./analyse.js";
import { createStage } from "./stage.js";
import { turnPage, level } from "./motion.js";
import { editPanels } from "./paneledit.js";
import { has, download, remove, waiting, pending, holdProgress, dropProgress, logReading, autoClean } from "./offline.js";
import { planViews, planZones, TEXT_PRIOR } from "./textfit.js";

const MODES = [
  { id: "rtl", label: "Manga", desc: "Page par page, de droite à gauche" },
  { id: "ltr", label: "Classique / BD", desc: "Page par page, de gauche à droite" },
  { id: "vertical", label: "Vertical", desc: "Page par page, en glissant vers le haut" },
  { id: "webtoon", label: "Webtoon", desc: "Défilement continu, sans marge entre les pages" },
];
// taille visée à l'écran (pixels CSS) pour les majuscules du texte, MESURÉE sur chaque page : une case dont le texte serait plus petit
// est parcourue en plusieurs parties
const TSIZES = [{ id: 0, label: "Case entière", px: 0, short: "▣" }, { id: 1, label: "Petit", px: 8, short: "S" }, { id: 2, label: "Moyen", px: 10, short: "M" }, { id: 3, label: "Grand", px: 12.5, short: "L" }, { id: 4, label: "Très grand", px: 15.5, short: "XL" }];
// voile autour de la case
const DIMS = [{ id: 0, label: "Léger", a: 0.45 }, { id: 1, label: "Sombre", a: 0.84 }, { id: 2, label: "Noir", a: 1 }];
const FITS = [{ id: "screen", label: "Page entière" }, { id: "width", label: "Largeur" }, { id: "height", label: "Hauteur" }];

const load = () => { try { return JSON.parse(localStorage.getItem("cm.reader2") || "{}"); } catch (e) { return {}; } };
const saveAll = (o) => { try { localStorage.setItem("cm.reader2", JSON.stringify(o)); } catch (e) {} };

let cleanup = null;
export function leaveReader() { if (cleanup) { cleanup(); cleanup = null; } }

// at : page demandée (« fin » = dernière page, quand on revient au tome précédent)
export async function viewReader(bookId, at = "") {
  leaveReader();
  document.body.classList.add("reading");
  const v = view();
  v.innerHTML = `<div class="reader"><div class="spinner" style="margin-top:40vh"></div></div>`;
  let b;
  try { b = await api(`/api/komga/books/${bookId}`); }
  catch (e) { v.innerHTML = `<div class="reader"><div class="endcard"><div><h2>Impossible d'ouvrir ce tome</h2><p>${esc(e.message)}</p><button class="btn" onclick="history.back()">Retour</button></div></div></div>`; return; }

  const total = b.pages || b.pages_info.length || 1;
  const info = (n) => b.pages_info.find((p) => p.n === n) || {};
  const tall = b.pages_info.slice(1, 8).filter((p) => p.w && p.h && p.h / p.w > 2.2).length >= 4;
  const auto = /RIGHT_TO_LEFT/.test(b.reading_direction || "") ? "rtl" : /WEBTOON/.test(b.reading_direction || "") || tall ? "webtoon"
    : /VERTICAL/.test(b.reading_direction || "") ? "vertical" : /LEFT_TO_RIGHT/.test(b.reading_direction || "") ? "ltr" : (R0_mode(b) || "ltr");
  const all = load();
  const R0 = b.reading || {};
  function R0_mode(bb) { return (bb.reading || {}).mode || ""; }
  const P = { mode: R0.mode || auto, double: !!R0.double, panels: !!R0.panels, pdir: R0.pdir || "auto", mini: true, overview: false, fit: "screen", ts: 2, dim: 1, turn: "turn", guide: "zone", ...(all.default || {}) };
  if ((all.default || {}).tsv !== 2) P.ts = 2;   // les tailles de texte ont changé de sens (elles sont mesurées) : on repart de « Moyen »
  // par défaut on va directement à la 1re case ; la vue « page entière d'abord » seulement si choisie explicitement
  if (!(all.default && all.default.ovSet)) P.overview = false;
  if (P.panels && P.mode === "webtoon") P.mode = P.pdir === "rtl" ? "rtl" : "ltr";
  let scope = R0.scope && R0.scope !== "auto" ? R0.scope : "series";
  const folder = (b.series_path || "").replace(/\\/g, "/").replace(/\/[^/]+\/?$/, "");
  const scopeKey = (sc) => (sc === "series" ? b.series_id : sc === "path" ? (R0.scope === "path" && R0.prefix ? R0.prefix : folder) : b.library_id);
  const persistDevice = () => { all.default = { ...(all.default || {}), fit: P.fit, overview: P.overview, mini: P.mini, ts: P.ts, dim: P.dim, turn: P.turn, guide: P.guide, tsv: 2 }; saveAll(all); };
  const persist = () => {
    persistDevice();
    api("/api/reading-prefs", { method: "PUT", body: { scope, key: scopeKey(scope), prefs: { mode: P.mode, panels: P.panels, double: P.double, pdir: P.pdir } } }).catch(() => {});
  };

  // un tome déjà lu reste « lu » quand on le rouvre : la position de relecture est gardée sur cet appareil
  const again = () => { try { return JSON.parse(localStorage.getItem("cm.again") || "{}"); } catch (e) { return {}; } };
  const held = pending(bookId);                 // position lue sans réseau, pas encore envoyée
  if (held) { if (held.completed) b.completed = true; else b.page = Math.max(held.page, b.page || 0); }
  let done = !!b.completed;
  const asked = at === "fin" ? total : parseInt(at, 10) || 0;
  let page = Math.max(1, Math.min(total, asked || (done ? again()[bookId] || 1 : b.page || 1)));
  if (at) history.replaceState(history.state, "", `#/lire/${bookId}`);
  // changer de tome remplace l'étape en cours : « Retour » ramène toujours là d'où on est parti
  const swap = (h) => { if (location.hash === h) return; S.swap = true; location.replace(h); };
  const openBook = (id, where = "") => swap(`#/lire/${id}${where ? `/${where}` : ""}`);
  const quit = () => (S.canBack ? history.back() : swap(`#/kserie/${b.series_id}`));
  let marks = [], trail = [];                   // marque-pages du tome ; positions quittées par un saut
  let panelIdx = -1;               // -1 = vue d'ensemble de la page
  let panels = [];                 // étapes de lecture (case entière ou fenêtre d'une grande case)
  let rawRects = [], detected = 0, pg = null;   // pg = mesure du texte de la page affichée
  let pageTok = 0, loading = false;             // loading : page en cours de chargement / d'analyse (les commandes attendent)
  let uiOn = true, saveT, ended = false, uiT;
  const url = (n) => `/api/komga/books/${bookId}/pages/${n}`;
  const R = $(".reader", v);
  R.innerHTML = `
    <div class="stage" id="stage"></div><div class="scroll hidden" id="scroll"></div>
    <div class="pv hidden" id="pv"><div class="pw" id="pw"><img id="pvimg" alt="" draggable="false"><canvas class="pfx"></canvas><canvas class="pfx"></canvas></div><div class="pspin" id="pspin"></div></div><div class="pmap hidden" id="pmap"></div>
    <div class="pmini hidden" id="pmini" aria-hidden="true"><img id="pmimg" alt="" draggable="false"><div class="pmv" id="pmv"></div></div>
    <div class="zone l" data-z="l"></div><div class="zone c" data-z="c"></div><div class="zone r" data-z="r"></div>
    <button class="narrow l" id="ar-l" aria-label="Précédent"></button><button class="narrow r" id="ar-r" aria-label="Suivant"></button>
    <div class="ui top"><button class="ibtn" id="r-back" title="Retour" aria-label="Retour">${ic("back")}</button>
      <div class="ttl"><b>${esc(b.series_title || b.title)}</b><span>Tome ${esc(b.number || "?")}</span></div>
      <button class="ibtn big" id="r-full" title="Plein écran (F)" aria-label="Plein écran">${ic("expand")}</button><button class="ibtn big" id="r-map" title="Voir toutes les cases de la page (C)" aria-label="Toutes les cases" style="display:none">${ic("page")}</button><button class="ibtn big" id="r-ts" title="Taille du texte à l'écran" style="display:none">A</button>
      <button class="ibtn lab" id="r-panels" title="Façon de lire (V)">${ic("panels")}<span id="r-gl"></span></button><button class="ibtn" id="r-set" title="Réglages de lecture" aria-label="Réglages de lecture">${ic("tune")}</button><button class="ibtn" id="r-more" title="Autres actions" aria-label="Autres actions">${ic("more")}</button></div>
    <div class="ui bot"><div class="pgline"><span id="r-pg"></span><span id="r-mode-l"></span></div><input type="range" min="1" max="${total}" value="${page}" id="r-range" aria-label="Page">
      <div class="r-acts"><button id="a-prev" ${b.previous ? "" : "disabled"} title="Tome précédent (P)">${ic("prevt")}<span>Tome ${esc(b.previous?.number || "préc.")}</span></button><button id="a-undo" disabled title="Revenir où tu étais (Retour arrière)">${ic("undo")}<span>Revenir</span></button><button id="a-pages" title="Toutes les pages (G)">${ic("grid")}<span>Pages</span></button><button id="a-mark" title="Marque-page (B)">${ic("mark")}<span>Marquer</span></button><button id="a-next" ${b.next ? "" : "disabled"} title="Tome suivant (N)">${ic("nextt")}<span>Tome ${esc(b.next?.number || "suiv.")}</span></button></div></div>
    <i class="ribbon" id="ribbon"></i><i id="sab" class="sab"></i><div class="dock"><button id="dk-l" aria-label="Gauche">${ic("left")}</button><button class="dk-m" id="dk-m"><b id="dk-t"></b><span class="segs" id="segs"></span></button><button id="dk-menu" aria-label="Menus de lecture">${ic("menu")}</button><button id="dk-r" aria-label="Droite">${ic("right")}</button></div>`;
  const stage = $("#stage", R), scroll = $("#scroll", R), pv = $("#pv", R), pvimg = $("#pvimg", R), pspin = $("#pspin", R);
  const rtl = () => P.mode === "rtl";
  // sens des cases : suit le mode de lecture, sauf choix explicite (une BD lue « à la japonaise » ou l'inverse)
  const prtl = () => (P.pdir === "auto" ? rtl() : P.pdir === "rtl");
  const isDouble = () => P.double && !P.panels && ["rtl", "ltr"].includes(P.mode) && innerWidth > innerHeight;

  let pend = null, warned = false, moved = false;
  const flush = () => {
    clearTimeout(saveT); if (!pend) return; const body = pend; pend = null;
    return fetch(`/api/komga/books/${bookId}/progress`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true })
      .then((r) => { if (!r.ok) throw 0; warned = false; dropProgress(bookId); }).catch(() => { holdProgress(bookId, body); if (!warned) { warned = true; toast("Pas de connexion : ta page est gardée ici et partira vers Komga plus tard"); } });
  };
  // journal de lecture : une page compte si on y reste un peu ; le temps s'arrête après 3 minutes sans avancer
  const seen = new Set(); let sent = 0, secs = 0, beatT = performance.now(), seenT, fin = 0;
  const beat = () => { const t = performance.now(); if (!document.hidden) secs += Math.min(180, (t - beatT) / 1000); beatT = t; };
  const flushLog = () => {
    beat(); const pages = seen.size - sent; if (pages <= 0 && !fin) return;
    logReading({ day: new Date().toLocaleDateString("sv"), book_id: bookId, series_id: b.series_id || "", series: b.series_title || b.title, number: b.number || "", pages: Math.max(0, pages), seconds: Math.round(secs), finished: fin === 1 });
    sent = seen.size; secs = 0; if (fin === 1) fin = 2;
  };
  const save = (n) => {
    clearTimeout(seenT); const now = isDouble() ? spreadOf(n) : [n]; seenT = setTimeout(() => now.forEach((x) => seen.add(x)), 1200);
    if (done) { const a = again(); if (n >= total) delete a[bookId]; else a[bookId] = n; try { localStorage.setItem("cm.again", JSON.stringify(a)); } catch (e) {} return; }
    if (n === 1 && !b.page && !moved) return;   // tome seulement ouvert : il n'entre pas dans les lectures en cours
    moved = true; pend = { page: n, completed: n >= total }; clearTimeout(saveT); saveT = setTimeout(flush, 800);
  };
  // images prêtes d'avance (décodées), dans les deux sens
  const pics = new Map();
  const pic = (n) => { let p = pics.get(n); if (!p) { const im = new Image(); im.src = url(n); p = im.decode().then(() => im); p.catch(() => pics.delete(n)); pics.set(n, p); if (pics.size > 6) pics.delete(pics.keys().next().value); } return p; };
  const preload = (n) => { for (const k of [n + 1, n + 2, n - 1]) if (k >= 1 && k <= total) pic(k).catch(() => {}); };
  const layout = () => R.classList.toggle("docked", dockOn());
  const setUi = (on) => { uiOn = on; R.classList.toggle("ui-off", !on); clearTimeout(uiT); if (on) uiT = setTimeout(() => ($(".pop, .sheet") ? setUi(true) : setUi(false)), 5000); };
  const modeText = () => `${MODES.find((m) => m.id === P.mode).label}${P.panels && P.mode !== "webtoon" ? (P.guide === "zone" ? ", équilibré" : ", case par case") : ""}${isDouble() ? ", double page" : ""}`;
  // flèches : la flèche dorée est toujours « suivant », placée du côté du sens de lecture
  const arrows = () => {
    const web = P.mode === "webtoon", vert = P.mode === "vertical", nextLeft = rtl();
    R.classList.toggle("web", web);
    $(".r-acts", R).classList.toggle("rev", nextLeft); $("#a-prev svg", R).outerHTML = ic(nextLeft ? "nextt" : "prevt"); $("#a-next svg", R).outerHTML = ic(nextLeft ? "prevt" : "nextt");
    for (const [L_, R_] of [[$("#ar-l", R), $("#ar-r", R)], [$("#dk-l", R), $("#dk-r", R)]]) {
      L_.classList.toggle("next", !vert && nextLeft); R_.classList.toggle("next", vert || !nextLeft);
      L_.innerHTML = ic(vert ? "up" : "left"); R_.innerHTML = ic(vert ? "down" : "right");
      L_.title = !vert && nextLeft ? "Suivant" : "Précédent"; R_.title = !vert && nextLeft ? "Précédent" : "Suivant"; L_.setAttribute("aria-label", L_.title); R_.setAttribute("aria-label", R_.title);
    }
  };
  // place réservée aux commandes : la case n'est jamais dessous
  const dockOn = () => innerWidth < 1100 && innerHeight > innerWidth;   // téléphone ou tablette tenus droits : les flèches sont en bas, jamais sur l'image
  const tablet = () => Math.min(innerWidth, innerHeight) >= 700;
  const insets = () => {
    const pr = $("#sab", R), sb = pr.offsetHeight, st = pr.offsetWidth;
    if (dockOn()) return { l: 4, r: 4, t: 6 + st, b: 64 + sb };
    const side = innerHeight < 520 ? 58 : 78;
    return { l: side, r: side, t: innerHeight < 520 ? 4 : 12, b: innerHeight < 520 ? 10 : 20 };
  };
  const segs = () => {
    const el = $("#segs", R), n = panels.length, on = P.panels && n > 1 && P.mode !== "webtoon";
    el.classList.toggle("rev", on && prtl());
    el.innerHTML = !on ? `<i class="bar"><u style="width:${(page / total) * 100}%"></u></i>`
      : n <= 24 ? panels.map((p, i) => `<i class="${i < panelIdx ? "ok" : i === panelIdx ? "on" : ""} ${p.part ? "sub" : ""}"></i>`).join("") : `<i class="bar"><u style="width:${((panelIdx + 1) / n) * 100}%"></u></i>`;
  };
  const acts = () => {
    const m = $("#a-mark", R), u = $("#a-undo", R), on = marks.includes(page), last = trail[trail.length - 1];
    $("#ribbon", R).classList.toggle("on", on); m.classList.toggle("on", on); $("span", m).textContent = on ? "Marquée" : "Marquer"; m.setAttribute("aria-pressed", on);
    u.disabled = !last; $("span", u).textContent = last ? `Page ${last}` : "Revenir";
  };
  // saut (curseur, vignettes, marque-page…) : on retient d'où on vient pour pouvoir y revenir
  const jump = (n, keep = true) => {
    n = Math.max(1, Math.min(total, n)); if (n === page && !ended) return;
    if (keep) { trail.push(page); if (trail.length > 20) trail.shift(); }
    $(".endcard", R)?.remove(); ended = false;
    if (P.mode === "webtoon") { page = n; $(`img[data-n="${n}"]`, scroll)?.scrollIntoView(); label(); save(n); } else showPage(n, 0);
  };
  const undo = () => { if (trail.length) jump(trail.pop(), false); };
  const toggleMark = async (n = page) => {
    const on = !marks.includes(n);
    try { marks = (await api(`/api/reading-marks/${bookId}`, { method: "PUT", body: { page: n, on, title: b.series_title || b.title, number: b.number } })).pages; acts(); toast(on ? `Marque-page posé page ${n}` : `Marque-page retiré page ${n}`); } catch (e) { toast(e.message); }
  };
  const restart = () => { jump(1); toast("Retour à la page 1", { label: "Annuler", on: undo }); };
  // toutes les pages en vignettes
  const pagesSheet = () => {
    const sh = sheet(`<h2>Pages</h2>${marks.length ? `<div class="chips pg-marks">${marks.map((n) => `<button class="chip" data-n="${n}">${ic("mark")} Page ${n}</button>`).join("")}</div>` : ""}
      <div class="pg-grid ${rtl() ? "rtl" : ""}">${b.pages_info.map((p) => `<button data-n="${p.n}" class="${p.n === page ? "on" : ""}" aria-label="Page ${p.n}"><span style="aspect-ratio:${p.w && p.h ? Math.max(0.5, Math.min(1.6, p.w / p.h)) : 0.67}"><img loading="lazy" src="/api/komga/books/${bookId}/pages/${p.n}/thumb" alt="" onerror="this.onerror=null;this.src='${url(p.n)}'">${marks.includes(p.n) ? ic("mark") : ""}</span><b>${p.n}</b></button>`).join("")}</div>`);
    sh.classList.add("wide");
    sh.onclick = (e) => { const t = e.target.closest("[data-n]"); if (t) { closeSheet(); jump(+t.dataset.n); } };
    setTimeout(() => $(".pg-grid .on", sh)?.scrollIntoView({ block: "center" }), 60);
  };
  const keysSheet = () => sheet(`<h2>Raccourcis clavier</h2><dl class="kv keys">${[["← →", "Avancer ou reculer, dans le sens de lecture"], ["Espace", "Suivant"], ["Début / Fin", "Première ou dernière page"], ["G", "Toutes les pages"], ["B", "Poser ou retirer un marque-page"], ["Retour arrière", "Revenir où tu étais avant un saut"], ["P / N", "Tome précédent ou suivant"], ["V", "Page entière, équilibré ou case par case"], ["C", "Toutes les cases de la page"], ["E", "Corriger les cases de la page"], ["+  −  0", "Zoomer, dézoomer, recadrer (case par case)"], ["F", "Plein écran"], ["Échap", "Quitter la lecture"]].map(([k, t]) => `<dt>${k}</dt><dd>${t}</dd>`).join("")}</dl>`);
  const mark = async (lu) => {
    clearTimeout(saveT); pend = null;
    try {
      if (lu) { await api(`/api/komga/books/${bookId}/progress`, { method: "POST", body: { page: total, completed: true } }); done = true; toast("Tome marqué comme lu"); }
      else { await api(`/api/komga/books/${bookId}/progress`, { method: "DELETE" }); done = false; toast("Tome marqué comme non lu"); }
    } catch (e) { toast(e.message); }
  };
  const moreMenu = (btn) => popover(btn, [
    P.panels && P.mode !== "webtoon" && { icon: "cut", label: "Corriger les cases", on: () => fixPanels() },
    has(bookId) ? { icon: "trash", label: "Supprimer de cet appareil", on: () => remove(bookId).then(() => toast("Supprimé de cet appareil")) } : { icon: "download", label: waiting(bookId) ? "Téléchargement en cours" : "Télécharger sur cet appareil", on: () => download([bookId]) },
    { icon: "start", label: "Reprendre au début", on: restart },
    { icon: done ? "close" : "check", label: done ? "Marquer comme non lu" : "Marquer comme lu", on: () => mark(!done) },
    { icon: "series", label: "Voir la série", on: () => swap(`#/kserie/${b.series_id}`) }, { icon: "home", label: "Accueil", on: () => swap("#/") },
    dockOn() ? { icon: "expand", label: "Plein écran", on: () => $("#r-full", R).click() } : { icon: "keys", label: "Raccourcis clavier", on: keysSheet }]);
  const stepLabel = () => {
    const p = panels[panelIdx], roots = Math.max(...panels.map((x) => x.root)) + 1;
    return `${!detected || (p.clear && p.parts === 1) ? ", page entière" : p.n > 1 ? `, cases ${p.root + 1} à ${p.last + 1}` : `, case ${p.root + 1}`}${p.parts > 1 ? ` (${p.part + 1}/${p.parts})` : ""}`;
  };
  const label = () => {
    const sp = isDouble() && spreadOf(page).length > 1 ? `${spreadOf(page).join("-")}` : `${page}`;
    $("#r-pg", R).textContent = `${sp} / ${total}${P.panels && panels.length && panelIdx >= 0 ? stepLabel() : ""}`;
    $("#r-range", R).value = page; $("#r-mode-l", R).textContent = modeText();
    const q = panels[panelIdx];
    $("#dk-t", R).textContent = P.panels && q ? `Page ${page} · ${detected ? (q.clear && q.parts === 1 ? "entière" : q.n > 1 ? `cases ${q.root + 1} à ${q.last + 1}` : `case ${q.root + 1}`) : "entière"}${q.parts > 1 ? ` (${q.part + 1}/${q.parts})` : ""}` : `Page ${sp} sur ${total}`;
    beat(); segs(); acts();
    $("#r-panels", R).classList.toggle("on", P.panels && P.mode !== "webtoon"); $("#r-gl", R).textContent = !P.panels || P.mode === "webtoon" ? "Page" : P.guide === "zone" ? "Équilibré" : "Cases";
    arrows();
  };

  // ---------- double page : la 1re page (couverture) seule, puis 2-3, 4-5…
  const isWide = (n) => { const i = info(n); return i.w && i.h && i.w > i.h * 1.1; };
  function spreadOf(n) {
    if (n === 1 || isWide(n)) return [n];
    const first = n % 2 === 0 ? n : n - 1;
    const pair = [first, first + 1].filter((x) => x >= 2 && x <= total && !isWide(x));
    return pair.length ? pair : [n];
  }

  // ---------- fin de tome
  const now1 = () => { seen.add(total); flush(); flushLog(); };
  const closeEnd = () => { $(".endcard", R)?.remove(); ended = false; };
  const endCard = () => {
    if (ended) return;
    ended = true; save(total); if (!fin) { fin = 1; now1(); }
    const ec = document.createElement("div"); ec.className = "endcard";
    ec.innerHTML = `<div><div class="ec-bk ${rtl() ? "rtl" : ""}"><img src="${esc(b.thumb)}" alt=""><b>${ic("check")} Lu</b></div><h2>Tome ${esc(b.number || "")} terminé</h2><p class="muted">${esc(b.series_title || "")}${b.next ? "" : ". C'était le dernier tome disponible."}</p><div class="btns">
      ${b.next ? `<button class="btn primary" id="ec-next">${ic("play")} Lire le tome ${esc(b.next.number || "suivant")}</button>` : ""}
      <button class="btn" id="ec-serie">${ic("series")} Voir la série</button><button class="btn" id="ec-back">${ic("undo")} Dernière page</button><button class="btn" id="ec-quit">${ic("back")} Quitter</button></div></div>`;
    R.append(ec);
    if (b.next) $("#ec-next", ec).onclick = () => openBook(b.next.id);
    $("#ec-serie", ec).onclick = () => swap(`#/kserie/${b.series_id}`); $("#ec-quit", ec).onclick = quit;
    $("#ec-back", ec).onclick = closeEnd; ($("#ec-next", ec) || $("#ec-serie", ec)).focus();
  };

  // ---------- affichage page par page
  function showPage(n, dir = 1, atEnd = false) {
    if (n > total) return endCard();
    if (n < 1) { if (b.previous) openBook(b.previous.id, "fin"); else toast("C'est la première page"); return; }
    page = n; panels = []; panelIdx = -1; pageTok++; loading = false; pspin.classList.remove("on");
    if (zoomed) endZoom(false);
    if (P.panels) return showPanelsPage(atEnd);
    const pages = isDouble() ? spreadOf(n) : [n];
    if (rtl()) pages.reverse();
    stage.className = `stage ${pages.length > 1 ? "double" : ""} fit-${P.fit}`;
    const flat = P.turn === "none" || level() !== "full", paper = !flat && P.turn === "turn" && dir && P.fit === "screen" && P.mode !== "vertical";
    const anim = flat ? "" : P.mode === "vertical" ? (dir > 0 ? "in-up" : "in-down") : (dir > 0) !== rtl() ? "in-left" : "in-right";
    const put = () => (stage.innerHTML = pages.map((p) => `<img src="${url(p)}" alt="" class="${dir && !paper ? anim : ""}">`).join(""));
    paper ? turnPage(stage, R, dir, rtl(), put) : put();
    if (P.fit !== "screen") stage.scrollTop = 0;
    label(); save(Math.max(...pages)); preload(Math.max(...pages)); if (P.mode !== "webtoon") setTimeout(() => page === n && !P.panels && analyse(`${bookId}:${n}`, url(n), prtl()).catch(() => {}), 400);
  }
  const step = (d) => {
    if (ended) return d < 0 ? closeEnd() : b.next ? openBook(b.next.id) : undefined;
    if (P.panels) return stepPanel(d);
    if (isDouble()) { const sp = spreadOf(page); return showPage(d > 0 ? Math.max(...sp) + 1 : Math.min(...sp) - 1, d); }
    showPage(page + d, d);
  };

  // ---------- vignette par vignette
  // une petite case n'est pas agrandie au-delà de ce que l'image supporte (écran dense : un peu plus)
  const zoomCap = () => Math.min(4, Math.max(2.4, 2.4 * (devicePixelRatio || 1)));
  const pmini = $("#pmini", R), pmv = $("#pmv", R), pmimg = $("#pmimg", R);
  const scene = createStage({ img: pvimg, sheet: $("#pw", R), veils: $$(".pfx", R), insets, cap: zoomCap, dim: (q) => (DIMS.find((d) => d.id === P.dim) || DIMS[1]).a * (q.lit ? 0.72 : 1), onView: (r, lit) => drawMini(r, lit) });
  const fitTo = (rect, animate = true) => scene.show(rect, animate);
  // mini-page : la page entière avec le cadre de la case. Elle se range dans une zone libre ; s'il n'y en a pas, elle s'efface.
  // simple repère : on ne peut pas la toucher, et elle ne se pose jamais sur une flèche
  function drawMini(rect, lit) {
    const nw = pvimg.naturalWidth, nh = pvimg.naturalHeight; let spot = null;
    if (lit && P.mini && P.panels && P.guide === "case" && !dockOn() && rect.core && nw) {
      const a = scene.room(), low = innerHeight / 2 + 70;               // sous les flèches, qui sont à mi-hauteur
      for (const [x, w, right] of [[a.x, lit.x - 14 - a.x, 0], [lit.x + lit.w + 14, a.x + a.w - lit.x - lit.w - 14, 1]]) { const mw = Math.min(130, w, ((a.y + a.h - low) * nw) / nh); if (mw >= 46 && (!spot || mw > spot.w)) spot = { w: mw, x: right ? x + w - mw : x }; }
      if (spot) { spot.h = (spot.w * nh) / nw; spot.y = a.y + a.h - spot.h; }
    }
    pmini.classList.toggle("hidden", !spot); if (!spot) return;
    if (pmimg.getAttribute("src") !== pvimg.getAttribute("src")) pmimg.src = pvimg.getAttribute("src");
    Object.assign(pmini.style, { left: `${spot.x}px`, top: `${spot.y}px`, width: `${spot.w}px`, height: `${spot.h}px` });
    Object.assign(pmv.style, { left: `${(rect.x / nw) * 100}%`, top: `${(rect.y / nh) * 100}%`, width: `${(rect.w / nw) * 100}%`, height: `${(rect.h / nh) * 100}%` });
  }
  const whole = () => ({ x: 0, y: 0, w: pvimg.naturalWidth, h: pvimg.naturalHeight });
  // texte de chaque page mesuré dans l'image ; un tome dont on n'a jamais pu lire le texte garde une taille courante par défaut
  const bookTxt = { pages: 0, ratios: [] };
  function getPg(x) {
    if (!x.counted) {
      x.counted = true; bookTxt.pages++;
      if (!x.failed && x.glyphs >= 20 && x.cap) { bookTxt.ratios.push(x.cap / x.ref); if (bookTxt.ratios.length > 40) bookTxt.ratios.shift(); }
    }
    x.fb = 0;                                                        // repli quand rien n'a pu être mesuré sur cette page
    if (x.glyphs < 12) {
      if (x.failed) x.fb = TEXT_PRIOR * x.ref;
      else if (bookTxt.ratios.length) { const q = bookTxt.ratios.slice().sort((a, b) => a - b); x.fb = q[q.length >> 1] * x.ref; }
      else if (bookTxt.pages >= 4) x.fb = TEXT_PRIOR * x.ref;
    }
    return x;
  }
  // cases corrigées à la main (fractions de la page) : elles remplacent la détection, dans l'ordre choisi
  const fixes = b.panel_fixes || {};
  const casesOf = (n, img, auto) => (fixes[n] ? fixes[n].map(([x, y, w, h, q]) => ({ x: x * img.naturalWidth, y: y * img.naturalHeight, w: w * img.naturalWidth, h: h * img.naturalHeight, poly: q ? q.map(([a, c]) => [a * img.naturalWidth, c * img.naturalHeight]) : null })) : auto);
  function fixPanels() {
    if (!P.panels || loading || !pg) return; if (mapOn) showMap(false);
    const n = page;
    editPanels({ bookId, page: n, src: url(n), W: pvimg.naturalWidth, H: pvimg.naturalHeight, rects: rawRects, rtl: prtl(), onDone: (r) => { if (r) fixes[n] = r; else delete fixes[n]; if (page === n) showPage(n, 0); } });
  }
  const tsPx = () => (TSIZES.find((t) => t.id === P.ts) || TSIZES[2]).px;
  // étapes de lecture : cases détectées (ou page entière si aucune), coupées en parties si leur texte serait trop petit
  function plan() {
    const T = tsPx(), a = scene.room(), tab = tablet(), tol = tab ? 0.5 : 0.9; if (!pg) { panels = []; return; }
    // sur un grand écran, une case n'est coupée que si son texte serait vraiment trop petit
    panels = P.guide === "zone" ? planZones(rawRects, pg, a.w, a.h, (T || 9) * 0.7, tab ? T : T * 0.78, prtl(), zoomCap(), tab ? tol : 0.8, tab)
      : rawRects.length ? planViews(rawRects, pg, a.w, a.h, T, prtl(), zoomCap(), tol) : planZones([], pg, a.w, a.h, 6, T, prtl(), zoomCap(), tol, tab);
  }
  // la page s'affiche tout de suite ; ses cases arrivent d'un fil séparé, sans jamais bloquer l'écran
  function showPanelsPage(atEnd) {
    stage.classList.add("hidden"); pv.classList.remove("hidden");
    const n = page, mine = pageTok, key = `${bookId}:${n}`, src = url(n); loading = true; pg = null; rawRects = []; detected = 0;
    const slow = setTimeout(() => mine === pageTok && loading && pspin.classList.add("on"), 260);
    label(); save(n);
    const ready = (d) => { pg = getPg(d.pg); rawRects = casesOf(n, pvimg, d.rects); detected = rawRects.length; plan(); };
    pic(n).then(async () => {
      if (mine !== pageTok) return;
      if (pvimg.getAttribute("src") !== src) { pvimg.src = src; await pvimg.decode().catch(() => {}); if (mine !== pageTok) return; }
      clearTimeout(slow); pspin.classList.remove("on"); loading = false; scene.page();
      const d = known(key, prtl()), t0 = performance.now();
      const start = () => { if (!panels.length) panelIdx = -1; else panelIdx = atEnd ? panels.length - 1 : P.overview ? -1 : 0; };
      if (d) { ready(d); start(); }
      scene.show(panelIdx >= 0 ? panels[panelIdx] : whole(), false); label();
      if (level() !== "off") pv.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 130 });
      preload(n); setTimeout(() => { for (const k of [n + 1, n + 2]) if (k <= total && mine === pageTok) analyse(`${bookId}:${k}`, url(k), prtl()).catch(() => {}); }, d ? 60 : 350);
      if (!d) analyse(key, src, prtl()).then((q) => {
        if (mine !== pageTok) return; ready(q);
        // si tu as déjà commencé à regarder la page entière, on ne bouge pas tout seul : les cases attendent le prochain appui
        if (scene.free || peeking || mapOn || performance.now() - t0 > 2600) return label();
        start(); if (panelIdx >= 0) scene.show(panels[panelIdx]); label();
      }).catch(() => {});
    }).catch(() => { clearTimeout(slow); if (mine === pageTok) { loading = false; pspin.classList.remove("on"); toast("Cette page ne se charge pas"); } });
  }
  // carte : la page entière avec ses cases numérotées ; toucher une case pour y aller
  let mapOn = false;
  // toutes les cases, même quand elles sont lues par groupes : toucher la case mène au groupe qui la contient
  const planMap = () => rawRects.map((R, k) => [{ R, root: k, part: 0 }, Math.max(0, panels.findIndex((q) => (q.n > 1 ? k >= q.root && k <= q.last : q.root === k) && !q.part))]);
  function showMap(on) {
    mapOn = on;
    const m = $("#pmap", R);
    if (!on) { m.classList.add("hidden"); m.innerHTML = ""; fitTo(panelIdx >= 0 ? panels[panelIdx] : whole()); return; }
    const r = whole(), { s, x: tx, y: ty } = scene.fit(r);
    scene.show({ ...r, clear: 1 }); pmini.classList.add("hidden");
    const cur = panels[panelIdx] && { root: panels[panelIdx].root };
    m.innerHTML = detected ? planMap().map(([p, i]) => p.part === 0 && !p.clear ? `<button class="pm ${cur && cur.root === p.root ? "on" : ""}" data-i="${i}" style="left:${tx + p.R.x * s}px;top:${ty + p.R.y * s}px;width:${p.R.w * s}px;height:${p.R.h * s}px"><span>${p.root + 1}</span></button>` : "").join("")
      : `<div class="pm-none">Aucune case détectée sur cette page : elle s'affiche en entier.</div>`;
    m.insertAdjacentHTML("beforeend", `<button class="btn pm-fix">${ic("cut")} Corriger les cases</button>`);
    $(".pm-fix", m).onclick = (e) => { e.stopPropagation(); fixPanels(); };
    m.classList.remove("hidden");
    $$(".pm", m).forEach((bt) => (bt.onclick = (e) => { e.stopPropagation(); panelIdx = +bt.dataset.i; showMap(false); label(); }));
  }
  function stepPanel(d) {
    if (mapOn) showMap(false);
    const ni = panelIdx + d;
    if (panels.length && ni >= (P.overview ? -1 : 0) && ni < panels.length) {
      panelIdx = ni; fitTo(panelIdx >= 0 ? panels[panelIdx] : whole()); label();
      return;
    }
    // page suivante / précédente
    if (d > 0) showPage(page + 1, 1); else showPage(page - 1, -1, true);
  }

  // ---------- webtoon (défilement continu)
  function showWebtoon() {
    stage.classList.add("hidden"); pv.classList.add("hidden"); scroll.classList.remove("hidden");
    $$(".zone", R).forEach((z) => z.classList.add("hidden"));
    scroll.innerHTML = b.pages_info.map((p) => `<img data-n="${p.n}" loading="lazy" src="${url(p.n)}" style="aspect-ratio:${p.w && p.h ? `${p.w}/${p.h}` : "2/3"}">`).join("");
    const start = page, ims = $$("img", scroll); let tick = 0, ready = false;
    // page courante = celle qui passe au milieu de l'écran (marche aussi pour des images bien plus hautes que l'écran)
    const where = () => { tick = 0; if (!ready || !ims.length) return; const y = scroll.getBoundingClientRect().top + scroll.clientHeight / 2; let n = 1; for (const im of ims) { if (im.getBoundingClientRect().top <= y) n = +im.dataset.n; else break; } if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 4) n = total; if (n !== page) { page = n; label(); save(n); } };
    setTimeout(() => { $(`img[data-n="${start}"]`, scroll)?.scrollIntoView(); requestAnimationFrame(() => { ready = true; save(page); }); }, 60);
    let bottom = false;
    scroll.onclick = () => setUi(!uiOn);
    scroll.onscroll = () => {
      if (!tick) tick = requestAnimationFrame(where);
      const b0 = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 4;
      if (ready && b0 && !bottom) { if (page !== total) { page = total; label(); } endCard(); } bottom = b0;
    };
    label();
  }

  // ---------- zoom libre en lecture page par page : la page affichée passe dans la scène, exactement à la même place
  let zoomed = false, opening = null;
  function openZoom(px) {
    if (opening) return opening; if (zoomed || P.panels || P.mode === "webtoon" || ended) return Promise.resolve(zoomed);
    const L = $$("img", stage).filter((x) => x.naturalWidth), im = L.find((x) => { const q = x.getBoundingClientRect(); return px >= q.left && px <= q.right; }) || L[0]; if (!im) return Promise.resolve(false);
    const n = +(im.getAttribute("src").match(/(\d+)$/) || [])[1], mine = pageTok;
    return (opening = pic(n).then(async () => {
      if (mine !== pageTok) return false; if (pvimg.getAttribute("src") !== im.getAttribute("src")) { pvimg.src = im.getAttribute("src"); await pvimg.decode().catch(() => {}); }
      if (mine !== pageTok) return false; const q = im.getBoundingClientRect(); scene.page(); scene.from({ s: q.width / pvimg.naturalWidth, x: q.left, y: q.top }); scene.show(whole(), false); pv.classList.remove("hidden"); stage.style.visibility = "hidden"; zoomed = n; return true;
    }).catch(() => false).finally(() => (opening = null)));
  }
  function endZoom(anim = true) { if (!zoomed) return; zoomed = false; const off = () => { if (!zoomed && !P.panels) pv.classList.add("hidden"); stage.style.visibility = ""; }; if (!anim) return off(); scene.show(whole(), true, 240); setTimeout(off, 245); }
  // double appui : la case touchée remplit l'écran ; sans case, zoom à cet endroit
  async function smartZoom(x, y) {
    if (P.panels) return scene.free ? scene.reset() : scene.zoom(2, x, y, 260);
    if (zoomed) return endZoom(); if (!(await openZoom(x))) return;
    const d = known(`${bookId}:${zoomed}`, prtl()), V = scene.view, X = (x - V.x) / V.s, Y = (y - V.y) / V.s, L = d ? casesOf(zoomed, pvimg, d.rects) : [];
    const c = L.filter((q) => X >= q.x && X <= q.x + q.w && Y >= q.y && Y <= q.y + q.h).sort((a, b) => a.w * a.h - b.w * b.h)[0], a = scene.room(), k = c ? Math.min(a.w / c.w, a.h / c.h) / V.s : 0;
    if (c && k > 1.25) scene.show({ ...c, clear: 1, core: 1 }); else scene.zoom(2.2, x, y, 260);
  }

  function render() {
    zoomed = false; stage.style.visibility = "";
    if (!P.panels) $("#pmini", R)?.classList.add("hidden");
    const mb = $("#r-map", R); if (mb) mb.style.display = P.panels && P.mode !== "webtoon" ? "" : "none";
    const tb = $("#r-ts", R); if (tb) { tb.style.display = P.panels && P.mode !== "webtoon" ? "" : "none"; tb.textContent = `A${["", "–", "", "+", "++"][P.ts] ?? ""}`; }
    if (mapOn) showMap(false);
    scroll.classList.add("hidden"); scroll.innerHTML = ""; pv.classList.add("hidden"); stage.classList.remove("hidden");
    $$(".zone", R).forEach((z) => z.classList.remove("hidden"));
    R.dataset.mode = P.mode;
    if (P.mode === "webtoon") return showWebtoon();
    showPage(page, 0);
  }

  // ---------- commandes
  const zoneAct = (z) => {
    if (z === "c") return setUi(!uiOn);
    if (P.mode === "vertical") return step(z === "r" ? 1 : -1);
    step((z === "r") !== rtl() ? 1 : -1);
  };
  const inPanels = () => (P.panels || zoomed) && P.mode !== "webtoon" && !loading && !mapOn;
  let tapT = 0, quiet = 0;
  $$(".zone", R).forEach((z) => (z.onclick = (e) => {
    if (performance.now() - quiet < 350) return;                       // fin d'un glissement ou d'un zoom : pas un appui
    if (z.dataset.z !== "c" || P.mode === "webtoon" || mapOn || (!P.panels && P.fit !== "screen")) return zoneAct(z.dataset.z);
    // au centre : un appui = menus, deux appuis = zoom là où on a touché (ou retour à la case)
    if (tapT) { clearTimeout(tapT); tapT = 0; return smartZoom(e.clientX, e.clientY); }
    tapT = setTimeout(() => { tapT = 0; zoneAct("c"); }, 230);
  }));
  for (const [id, z] of [["ar-l", "l"], ["ar-r", "r"], ["dk-l", "l"], ["dk-r", "r"]]) $(`#${id}`, R).onclick = (e) => { e.stopPropagation(); zoneAct(z); };
  $("#dk-menu", R).onclick = (e) => { e.stopPropagation(); setUi(!uiOn); };
  $("#dk-m", R).onclick = (e) => { e.stopPropagation(); setUi(!uiOn); };
  // un doigt : glisser = case suivante, ou déplacer la vue si on a zoomé ; deux doigts : zoom ; appui long : page entière
  const pts = new Map(); let sx = null, sy = null, holdT = 0, peeking = false, panned = false, vel = [0, 0, 0];
  const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
  const onStage = (e) => !e.target.closest(".ui, .dock, .narrow, .pmini, .endcard, .pm, .pm-fix");
  const down = (e) => {
    if (!onStage(e)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 1) panned = false;
    if (pts.size === 1) { sx = e.clientX; sy = e.clientY; if (inPanels() && !zoomed) holdT = setTimeout(() => { peeking = true; scene.peek(true); pmini.classList.add("hidden"); }, 420); }
    else { clearTimeout(holdT); sx = null; if (!P.panels && !zoomed && P.fit === "screen") openZoom(mid().x); }
    scene.halt();
  };
  const move = (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    if (pts.size === 1 && sx !== null && Math.hypot(e.clientX - sx, e.clientY - sy) > 9) clearTimeout(holdT);
    if (!inPanels() || peeking) { p.x = e.clientX; p.y = e.clientY; return; }
    if (pts.size === 2) {
      const a = mid(); p.x = e.clientX; p.y = e.clientY; const b = mid();
      if (a.d > 0 && b.d > 0) scene.zoom(b.d / a.d, b.x, b.y); scene.pan(b.x - a.x, b.y - a.y); panned = true;
    } else {
      if ((scene.free || (zoomed && scene.view.s > scene.fit(whole()).s * 1.02)) && (panned || Math.hypot(e.clientX - sx, e.clientY - sy) > 7)) { const t = e.timeStamp, dt = Math.max(4, t - vel[2]), k = 0.35; vel = [vel[0] * (1 - k) + ((e.clientX - p.x) / dt) * k, vel[1] * (1 - k) + ((e.clientY - p.y) / dt) * k, t]; scene.pan(e.clientX - p.x, e.clientY - p.y); panned = true; }
      p.x = e.clientX; p.y = e.clientY;
    }
  };
  const up = (e) => {
    clearTimeout(holdT);
    if (!pts.delete(e.pointerId)) return;
    if (peeking) { if (!pts.size) { peeking = false; scene.reset(); quiet = performance.now(); } return; }
    if (panned) { quiet = performance.now(); sx = null; if (pts.size) { vel = [0, 0, e.timeStamp]; return; } if (scene.settle()) return zoomed ? endZoom() : scene.reset(); if (e.timeStamp - vel[2] < 60 && Math.hypot(vel[0], vel[1]) > 0.15) scene.glide(vel[0], vel[1]); vel = [0, 0, 0]; return; }
    if (sx === null || P.mode === "webtoon" || e.type === "pointercancel") return;
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (P.mode === "vertical" && Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx)) { quiet = performance.now(); return step(dy < 0 ? 1 : -1); }
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { quiet = performance.now(); step((dx < 0) !== rtl() ? 1 : -1); }
  };
  R.addEventListener("pointerdown", down); R.addEventListener("pointermove", move); R.addEventListener("pointerup", up); R.addEventListener("pointercancel", up);
  R.addEventListener("contextmenu", (e) => { if (inPanels()) e.preventDefault(); });
  let wheelT = 0;
  R.addEventListener("wheel", (e) => {
    if (P.mode === "webtoon" || !onStage(e)) return;
    if (e.ctrlKey && !P.panels && !zoomed && P.fit === "screen") { e.preventDefault(); return openZoom(e.clientX); }
    if (inPanels() && (e.ctrlKey || scene.free)) { e.preventDefault(); return scene.zoom(Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY); }
    if (P.fit !== "screen" && !P.panels) return;
    if (Math.abs(e.deltaY) < 24 || performance.now() - wheelT < 420) return;
    wheelT = performance.now(); step(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });
  // à la souris, les menus reviennent quand on approche du haut ou du bas de l'écran
  R.addEventListener("mousemove", (e) => { if (!uiOn && !dockOn() && (e.clientY < 56 || e.clientY > innerHeight - 30)) setUi(true); });
  const onKey = (e) => {
    if (e.key === "Escape" && $(".sheet")) return closeSheet();
    if (e.key === "Escape" && $(".pop")) return;
    if (e.key === "Escape" && mapOn) return showMap(false);
    if (e.key === "Escape" && !isFs()) return $("#r-back", R).click();
    if (e.target.closest && e.target.closest("input,select,textarea,.sheet")) return;
    if (e.key === "+" && !P.panels && !zoomed) return openZoom(innerWidth / 2).then((o) => o && scene.zoom(1.5, innerWidth / 2, innerHeight / 2, 200));
    if (inPanels() && (e.key === "+" || e.key === "-")) return scene.zoom(e.key === "+" ? 1.3 : 1 / 1.3, innerWidth / 2, innerHeight / 2, 160);
    if (e.key === "0" && inPanels()) return zoomed ? endZoom() : scene.reset();
    if (/^c$/i.test(e.key) && P.panels) return $("#r-map", R).click();
    if (/^e$/i.test(e.key) && !e.ctrlKey && !e.metaKey) return fixPanels();
    if (/^v$/i.test(e.key)) return setGuide(GUIDES[(GUIDES.findIndex((x) => x[0] === guideNow()) + 1) % 3][0]);
    if (e.key === "f" || e.key === "F") return $("#r-full", R).click();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^g$/i.test(e.key)) return pagesSheet(); if (/^b$/i.test(e.key)) return toggleMark(); if (e.key === "Backspace") { e.preventDefault(); return undo(); }
    if (/^n$/i.test(e.key) && b.next) return openBook(b.next.id); if (/^p$/i.test(e.key) && b.previous) return openBook(b.previous.id);
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); return jump(e.key === "Home" ? 1 : total); } if (e.key === "?") return keysSheet();
    if (P.mode === "webtoon") return;
    if (e.key === "ArrowRight") step(rtl() ? -1 : 1);
    if (e.key === "ArrowLeft") step(rtl() ? 1 : -1);
    if (e.key === "ArrowDown" || e.key === " ") { e.preventDefault(); step(1); }
    if (e.key === "ArrowUp") step(-1);
  };
  addEventListener("keydown", onKey);
  // écran redimensionné / pivoté / taille de texte changée : on recalcule les fenêtres en gardant la même case
  const replan = () => {
    if (loading || !pg) return;
    const cur = panels[panelIdx];
    plan();
    if (cur && panels.length) {
      const f = cur.part / cur.parts;
      let best = 0, bd = 9;
      panels.forEach((p, i) => { if (p.root === cur.root) { const d = Math.abs(p.part / p.parts - f); if (d < bd) { bd = d; best = i; } } });
      panelIdx = best;
    } else panelIdx = panels.length && cur ? 0 : -1;
  };
  const onResize = () => { layout(); if (zoomed) endZoom(false); if (loading) return; if (P.panels && !pv.classList.contains("hidden") && pvimg.naturalWidth) { replan(); fitTo(panelIdx >= 0 ? panels[panelIdx] : whole(), false); label(); } else if (P.double) render(); };
  addEventListener("resize", onResize);
  const rg = $("#r-range", R);
  rg.oninput = () => { setUi(true); $("#r-pg", R).textContent = `Aller page ${rg.value} / ${total}`; };
  rg.onchange = () => { jump(+rg.value); rg.blur(); };
  $("#r-back", R).onclick = quit;
  $("#a-prev", R).onclick = () => b.previous && openBook(b.previous.id); $("#a-next", R).onclick = () => b.next && openBook(b.next.id);
  $("#a-undo", R).onclick = undo; $("#a-pages", R).onclick = pagesSheet; $("#a-mark", R).onclick = () => toggleMark();
  $("#r-more", R).onclick = (e) => moreMenu(e.currentTarget);
  $$(".ui", R).forEach((u) => u.addEventListener("click", () => uiOn && setUi(true)));
  api("/api/reading-marks").then((m) => { marks = m[bookId]?.pages || []; acts(); }).catch(() => {});
  const fsEl = document.documentElement;
  const canFs = !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  $("#r-full", R).onclick = async () => {
    if (!canFs) return toast(matchMedia("(display-mode: standalone)").matches ? "Tu es déjà en plein écran" : "Sur iPhone : partage → « Sur l'écran d'accueil », puis ouvre l'appli depuis l'icône pour lire en plein écran");
    try {
      if (isFs()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else { await (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl, { navigationUI: "hide" }); setUi(false); }
    } catch (e) { toast("Plein écran refusé par le navigateur"); }
  };
  const onFs = () => { $("#r-full", R).classList.toggle("on", isFs()); setTimeout(onResize, 120); };
  document.addEventListener("fullscreenchange", onFs); document.addEventListener("webkitfullscreenchange", onFs);
  // taille du texte : chaque appui passe au niveau suivant (la case est alors parcourue en plus ou moins de fenêtres)
  const setTs = (id, quiet) => {
    P.ts = id; persistDevice();
    const t = TSIZES.find((x) => x.id === id) || TSIZES[2];
    $("#r-ts", R).textContent = `A${["", "–", "", "+", "++"][id] ?? ""}`;
    if (!quiet) toast(id ? `Texte : ${t.label}` : "Texte : case entière à l'écran");
    if (!loading && P.panels && !pv.classList.contains("hidden") && pvimg.naturalWidth) { replan(); fitTo(panelIdx >= 0 ? panels[panelIdx] : whole()); label(); }
  };
  $("#r-ts", R).onclick = (e) => { e.stopPropagation(); setTs((P.ts + 1) % TSIZES.length); };
  $("#r-map", R).onclick = (e) => { e.stopPropagation(); if (!P.panels) return; showMap(!mapOn); };
  const GUIDES = [["page", "page", "Page entière", "La page complète, zoom au doigt"], ["zone", "panels", "Équilibré", "Grands morceaux faits de cases entières"], ["case", "expand", "Case par case", "Une case à la fois, le reste assombri"]];
  const guideNow = () => (P.panels && P.mode !== "webtoon" ? P.guide : "page");
  const setGuide = (g) => {
    P.panels = g !== "page"; if (P.panels) P.guide = g;
    if (P.panels && P.mode === "webtoon") P.mode = P.pdir === "rtl" ? "rtl" : "ltr";      // le défilement continu ne se découpe pas
    persist(); arrows(); render(); toast(GUIDES.find((x) => x[0] === g)[2]);
  };
  $("#r-panels", R).onclick = (e) => popover(e.currentTarget, GUIDES.map(([k, i, l]) => ({ icon: guideNow() === k ? "check" : i, label: l, on: () => setGuide(k) })));
  $("#r-set", R).onclick = () => {
    const sh = sheet(`<h2>Réglages de lecture</h2>${innerWidth < 560 && P.panels ? `<div class="btns" style="margin-bottom:14px"><button class="btn" id="s-map">${ic("page")} Toutes les cases</button></div>` : ""}
      <div class="h3">Façon de lire</div><div class="gd" id="gd">${GUIDES.map(([k, i, l, d]) => `<button data-g="${k}" class="${guideNow() === k ? "on" : ""}">${ic(i)}<b>${l}</b><span>${d}</span></button>`).join("")}</div>
      <div class="h3" style="margin-top:18px">Sens des pages</div>
      <div class="list" id="m-list">${MODES.map((m) => `<div class="li mode-li ${P.mode === m.id ? "on" : ""}" data-m="${m.id}"><div class="ph">${ic({ rtl: "left", ltr: "right", vertical: "down", webtoon: "scroll" }[m.id])}</div><div class="tx"><b>${m.label}${m.id === auto ? ' <span class="badge sky">conseillé</span>' : ""}</b><span>${m.desc}</span></div></div>`).join("")}</div>
      <div class="h3" style="margin-top:18px">Options</div>
      <div class="h3" style="margin-top:12px">Ordre des cases</div>
      <div class="seg full" id="pdir">${[["auto", "Auto"], ["ltr", "Gauche à droite"], ["rtl", "Droite à gauche"]].map(([k, l]) => `<button data-d="${k}" class="${P.pdir === k ? "on" : ""}" style="font-size:12.5px;white-space:normal">${l}</button>`).join("")}</div>
      <div class="h3" style="margin-top:14px">Autour de la case</div>
      <div class="seg full" id="pdim">${DIMS.map((d) => `<button data-d="${d.id}" class="${P.dim === d.id ? "on" : ""}">${d.label}</button>`).join("")}</div>
      <div class="h3" style="margin-top:14px">Taille du texte</div>
      <div class="seg full" id="tsz">${TSIZES.map((t) => `<button data-t="${t.id}" class="${P.ts === t.id ? "on" : ""}" style="font-size:12.5px;white-space:normal">${t.label}</button>`).join("")}</div>
      <p class="muted" style="font-size:12px;margin:6px 2px 0">Le texte est mesuré sur chaque page. Une case reste entière tant qu'il est lisible ; sinon elle est lue en plusieurs vues, coupées entre les bulles.</p>
      <div class="switch-line" data-o="mini"><span class="switch ${P.mini ? "on" : ""}"></span><span>Mini-page dans un coin libre (case par case, sans gêner les flèches)</span></div>
      <div class="switch-line" data-o="overview"><span class="switch ${P.overview ? "on" : ""}"></span><span>Montrer d'abord la page entière avant ses cases</span></div>
      <div class="switch-line" data-o="double"><span class="switch ${P.double ? "on" : ""}"></span><span>Double page (téléphone à l'horizontale ou ordinateur)</span></div>
      <div class="h3" style="margin-top:14px">Changement de page</div>
      <div class="seg full" id="pturn">${[["turn", "Tourner"], ["slide", "Glisser"], ["none", "Immédiat"]].map(([k, l]) => `<button data-v="${k}" class="${P.turn === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="h3" style="margin-top:14px">Ajustement</div>
      <div class="seg full" id="fit">${FITS.map((f) => `<button data-f="${f.id}" class="${P.fit === f.id ? "on" : ""}">${f.label}</button>`).join("")}</div>
      <div class="h3" style="margin-top:16px">Appliquer ce réglage à</div>
      <div class="seg full" id="scope">${[["series", "Cette série"], folder ? ["path", `Dossier « ${esc((R0.scope === "path" && R0.prefix ? R0.prefix : folder).split("/").pop())} »`] : null, b.library_id ? ["library", `Bibliothèque${b.library_name ? ` « ${esc(b.library_name)} »` : ""}`] : null].filter(Boolean)
        .map(([k, l]) => `<button data-s="${k}" class="${scope === k ? "on" : ""}" style="font-size:12.5px;white-space:normal">${l}</button>`).join("")}</div>
      <p class="muted" style="font-size:12px;margin:8px 2px 0">Réglage actuel : ${esc(R0.scope_label || "automatique")}. Une série réglée à part garde son propre mode.</p>
      <p class="muted" style="font-size:12.5px;margin-top:14px">Le mode est enregistré sur le serveur (identique sur tous tes appareils). Touche les côtés ou glisse le doigt pour avancer, le centre pour les menus. Écarte deux doigts ou touche deux fois pour zoomer, dans tous les modes. Appui long : revoir la page entière.</p>`);
    if ($("#s-map", sh)) $("#s-map", sh).onclick = () => { closeSheet(); $("#r-map", R).click(); };
    $("#scope", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; scope = bt.dataset.s; $$("#scope button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persist(); toast("Réglage appliqué à " + bt.textContent); };
    $("#m-list", sh).onclick = (e) => { const li = e.target.closest(".mode-li"); if (!li) return; P.mode = li.dataset.m; if (P.mode === "webtoon" && P.panels) { P.panels = false; toast("Webtoon : défilement continu, sans découpage en cases"); } persist(); closeSheet(); render(); };
    $$(".switch-line", sh).forEach((l) => (l.onclick = () => { const k = l.dataset.o; P[k] = !P[k]; $(".switch", l).classList.toggle("on", P[k]); if (k === "overview") { all.default = { ...(all.default || {}), ovSet: true }; persistDevice(); } else if (k === "mini") persistDevice(); else persist(); render(); }));
    $("#pdir", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; P.pdir = bt.dataset.d; $$("#pdir button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persist(); render(); };
    $("#gd", sh).onclick = (e) => { const x = e.target.closest("button"); if (!x) return; closeSheet(); setGuide(x.dataset.g); };
    $("#pdim", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; P.dim = +bt.dataset.d; $$("#pdim button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persistDevice(); if (P.panels) scene.refresh(); };
    $("#tsz", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; $$("#tsz button", sh).forEach((x) => x.classList.toggle("on", x === bt)); setTs(+bt.dataset.t, true); };
    $("#pturn", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; P.turn = bt.dataset.v; $$("#pturn button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persistDevice(); };
    $("#fit", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; P.fit = bt.dataset.f; $$("#fit button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persistDevice(); render(); };
  };
  const onHide = () => { if (document.hidden) { flush(); flushLog(); } else beatT = performance.now(); };
  document.addEventListener("visibilitychange", onHide); addEventListener("pagehide", flushLog);
  layout(); setUi(true);
  render();
  try { if (!localStorage.getItem("cm.tip.panels") && P.mode !== "webtoon" && !P.panels) { localStorage.setItem("cm.tip.panels", "1"); setTimeout(() => toast("Bouton en haut à droite : page entière, équilibré ou case par case"), 900); } } catch (e) {}
  cleanup = () => {
    scene.stop(); clearTimeout(seenT); if (page && performance.now() - beatT > 1200) seen.add(page); flush(); flushLog(); $(".pop")?.remove(); $(".pe")?.remove();
    document.removeEventListener("visibilitychange", onHide); removeEventListener("pagehide", flushLog); if (fin) autoClean(bookId);
    removeEventListener("keydown", onKey); removeEventListener("resize", onResize); clearTimeout(uiT); document.body.classList.remove("reading");
    document.removeEventListener("fullscreenchange", onFs); document.removeEventListener("webkitfullscreenchange", onFs);
    try { if (isFs()) Promise.resolve((document.exitFullscreen || document.webkitExitFullscreen).call(document)).catch(() => {}); } catch (e) {}
  };
}
