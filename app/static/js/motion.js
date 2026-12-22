// Animations du site, toutes liées au livre : la couverture passe de l'étagère à la fiche, le tome s'ouvre, les pages se tournent.
// Trois niveaux (Réglages → Apparence) : full, soft (simples fondus), off. Sans choix, on suit le réglage de l'appareil.
import { $, $$ } from "./core.js";

const EASE = "cubic-bezier(.2,.8,.2,1)", calm = matchMedia("(prefers-reduced-motion: reduce)");
export const level = () => document.documentElement.dataset.motion || "full";
export function setLevel(v) { if (v) { try { localStorage.setItem("cm.motion", v); } catch (e) {} } let s = v; if (!s) { try { s = localStorage.getItem("cm.motion"); } catch (e) {} } document.documentElement.dataset.motion = s || (calm.matches ? "off" : "full"); }
setLevel(); calm.addEventListener?.("change", () => setLevel());
const full = () => level() === "full";
const seen = (r) => r.width > 20 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ une couverture qui vole d'un endroit à l'autre
function ghost(src, r, cls = "") {
  const g = Object.assign(document.createElement("div"), { className: `mv ${cls}` }), im = new Image(); im.src = src; im.alt = ""; g.append(im);
  Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }); g._r = r; document.body.append(g);
  setTimeout(() => g.remove(), 6000); return g;
}
function flyTo(g, r, ms = 460) {
  const a = g.getBoundingClientRect(); g.getAnimations().forEach((x) => x.cancel());
  Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }); g._r = r;
  const dx = a.left - r.left, dy = a.top - r.top;
  return g.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${a.width / r.width}, ${a.height / r.height})` }, { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - Math.min(26, Math.hypot(dx, dy) * 0.08)}px) scale(${1 + (a.width / r.width - 1) * 0.36}) rotate(${dx > 0 ? 1.6 : -1.6}deg)`, offset: 0.45 }, { transform: "none" }], { duration: ms, easing: EASE }).finished.catch(() => {});
}
const drop = (g, ms = 150) => g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: "forwards" }).finished.catch(() => {}).then(() => g.remove());

// on retient la couverture touchée : si la page change juste après, c'est elle qui voyage
let last = null;
export const from = (src, r) => { last = { src, r, t: performance.now() }; };
const HEROES = ".h-hero, .hero, .sx-hero, .sv, .pick-panel";
addEventListener("click", (e) => {
  const h = e.target.closest?.("a, button, [role=button]"); if (!h || !full()) return;
  const im = [h.querySelector("img"), h.closest(HEROES)?.querySelector(".hh-cv img, #cv img, .sx-cover img, .sv-cv img, .slot img")].find((x) => x && x.naturalWidth && seen(x.getBoundingClientRect())); if (!im) return;
  const r = im.getBoundingClientRect(), k = r.width / r.height; if (k > 0.45 && k < 1.5) from(im.currentSrc || im.src, r);
}, true);

let flight = null;
// avant de changer de page
export function leave(v, back) {
  flight?.g?.remove(); flight?.bg?.remove(); flight = null; if (!full()) return;
  if (back) { const im = $("#cv img, .sx-cover img", $("#view")); if (im && seen(im.getBoundingClientRect())) flight = { back: true, src: im.currentSrc, g: ghost(im.currentSrc, im.getBoundingClientRect()) }; return; }
  if (!last || performance.now() - last.t > 900 || !["item", "serie", "kserie", "lire"].includes(v)) return;
  flight = { v, src: last.src, g: ghost(last.src, last.r, v === "lire" ? "bk" : "") }; last = null;
  if (v === "lire") {
    const h = Math.min(innerHeight * 0.62, innerWidth * 0.62 * 1.5), w = Math.min(h * (flight.g._r.width / flight.g._r.height), innerWidth * 0.8);
    flight.bg = Object.assign(document.createElement("div"), { className: "mv-bg" }); flight.g.before(flight.bg); flight.bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
    flight.up = flyTo(flight.g, { left: (innerWidth - w) / 2, top: (innerHeight - h) / 2, width: w, height: h }, 340);
  }
}
// la nouvelle page est affichée
export async function arrive() {
  const f = flight; if (!f) return; flight = null; const { g } = f;
  if (f.v === "lire") {
    await f.up; const R = $(".reader"); if (!R || $(".endcard", R)) { f.bg.remove(); return drop(g); }
    // le livre s'ouvre du côté de sa reliure, puis on entre dans la page
    const rtl = R.dataset.mode === "rtl", im = $("img", g); im.style.transformOrigin = rtl ? "100% 50%" : "0 50%";
    im.animate([{ transform: "perspective(1400px) rotateY(0)" }, { transform: `perspective(1400px) rotateY(${rtl ? 125 : -125}deg)` }], { duration: 430, easing: "cubic-bezier(.5,.05,.3,1)", fill: "forwards" });
    await wait(180); f.bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 280, fill: "forwards" });
    await g.animate([{ transform: "none", opacity: 1 }, { transform: "scale(1.18)", opacity: 1, offset: 0.4 }, { transform: "scale(1.5)", opacity: 0 }], { duration: 330, easing: "ease-in", fill: "forwards" }).finished.catch(() => {});
    g.remove(); f.bg.remove(); return;
  }
  let t = null;
  if (f.back) for (let k = 0; k < 14 && !t; k++) { t = $$("img", $("#view")).find((x) => x.currentSrc === f.src && seen(x.getBoundingClientRect())); if (!t) await wait(60); }
  else t = $("#cv img, .sx-cover img", $("#view"));
  if (!t || !seen(t.getBoundingClientRect())) return drop(g, 220);
  const box = t.closest(".cv, .sx-cover") || t; box.style.visibility = "hidden";
  await flyTo(g, t.getBoundingClientRect(), f.back ? 380 : 480); box.style.visibility = ""; drop(g);
}

