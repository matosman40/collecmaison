// Recherche partout (Ctrl/⌘ K ou /) : collection, lectures Komga, vidéos, pages de l'appli
import { $, $$, api, esc, eur, ic, cat, coverSrc, debounce, imgOr } from "./core.js";

const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const PAGES = [["Accueil", "#/", "home"], ["Collection", "#/biblio", "library"], ["Lire", "#/lecture", "read"], ["Vidéos", "#/video", "film"], ["Scanner", "#/scan", "scan"], ["Envies", "#/envies", "star"], ["Valeur de la collection", "#/stats", "euro"], ["Mes lectures", "#/bilan", "chart"], ["Sur cet appareil", "#/telecharges", "download"], ["Historique des scans", "#/historique", "clock"], ["Contrôle des fiches", "#/qualite", "check"], ["Réglages", "#/reglages", "gear"]];
let vids = null, openEl = null;

export const paletteOpen = () => !!openEl;
export function closePalette() { if (!openEl) return; const el = openEl; openEl = null; el.classList.remove("show"); setTimeout(() => el.remove(), 180); document.body.style.overflow = ""; }
export function openPalette() {
  if (openEl) return;
  const el = openEl = Object.assign(document.createElement("div"), { className: "pal" });
  el.innerHTML = `<div class="pal-box" role="dialog" aria-label="Rechercher"><div class="pal-in">${ic("search")}<input type="search" placeholder="Un titre, un auteur, un code-barres…" autocomplete="off" spellcheck="false" aria-label="Rechercher partout"><button class="pal-x" aria-label="Fermer">${ic("close")}</button></div><div class="pal-res"></div></div>`;
  document.body.append(el); document.body.style.overflow = "hidden";
  requestAnimationFrame(() => el.classList.add("show"));
  const inp = $("input", el), res = $(".pal-res", el); let sel = 0, tok = 0;
  const row = (href, img, t, s, r = "") => `<a href="${esc(href)}"><span class="cv">${img}</span><span class="tx"><b>${esc(t)}</b><small>${esc(s)}</small></span>${r}</a>`;
  const mark = () => { const L = $$("a", res); sel = Math.max(0, Math.min(sel, L.length - 1)); L.forEach((a, i) => a.classList.toggle("on", i === sel)); L[sel]?.scrollIntoView({ block: "nearest" }); };
  const sec = (t, h) => (h ? `<h3>${t}</h3>${h}` : "");
  const pages = (q) => PAGES.filter(([l]) => !q || norm(l).includes(norm(q))).map(([l, h, i]) => row(h, ic(i), l, "")).join("");
  const run = async () => {
    const q = inp.value.trim(), t = ++tok; sel = 0;
    if (q.length < 2) { res.innerHTML = sec("Aller à", pages(q)); return mark(); }
    const [a, k, v] = await Promise.all([api(`/api/items?${new URLSearchParams({ q, limit: 40, sort: "title" })}`).catch(() => null), api(`/api/komga/series?${new URLSearchParams({ search: q, size: 6 })}`).catch(() => null), vids || api("/api/videotheque?source=mix").then((d) => (vids = d.items)).catch(() => [])]);
    if (t !== tok) return;
    // les tomes d'une même série ne remplissent pas toute la liste
    const seen = new Map(), its = [];
    for (const i of a?.items || []) { if (i.category === "film") continue; const s = (i.extra || {}).series || i.title, key = `${i.category}|${s}`; if (i.volume && seen.has(key)) { seen.get(key).n++; continue; } const o = { i, n: 1 }; if (i.volume) seen.set(key, o); its.push(o); }
    const mine = its.slice(0, 8).map(({ i, n }) => row(`#/item/${i.id}`, imgOr(coverSrc(i), i.title), i.title + (n === 1 && i.volume ? `, tome ${i.volume}` : ""), [cat(i.category).label, i.subtitle, n > 1 ? `${n} tomes` : ""].filter(Boolean).join(", "), i.estimated_value && n === 1 ? `<span class="val">${eur(i.estimated_value)}</span>` : "")).join("");
    const kom = (k?.items || []).slice(0, 5).map((s) => row(`#/kserie/${s.id}`, imgOr(s.thumb, s.title), s.title, `${s.books} tome${s.books > 1 ? "s" : ""} à lire sur Komga`)).join("");
    const vv = (v || []).filter((g) => norm(g.title).includes(norm(q))).slice(0, 5).map((g) => row(`#/video/${encodeURIComponent(g.title)}`, imgOr(g.poster, g.title), g.title, [g.kind === "serie" ? "Série" : "Film", g.year].filter(Boolean).join(", "))).join("");
    const pg = pages(q), html = sec("Ma collection", mine) + sec("À lire", kom) + sec("Vidéos", vv) + sec("Aller à", pg);
    res.innerHTML = html || `<div class="pal-none">Rien pour « ${esc(q)} ».<br><a class="btn sm" href="#/scan">Le chercher sur internet</a></div>`; mark();
  };
  inp.oninput = debounce(run, 140);
  inp.onkeydown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); sel++; mark(); } if (e.key === "ArrowUp") { e.preventDefault(); sel--; mark(); }
    if (e.key === "Enter") { e.preventDefault(); const a = $$("a", res)[sel]; if (a) { location.hash = a.getAttribute("href"); closePalette(); } } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePalette(); }
  };
  el.onclick = (e) => { if (e.target === el || e.target.closest(".pal-x") || e.target.closest("a")) closePalette(); };
  run(); inp.focus();
}