// ------------------------------------------------------------ changement de page : le contenu vient du côté où l'on va
export function enter(dir) {
  const v = $("#view"); if (!v || level() === "off") return;
  v.animate([{ opacity: 0, transform: full() && dir && !flight ? `translateX(${dir * 22}px)` : "none" }, { opacity: 1, transform: "none" }], { duration: 260, easing: EASE });
}
// repère de navigation qui glisse d'un onglet à l'autre
export function navMark() {
  for (const n of ["#side nav", "#tabs-bar"]) {
    const el = $(n); if (!el) continue; let m = $(".nav-mark", el); if (!m) { m = Object.assign(document.createElement("i"), { className: "nav-mark off" }); el.prepend(m); }
    const a = $("a.active:not(.scan)", el); if (!a || !a.offsetParent) { m.classList.add("off"); continue; }
    const first = m.classList.contains("off"); if (first) m.style.transition = "none";
    Object.assign(m.style, { transform: `translate(${a.offsetLeft}px, ${a.offsetTop}px)`, width: `${a.offsetWidth}px`, height: `${a.offsetHeight}px` }); if (first) { m.offsetWidth; m.style.transition = ""; } m.classList.remove("off");
  }
}
addEventListener("resize", navMark);

// ------------------------------------------------------------ les livres se calent sur l'étagère, à la première visite seulement
const done = new Set(); let since = 0;
export const visit = (back) => { since = back ? 0 : performance.now(); };
new MutationObserver((ms) => {
  if (!full() || performance.now() - since > 5000) return;
  for (const m of ms) for (const n of m.addedNodes) if (n.querySelectorAll) (n.matches(".shelf") ? [n] : $$(".shelf", n)).forEach((s) => {
    const row = $(".shelf-row", s); if (!row) return; const key = `${location.hash}|${row.textContent.slice(0, 80)}`; if (done.has(key) || s.getBoundingClientRect().top > innerHeight) return; done.add(key);
    $$(".book", row).slice(0, 10).forEach((b, i) => { const r = b.getBoundingClientRect(); if (r.left > innerWidth || r.top > innerHeight) return; b.animate([{ opacity: 0, transform: "translateX(54px) rotate(7deg)" }, { opacity: 1, transform: "translateX(-3px) rotate(-1.6deg)", offset: 0.72 }, { transform: "none" }], { duration: 480, delay: i * 42, easing: "cubic-bezier(.25,.7,.3,1)", fill: "backwards" }); });
  });
}).observe(document.getElementById("view") || document.body, { childList: true, subtree: true });

// ------------------------------------------------------------ liseuse : tourner la page. next() affiche la nouvelle page dans stage
export function turnPage(stage, R, dir, rtl, next) {
  $$(".pt", R).forEach((x) => x.remove()); $$("img", stage).forEach((x) => x.getAnimations().forEach((a) => a.cancel()));
  const old = $$("img", stage).filter((x) => x.complete && x.naturalWidth), R0 = R.getBoundingClientRect(), ms = 440;
  const shot = (im) => { const r = shown(im), c = Object.assign(new Image(), { src: im.currentSrc, className: "pt", alt: "" }); Object.assign(c.style, { left: `${r.x - R0.left}px`, top: `${r.y - R0.top}px`, width: `${r.w}px`, height: `${r.h}px` }); return c; };
  if (!old.length) return next();
  const copies = old.map(shot); next(); const now = $$("img", stage); now.forEach((x) => (x.className = ""));
  const right = (dir > 0) !== rtl, P = "perspective(2400px)", off = (x) => x.remove();
  const go = (el, a, b, d, delay = 0, ease = "ease-in-out") => el.animate([{ transform: `${P} rotateY(${a}deg)`, filter: `brightness(${a ? 0.5 : 1})` }, { transform: `${P} rotateY(${b}deg)`, filter: `brightness(${b ? 0.5 : 1})` }], { duration: d, delay, easing: ease, fill: "both" });
  if (copies.length === 2 && now.length === 2) {
    // livre ouvert : la page tourne autour du pli central
    const [l, r] = copies, turn = right ? r : l, rest = right ? l : r, land = right ? now[0] : now[1], s = right ? -1 : 1;
    stage.after(rest, turn); turn.style.transformOrigin = right ? "0 50%" : "100% 50%"; land.style.transformOrigin = right ? "100% 50%" : "0 50%";
    go(turn, 0, 90 * s, ms / 2, 0, "ease-in").finished.then(() => { off(turn); off(rest); const a = go(land, -90 * s, 0, ms / 2, 0, "ease-out"); a.finished.then(() => a.cancel()).catch(() => {}); }).catch(() => {}); return;
  }
  // page seule : elle pivote autour de la reliure (à gauche, ou à droite pour un manga)
  const org = rtl ? "100% 50%" : "0 50%", s = rtl ? 1 : -1;
  if (dir > 0) { stage.after(...copies); copies.forEach((c) => { c.style.transformOrigin = org; go(c, 0, 104 * s, ms, 0, "cubic-bezier(.45,.05,.55,.95)").finished.then(() => off(c)).catch(() => {}); }); }
  else { stage.before(...copies); now.forEach((im) => { im.style.transformOrigin = org; const a = go(im, 104 * s, 0, ms, 0, "cubic-bezier(.3,.3,.3,1)"); a.finished.then(() => { a.cancel(); copies.forEach(off); }).catch(() => copies.forEach(off)); }); }
}
// rectangle réellement occupé par l'image (elle peut être ajustée dans une boîte plus grande)
function shown(im) { const r = im.getBoundingClientRect(), k = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k; return getComputedStyle(im).objectFit === "contain" ? { x: r.x + (r.width - w) / 2, y: r.y + (r.height - h) / 2, w, h } : { x: r.x, y: r.y, w: r.width, h: r.height }; }

// ------------------------------------------------------------ petits retours
// objet rangé : sa couverture file vers l'onglet Collection
export function shelve(src, key = "biblio") {
  const a = $$(`[data-v="${key}"]`).find((x) => x.offsetParent && seen(x.getBoundingClientRect())); if (!a) return;
  const ic = $("svg", a), bump = () => ic?.animate([{ transform: "none" }, { transform: "translateY(-5px) scale(1.25)" }, { transform: "none" }], { duration: 380, easing: EASE });
  if (!full() || !src) return level() !== "off" && bump();
  const w = 104, g = ghost(src, { left: innerWidth / 2 - w / 2, top: innerHeight / 2 - w * 0.75, width: w, height: w * 1.5 }), t = (ic || a).getBoundingClientRect(), dx = t.left + t.width / 2 - innerWidth / 2, dy = t.top + t.height / 2 - innerHeight / 2;
  g.animate([{ transform: "scale(.7)", opacity: 0 }, { transform: "scale(1.06)", opacity: 1, offset: 0.25 }, { transform: "none", opacity: 1, offset: 0.42 }, { transform: `translate(${dx}px, ${dy}px) scale(.14)`, opacity: 0.7 }], { duration: 820, easing: "ease-in-out" }).finished.then(() => { g.remove(); bump(); }).catch(() => {});
}
// ligne supprimée : elle se replie
export async function collapse(el) {
  if (!el || level() === "off") return; el.style.overflow = "hidden"; const s = getComputedStyle(el);
  await el.animate([{ height: `${el.offsetHeight}px`, opacity: 1, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom }, { height: "0px", opacity: 0, paddingTop: 0, paddingBottom: 0, marginBottom: 0 }], { duration: 230, easing: EASE, fill: "forwards" }).finished.catch(() => {});
}
// nouvelle couleur de mur : elle s'étend depuis l'endroit touché
export function spread(e, apply) {
  if (!full() || !document.startViewTransition) return apply();
  const x = e.clientX || innerWidth / 2, y = e.clientY || innerHeight / 2, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.documentElement.classList.add("vt-wall"); const t = document.startViewTransition(apply);
  t.ready.then(() => document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] }, { duration: 620, easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
  t.finished.finally(() => document.documentElement.classList.remove("vt-wall"));
}
