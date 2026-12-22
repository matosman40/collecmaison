// CollecMaison — outils communs
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const view = () => document.getElementById("view");
export const S = { meta: null };

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fE = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const fE0 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
export const eur = (v, round) => (v === null || v === undefined || v === "" || isNaN(v)) ? "—" : (round && Math.abs(v) >= 100 ? fE0 : fE).format(+v);
export const nowStamp = () => new Date().toISOString().slice(0, 16).replace("T", " ");
export const round2 = (v) => Math.round(v * 100) / 100;

export async function api(path, opts = {}) {
  const o = { ...opts, headers: { ...(opts.headers || {}) } };
  if (o.body && !(o.body instanceof FormData) && typeof o.body !== "string") { o.body = JSON.stringify(o.body); o.headers["Content-Type"] = "application/json"; }
  const r = await fetch(path, o);
  if (r.status === 401) { location.href = "/login"; throw new Error("auth"); }
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).detail || m; } catch (e) {} throw new Error(m); }
  return r.json();
}

let tt;
// act = { label, on } : petit bouton dans le message (« Annuler »)
export function toast(msg, act) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.toggle("act", !!act);
  if (act) { const b = document.createElement("button"); b.textContent = act.label; b.onclick = (e) => { e.stopPropagation(); t.classList.remove("show"); act.on(); }; t.append(b); }
  t.classList.add("show");
  clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), act ? 6000 : 2700);
}

export function sheet(html, onMount) {
  closeSheet(true);
  const bg = Object.assign(document.createElement("div"), { className: "sheet-bg" });
  const sh = Object.assign(document.createElement("div"), { className: "sheet" });
  sh.innerHTML = `<div class="grip"></div>${html}`;
  document.body.append(bg, sh);
  requestAnimationFrame(() => { bg.classList.add("show"); sh.classList.add("show"); });
  bg.onclick = () => closeSheet();
  // sur téléphone, on la referme en la tirant vers le bas
  let y0 = null, x0 = 0, dy = 0, t0 = 0;
  sh.addEventListener("touchstart", (e) => { y0 = e.touches.length === 1 && innerWidth < 760 && sh.scrollTop <= 0 && !e.target.closest("input, textarea, select, canvas") ? e.touches[0].clientY : null; x0 = e.touches[0].clientX; dy = 0; t0 = performance.now(); }, { passive: true });
  sh.addEventListener("touchmove", (e) => { if (y0 === null) return; const d = e.touches[0].clientY - y0; if (!dy && (d < 6 || Math.abs(e.touches[0].clientX - x0) > d)) { if (Math.abs(d) > 6 || Math.abs(e.touches[0].clientX - x0) > 6) y0 = null; return; } dy = Math.max(0, d); e.preventDefault(); sh.style.transition = "none"; sh.style.transform = `translateY(${dy}px)`; bg.style.opacity = Math.max(0.2, 1 - dy / 500); }, { passive: false });
  const letGo = () => { if (y0 === null) return; const v = dy / (performance.now() - t0); y0 = null; if (!dy) return; sh.style.transition = ""; bg.style.opacity = ""; if (dy > 120 || (dy > 30 && v > 0.6)) { sh.style.transform = "translateY(105%)"; closeSheet(); } else sh.style.transform = ""; dy = 0; };
  sh.addEventListener("touchend", letGo); sh.addEventListener("touchcancel", letGo);
  onMount && onMount(sh);
  return sh;
}
export function closeSheet(now) {
  $$(".sheet, .sheet-bg").forEach((el) => { el.classList.remove("show"); now ? el.remove() : setTimeout(() => el.remove(), 320); });
}
window.closeSheet = closeSheet;

export function lightbox(src) {
  const lb = Object.assign(document.createElement("div"), { className: "lightbox" });
  lb.innerHTML = `<img src="${esc(src)}">`;
  lb.onclick = () => lb.remove();
  document.body.append(lb);
}

// ------------------------------------------------------------ icônes (traits)
const P = {
  library: '<path d="M4 4v16M8 4v16M12 6l4 14M17 5l3 15"/><path d="M3 20h18"/>',
  read: '<path d="M2 5c3-1 6-1 10 1 4-2 7-2 10-1v14c-3-1-6-1-10 1-4-2-7-2-10-1z"/><path d="M12 6v14"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M7 9v6M10 9v6M13 9v6M16 9v6"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  shelves: '<path d="M3 4h18M3 12h18M3 20h18"/><path d="M6 4v8M9 6v6M14 4v8M18 7v5M6 12v8M11 14v6M16 12v8"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="9" rx="1.5"/><rect x="3" y="15" width="7" height="6" rx="1.5"/><rect x="14" y="15" width="7" height="6" rx="1.5"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  cards: '<rect x="3" y="5" width="11" height="15" rx="2"/><path d="M17 4l3.6 1.2a1 1 0 0 1 .6 1.3L17 19"/>',
  type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
  spines: '<rect x="3" y="4" width="4" height="16" rx="1"/><rect x="8.5" y="6" width="3.5" height="14" rx="1"/><rect x="13.5" y="3" width="3" height="17" rx="1"/><path d="M18 6.5l2.8-.8 2 14-2.8.8z"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M3 15h18M7 5v4M12 5v4M17 5v4M7 15v4M12 15v4M17 15v4"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  panels: '<rect x="3" y="3" width="11" height="8" rx="1"/><rect x="16.5" y="3" width="4.5" height="8" rx="1"/><rect x="3" y="13.5" width="5" height="7.5" rx="1"/><rect x="10.5" y="13.5" width="10.5" height="7.5" rx="1"/>',
  page: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M5 10h14M12 10v11"/>',
  tune: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  left: '<path d="M15 5l-7 7 7 7"/>', right: '<path d="M9 5l7 7-7 7"/>', up: '<path d="M5 15l7-7 7 7"/>', down: '<path d="M5 9l7 7 7-7"/>', scroll: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 7v10M9 14l3 3 3-3"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-6h4v6"/>',
  prevt: '<path d="M18 5l-9 7 9 7z"/><path d="M6 5v14"/>', nextt: '<path d="M6 5l9 7-9 7z"/><path d="M18 5v14"/>',
  hand: '<path d="M8 13V5.500a1.500 1.500 0 0 1 3 0V11m0-1V4a1.500 1.500 0 0 1 3 0v7m0-5a1.500 1.500 0 0 1 3 0v8c0 4-2 7-6 7-3 0-4.500-1.500-6-4l-2-3.500a1.500 1.500 0 0 1 2.500-1.500L8 14"/>', drawbox: '<path d="M4 8V5a1 1 0 0 1 1-1h3M12 4h3M19 4h1v4M20 12v3M4 12v3M4 19v1h4M12 20h2"/><path d="M19 15v7M15.500 18.500h7"/>',
  cut: '<circle cx="6" cy="6" r="2.800"/><circle cx="6" cy="18" r="2.800"/><path d="M8.300 7.600L20 17M8.300 16.400L20 7"/>', merge: '<path d="M4 5h16v14H4z"/><path d="M8 12h2.500M16 12h-2.500M9 9.500L11.500 12 9 14.500M15 9.500L12.500 12l2.500 2.500"/>', order: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 4.500L5.500 4v4.500M4 11h2.500L4 14h2.500M4 16.500h2.500L5.200 18l1.300 1.500H4"/>',
  undo: '<path d="M8 5L4 9l4 4"/><path d="M4 9h10a5.500 5.500 0 0 1 0 11h-3"/>', mark: '<path d="M7 4h10v16l-5-4-5 4z"/>', keys: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.1M11 10h.1M15 10h.1M8 14h8"/>', start: '<path d="M4 5v5h5"/><path d="M4.600 10a8 8 0 1 1-.6 4"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  series: '<rect x="8" y="4" width="12" height="16" rx="1.5"/><path d="M5 6v13M2.5 8v9"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.3-4L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14.3 4l1.7-2"/><path d="M20 20v-5h-5"/>',
  fix: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.8-4.8"/><path d="M8 10.7l1.8 1.8 3.4-3.6"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.3v.2"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="1.8"/><rect x="3" y="13" width="18" height="7" rx="1.8"/><path d="M7 7.5h.1M7 16.5h.1"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 10.2 4 4 0 0 1 17.5 18z"/>',
  pin: '<path d="M12 21s7-6 7-11.5A7 7 0 0 0 5 9.500C5 15 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.300"/>',
  euro: '<path d="M18 6.500A7 7 0 1 0 18 17.500"/><path d="M4 10.500h9M4 13.500h8"/>',
  tag: '<path d="M4 4h8l8 8-8 8-8-8z"/><circle cx="8.500" cy="8.500" r="1.200"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.500" cy="9.500" r="1.700"/><path d="M4 18l5.500-5.500L13 16l3-3 4.500 4.500"/>',
  spark: '<path d="M12 3l1.900 5.600L19.500 10.500l-5.600 1.900L12 18l-1.900-5.600L4.500 10.500l5.600-1.900z"/><path d="M19 16v4M17 18h4"/>',
  download: '<path d="M12 4v11M7.500 11L12 15.500 16.500 11"/><path d="M4 20h16"/>',
  upload: '<path d="M12 16V5M7.500 9L12 4.500 16.500 9"/><path d="M4 20h16"/>',
  ext: '<path d="M8 16L17 7M9.500 7H17v7.500"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13"/>',
  edit: '<path d="M4 20l1-4.500L16 4.500 19.500 8 8.500 19z"/><path d="M14 6.500L17.500 10"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5.300l3.500 2"/>',
  disc: '<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="2.500"/><path d="M12 6.500a5.500 5.500 0 0 1 5.500 5.500"/>',
  tv: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8M9 2.500L12 6l3-3.500"/>',
  play: '<path d="M8 5l11 7-11 7z"/>', check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.500 6h.1M4.500 12h.1M4.500 18h.1"/>', torch: '<path d="M8 3h8l-1.500 6v11h-5V9z"/><path d="M12 12v2.500"/>',
  pulse: '<path d="M3 12h4l2.500-6 4 12 2.500-6h5"/>', dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.500 8.500h.1M15.500 8.500h.1M12 12h.1M8.500 15.500h.1M15.500 15.500h.1"/>',
  shuffle: '<path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4"/><path d="M18.500 4.500L21 7l-2.500 2.500M18.500 14.500L21 17l-2.500 2.500"/>',
  c_livre: '<path d="M5 4.500A1.500 1.500 0 0 1 6.500 3H19v15H6.500A1.500 1.500 0 0 0 5 19.500z"/><path d="M5 19.500A1.500 1.500 0 0 0 6.500 21H19v-3"/>',
  c_manga: '<rect x="4" y="3" width="16" height="18" rx="1.500"/><path d="M4 10h16M13 3v7M10 10v11"/>',
  c_bd: '<path d="M4 5h16v11h-8l-4 4v-4H4z"/><path d="M8 9h8M8 12h5"/>',
  c_livre_enfant: '<path d="M12 7c-2.500-2-5.500-2.500-9-2v13c3.500-.5 6.500 0 9 2 2.500-2 5.500-2.500 9-2V5c-3.500-.5-6.500 0-9 2z"/><path d="M16.500 9.500l.7 1.500 1.600.2-1.200 1.100.3 1.600-1.400-.8-1.400.8.3-1.600-1.200-1.100 1.600-.2z"/>',
  c_livre_bebe: '<rect x="5" y="5" width="14" height="14" rx="3.500"/><circle cx="12" cy="12" r="3"/>',
  c_magazine: '<path d="M5 3h11v18H5z"/><path d="M16 7h3v12a2 2 0 0 1-2 2"/><path d="M8 7h5M8 11h5M8 15h3"/>',
  c_cd: '<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="2.500"/>',
  c_vinyle: '<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="5.500"/><circle cx="12" cy="12" r="1.200"/>',
  c_film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.500 5v14M16.500 5v14M3 9.700h4.500M3 14.300h4.500M16.500 9.700H21M16.500 14.300H21"/>',
  c_jeu_video: '<path d="M7 8h10a4.500 4.500 0 0 1 4.300 5.600l-.7 2.700a2.300 2.300 0 0 1-4 .8L15 15H9l-1.600 2.100a2.300 2.300 0 0 1-4-.8l-.7-2.700A4.500 4.500 0 0 1 7 8z"/><path d="M8 10.500v2.500M6.700 11.700h2.500M15.500 11.700h.1M17.500 11.700h.1"/>',
  c_console: '<circle cx="12" cy="6" r="2.500"/><path d="M12 8.500V14"/><rect x="4" y="14" width="16" height="6" rx="2"/><path d="M16.500 17h.1"/>',
  c_jouet: '<circle cx="7" cy="6.500" r="2.300"/><circle cx="17" cy="6.500" r="2.300"/><circle cx="12" cy="10" r="5"/><path d="M7.500 14.500C6 16 5.500 18 6 20.500h12c.5-2.500 0-4.500-1.500-6"/><path d="M10.300 9.500h.1M13.700 9.500h.1M11.300 11.800h1.400"/>',
  c_lego: '<rect x="3" y="9" width="18" height="10" rx="1.200"/><path d="M6 9V6h4v3M14 9V6h4v3"/>',
  c_jeu_societe: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.500 8.500h.1M15.500 8.500h.1M12 12h.1M8.500 15.500h.1M15.500 15.500h.1"/>',
  c_carte: '<rect x="3.500" y="5" width="11" height="15" rx="1.800"/><path d="M17 4.500l3 .8a1 1 0 0 1 .7 1.200L17.500 18"/><path d="M9 10l1.800 2.500L9 15l-1.800-2.500z"/>',
  c_maison: '<path d="M9 3h6l3 8H6z"/><path d="M12 11v8M8 20h8"/>',
  c_autre: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
};
export const ic = (name, extra = "") => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" ${extra}>${P[name] || ""}</svg>`;
// les catégories arrivent du serveur avec un pictogramme texte (utile dans les menus déroulants) : l'interface utilise les icônes au trait
export const dressMeta = (m) => { m.categories.forEach((c) => { c.emoji = c.icon; c.icon = ic(P["c_" + c.id] ? "c_" + c.id : "c_autre"); }); return m; };

// ------------------------------------------------------------ catalogue
export const cat = (id) => (S.meta?.categories || []).find((c) => c.id === id) || { id, label: id, icon: ic("c_autre"), emoji: "" };
export const allConds = () => [...(S.meta?.conditions || []), ...(S.meta?.conditions_cards || [])];
export const condInfo = (id) => allConds().find((c) => c.id === id);
export const condLabel = (id) => condInfo(id)?.label || "";
const SHORT = { neuf_scelle: "Scellé", neuf: "Neuf", comme_neuf: "Comme neuf", tres_bon: "Très bon", bon: "Bon", correct: "Correct", abime: "Abîmé", hs: "HS" };
export const condShort = (id) => SHORT[id] || id || "";
export const condsFor = (c) => (c === "carte" ? S.meta.conditions_cards : S.meta.conditions);
export function condClass(id) {
  if (["neuf_scelle", "neuf", "comme_neuf", "tres_bon", "MT", "NM", "EX"].includes(id)) return "good";
  if (["bon", "correct", "GD", "LP"].includes(id)) return "mid";
  if (["abime", "hs", "PL", "PO"].includes(id)) return "bad";
  return "";
}
export function coefFor(category, condition, completeness) {
  let c = condInfo(condition)?.coef ?? 1;
  if (category !== "carte" && ["jeu_video", "console", "jouet", "lego", "jeu_societe"].includes(category)) c *= (S.meta.completeness.find((x) => x.id === completeness)?.coef ?? 1);
  return c;
}
export const complLabel = (id) => S.meta.completeness.find((x) => x.id === id)?.label || id || "";
export const statusLabel = (s) => (S.meta?.statuses || []).find((x) => x.id === s)?.label || s;
export const shapeFor = (c) => (["cd", "vinyle", "livre_bebe"].includes(c) ? "square" : c === "carte" ? "card" : ["jouet", "lego", "jeu_societe", "console", "maison", "autre"].includes(c) ? "box" : c === "film" || c === "jeu_video" ? "dvd" : "");

export function coverSrc(it) {
  if (it.cover_local) return `/media/covers/${encodeURIComponent(it.cover_local)}`;
  if (it.photo) return `/media/photos/${encodeURIComponent(it.photo)}`;
  if (it.photos?.length) return `/media/photos/${encodeURIComponent(it.photos[0].filename)}`;
  return it.cover_url || it.cover || "";
}
export function subtitleFor(it) {
  if (it.category === "carte") return [it.set_name, it.number && `n° ${it.number}`].filter(Boolean).join(" · ");
  return [it.subtitle, it.volume && volLabel(it.title, it.volume).trim(), it.platform, it.year].filter(Boolean).join(" · ");
}
export function searchQueryFor(it) {
  if (it.category === "carte") return `${it.title || ""} ${String(it.number || "").split("/")[0]}`.trim();
  if (["cd", "vinyle"].includes(it.category) && it.subtitle) return `${it.subtitle} ${it.title}`;
  if (it.category === "magazine") return `${(it.extra || {}).collection || it.title} ${it.volume ? `n°${it.volume}` : ""}`.trim();
  if (["manga", "bd", "livre_enfant"].includes(it.category) && it.volume && !String(it.title).includes(it.volume)) return `${it.title} tome ${it.volume}`;
  if (it.category === "jeu_video" && it.platform) return `${it.title} ${it.platform}`;
  if (it.category === "lego" && it.number) return `lego ${it.number}`;
  return it.title || it.barcode || "";
}
export function quickLinks(query, category = "", game = "") {
  const q = encodeURIComponent(String(query || "").trim());
  const L = [
    { label: "eBay — vendus", color: "#e53238", url: `https://www.ebay.fr/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13` },
    { label: "Leboncoin", color: "#ff6e14", url: `https://www.leboncoin.fr/recherche?text=${q}` },
    { label: "Vinted", color: "#09b1ba", url: `https://www.vinted.fr/catalog?search_text=${q}` },
  ];
  if (category === "carte") L.unshift({ label: "Cardmarket", color: "#1d6fd9", url: `https://www.cardmarket.com/fr/${{ pokemon: "Pokemon", magic: "Magic", yugioh: "YuGiOh" }[game] || "Pokemon"}/Products/Search?searchString=${q}` });
  if (["cd", "vinyle"].includes(category)) L.push({ label: "Discogs", color: "#eee", url: `https://www.discogs.com/fr/search/?q=${q}&type=all` });
  if (category === "lego") L.push({ label: "BrickLink", color: "#3a7bd5", url: `https://www.bricklink.com/v2/search.page?q=${q}` });
  if (category === "jeu_societe") L.push({ label: "Philibert", color: "#7a3", url: `https://www.philibertnet.com/fr/recherche?search_query=${q}` });
  if (["livre", "manga", "bd", "livre_enfant", "livre_bebe", "film", "jeu_video", "cd"].includes(category) && /^\d{10,13}$/.test(String(query).trim())) L.push({ label: "Momox (rachat)", color: "#3fbf6b", url: `https://www.momox.fr/offer/${q}` });
  L.push({ label: "Rakuten", color: "#bf0000", url: `https://fr.shopping.rakuten.com/search/${q}` });
  return L;
}
export const linksHTML = (links) => `<div class="links">${links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener"><i style="background:${l.color}"></i>${esc(l.label)}</a>`).join("")}</div>`;

// ------------------------------------------------------------ revente
export function resale(value) {
  const fees = (S.meta?.resale_fees ?? 12) / 100, margin = (S.meta?.target_margin ?? 50) / 100;
  if (!value) return { net: null, maxBuy: null, fees, margin };
  const net = value * (1 - fees);
  return { net, maxBuy: net / (1 + margin), fees, margin };
}
export function verdictHTML(value, asked) {
  if (!value || !asked) return "";
  const { net, fees } = resale(value);
  const profit = net - asked;
  let cls = "v-bad", txt = "À éviter";
  if (profit >= Math.max(5, asked * 0.5)) { cls = "v-great"; txt = "Très bonne affaire"; }
  else if (profit >= 2) { cls = "v-good"; txt = "Bonne affaire"; }
  else if (profit > -1) { cls = "v-meh"; txt = "Marge faible"; }
  return `<div class="verdict ${cls}"><div>${txt}<small>Revente ≈ ${eur(value)} − ${Math.round(fees * 100)} % de frais = ${eur(net)} net</small></div><div class="m">${profit >= 0 ? "+" : ""}${eur(profit)}</div></div>`;
}
export function trioHTML(value, short) {
  const r = resale(value);
  return `<div class="trio ${short ? "two" : ""}">
    ${short ? "" : `<div><small>Valeur</small><span class="val">${eur(value)}</span><span class="hint">selon l'état</span></div>`}
    <div><small>Revente nette</small><span class="val">${eur(r.net)}</span><span class="hint">− ${Math.round(r.fees * 100)} % frais/port</span></div>
    <div><small>Achat max</small><span class="val">${eur(r.maxBuy)}</span><span class="hint">pour +${Math.round(r.margin * 100)} %</span></div></div>`;
}

// ------------------------------------------------------------ petits composants
export function pickerHTML(list, selected, cls = "") {
  return `<div class="picker ${cls}">${list.map((c) => `<span class="chip ${c.id === selected ? "on" : ""}" data-v="${esc(c.id)}">${esc(c.label)}</span>`).join("")}</div>`;
}
export function bindPicker(el, onChange) {
  if (!el) return;
  const on = $(".chip.on", el); if (on) el.dataset.value = on.dataset.v;
  el.onclick = (e) => {
    const ch = e.target.closest(".chip"); if (!ch) return;
    $$(".chip", el).forEach((x) => x.classList.toggle("on", x === ch));
    el.dataset.value = ch.dataset.v;
    onChange && onChange(ch.dataset.v);
  };
}
export function chartSVG(values, h = 90) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return "";
  const w = 320, min = Math.min(...v), max = Math.max(...v), sp = max - min || 1;
  const pts = v.map((x, i) => [(i / (v.length - 1)) * w, h - 8 - ((x - min) / sp) * (h - 18)]);
  const line = pts.map((p) => p.join(",")).join(" ");
  const id = "g" + Math.random().toString(36).slice(2, 7);
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#e8b04a" stop-opacity=".35"/><stop offset="1" stop-color="#e8b04a" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,${h} ${line} ${w},${h}" fill="url(#${id})"/><polyline points="${line}" fill="none" stroke="#f7d48d" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    <path d="M${pts[pts.length - 1][0] - 1.5} ${pts[pts.length - 1][1]}h.01" stroke="#f7d48d" stroke-width="9" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}
// « T.3 » seulement si le titre ne porte pas déjà le numéro
export const volLabel = (title, vol) => (vol && !new RegExp(`(tome|t\\.|vol\\.?)\\s*0*${String(vol).replace(".", "\\.")}\\b`, "i").test(title || "") ? ` T.${vol}` : "");
// couverture de remplacement : une vraie maquette de livre, couleur tirée du titre (toujours la même pour un titre)
export function fakeCover(title, sub = "") {
  let h = 0; for (const ch of String(title || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360, sat = 28 + (h >> 8) % 30, l = 20 + (h >> 4) % 12;
  const t = String(title || "").replace(/\s*[—–-]\s*(tome|t\.)\s*(\d+).*$/i, "");
  const num = (String(title || "").match(/(?:tome|t\.)\s*(\d+)/i) || [])[1];
  return `<div class="fake" style="--h:${hue};--s:${sat}%;--l:${l}%"><span class="fk-t">${esc(t)}</span>${num ? `<span class="fk-n">${esc(num)}</span>` : ""}${sub ? `<span class="fk-a">${esc(sub)}</span>` : ""}</div>`;
}
window.__fakeCover = fakeCover;
export function imgOr(src, title, cls = "", sub = "") {
  return src ? `<img src="${esc(src)}" alt="" loading="lazy" class="${cls}" onerror="this.outerHTML=window.__fakeCover(this.dataset.t, this.dataset.s)" data-t="${esc(title)}" data-s="${esc(sub)}">` : fakeCover(title, sub);
}
// ombre portée animée au survol d'une couverture (effet 3D)
export function tilt(el) {
  if (!el || matchMedia("(hover: none)").matches) return;
  el.onpointermove = (e) => {
    const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    el.style.transform = `rotateY(${(x - .5) * 16}deg) rotateX(${(.5 - y) * 12}deg) scale(1.02)`;
    el.style.setProperty("--mx", `${x * 100}%`); el.style.setProperty("--my", `${y * 100}%`);
  };
  el.onpointerleave = () => { el.style.transform = ""; };
}
export async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const r = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * r), height: Math.round(bmp.height * r) });
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    return await new Promise((res) => cv.toBlob(res, "image/jpeg", 0.86));
  } catch (e) { return file; }
}
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ------------------------------------------------------------ accès depuis le téléphone (tunnel Cloudflare)
export function qrDataURL(text) {
  try { const q = window.qrcode(0, "M"); q.addData(text); q.make(); return q.createDataURL(7, 14); } catch (e) { return ""; }
}
export async function phoneAccessHTML() {
  const t = await api("/api/tunnel").catch(() => ({ error: "?" }));
  if (!t.url) return `<p class="muted" style="margin:0">${esc(t.error || "Pas encore d'adresse.")}</p>`;
  return `<div style="display:grid;grid-template-columns:auto 1fr;gap:18px;align-items:center">
    <img src="${qrDataURL(t.url)}" alt="QR code" style="width:150px;height:150px;border-radius:14px;background:#fff;padding:6px">
    <div><div class="h3" style="margin-bottom:6px">Ton adresse${t.kind === "quick" ? " (tunnel gratuit)" : ""}</div>
      <a href="${esc(t.url)}" target="_blank" rel="noopener" style="font-weight:650;word-break:break-all;font-size:15px">${esc(t.url)}</a>
      <div class="row" style="margin-top:12px"><button class="btn sm" id="copy-url" data-url="${esc(t.url)}">Copier le lien</button></div>
      <p class="muted" style="font-size:12.5px;margin:10px 0 0">Scanne le QR code avec ton téléphone, puis « Ajouter à l'écran d'accueil ».
      ${t.kind === "quick" ? "Cette adresse change si le serveur ou le conteneur redémarre : reviens ici pour la nouvelle." : ""}</p></div></div>`;
}
export function bindCopy(root) {
  const b = $("#copy-url", root); if (!b) return;
  b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.url); toast("Lien copié"); } catch (e) { prompt("Copie ce lien :", b.dataset.url); } };
}
export async function openPhoneSheet() {
  const sh = sheet(`<h2>Ouvrir sur le téléphone</h2><div id="pa"><div class="spinner"></div></div>
    <p class="muted" style="font-size:12.5px;margin-top:16px">Mets un mot de passe dans les Réglages : avec ce lien, l'appli est accessible depuis Internet.</p>`);
  $("#pa", sh).innerHTML = await phoneAccessHTML();
  bindCopy(sh);
}


// ------------------------------------------------------------ rangées horizontales : flèches + glisser à la souris
function enhanceRow(row) {
  if (row.dataset.hs || row.classList.contains("wrap")) return;
  row.dataset.hs = "1";
  const box = row.parentElement;
  box.classList.add("hscroll-wrap");
  const mk = (cls, txt, dir) => { const b = document.createElement("button"); b.className = `hs-btn ${cls}`; b.type = "button"; b.textContent = txt;
    b.onclick = (e) => { e.stopPropagation(); row.scrollBy({ left: dir * row.clientWidth * 0.8, behavior: "smooth" }); }; box.append(b); return b; };
  const L = mk("l", "‹", -1), R = mk("r", "›", 1);
  const upd = () => { L.classList.toggle("on", row.scrollLeft > 4); R.classList.toggle("on", row.scrollLeft + row.clientWidth < row.scrollWidth - 4);
    const t = row.offsetTop + row.offsetHeight / 2; L.style.top = R.style.top = `${t}px`; };
  row.addEventListener("scroll", upd, { passive: true }); setTimeout(upd, 200); addEventListener("resize", upd);
  let sx = 0, sl = 0, moved = false, down = false;
  row.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" || e.button) return; down = true; moved = false; sx = e.clientX; sl = row.scrollLeft; });
  addEventListener("pointermove", (e) => { if (!down) return; const dx = e.clientX - sx; if (Math.abs(dx) > 6) { moved = true; row.classList.add("dragging"); } if (moved) row.scrollLeft = sl - dx; });
  addEventListener("pointerup", () => { if (!down) return; down = false; setTimeout(() => row.classList.remove("dragging"), 0); });
  row.addEventListener("click", (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
}
const _hsObs = new MutationObserver(() => { clearTimeout(_hsObs.t); _hsObs.t = setTimeout(() => document.querySelectorAll(".shelf-row, .chips").forEach((r) => r.classList.contains("chips") ? null : enhanceRow(r)), 120); });
if (typeof document !== "undefined") _hsObs.observe(document.documentElement, { childList: true, subtree: true });


// ------------------------------------------------------------ boîtier DVD / Blu-ray / 4K / coffret autour d'une affiche
export function caseOf(platform) {
  const p = String(platform || "");
  if (!p || /^Num/i.test(p)) return null;
  if (/4K/i.test(p)) return { cls: "case case-4k", label: "4K ULTRA HD" };
  if (/steel/i.test(p)) return { cls: "case case-steel", label: "STEELBOOK" };
  if (/blu/i.test(p)) return { cls: `case case-bd${/coffret/i.test(p) ? " case-box" : ""}`, label: /3D/i.test(p) ? "BLU-RAY 3D" : "BLU-RAY" };
  if (/dvd/i.test(p)) return { cls: `case case-dvd${/coffret/i.test(p) ? " case-box" : ""}`, label: "DVD" };
  if (/vhs/i.test(p)) return { cls: "case case-vhs", label: "VHS" };
  return null;
}


// ------------------------------------------------------------ chiffres clés animés (0 -> valeur), une fois par affichage
export function countUp(root = document) {
  if (document.documentElement.dataset.motion === "off") return;
  root.querySelectorAll(".big-value .big, .value-card .big, .sx-stat b, .kpi .v, .stat .v").forEach((el) => {
    if (el.dataset.cu) return;
    const txt = el.textContent.trim();
    const m = txt.match(/^([^\d-]*)(-?[\d\u202f\u00a0 .]*\d(?:,\d+)?)(.*)$/);
    if (!m) return;
    const raw = m[2].replace(/[\u202f\u00a0 .]/g, "").replace(",", ".");
    const target = parseFloat(raw); if (!isFinite(target) || target === 0) return;
    const dec = (m[2].split(",")[1] || "").length, fmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    el.dataset.cu = "1";
    const t0 = performance.now(), dur = 900;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = `${m[1]}${fmt.format(target * e)}${m[3]}`; if (k < 1) requestAnimationFrame(step); else el.textContent = txt; };
    requestAnimationFrame(step);
  });
}


// ------------------------------------------------------------ petit menu accroché à un bouton
export function popover(btn, items) {
  const old = $(".pop"); if (old) { old.remove(); if (old._b === btn) return; }
  const p = Object.assign(document.createElement("div"), { className: "pop" }); p._b = btn; p.setAttribute("role", "menu");
  p.innerHTML = items.filter(Boolean).map((x, i) => `<${x.href ? `a href="${esc(x.href)}"` : "button"} role="menuitem" data-i="${i}" class="${x.danger ? "danger" : ""}">${ic(x.icon)}<span>${esc(x.label)}</span></${x.href ? "a" : "button"}>`).join("");
  document.body.append(p);
  const r = btn.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = `${Math.max(10, Math.min(innerWidth - w - 10, r.right - w))}px`; p.style.top = `${r.bottom + h + 14 > innerHeight ? Math.max(10, r.top - h - 8) : r.bottom + 8}px`;
  const done = () => { p.remove(); removeEventListener("pointerdown", out, true); removeEventListener("keydown", key, true); removeEventListener("scroll", done, true); };
  const out = (e) => { if (!p.contains(e.target) && !btn.contains(e.target)) done(); }, key = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(); btn.focus(); } };
  addEventListener("pointerdown", out, true); addEventListener("keydown", key, true); addEventListener("scroll", done, true);
  const L = items.filter(Boolean); p.onclick = (e) => { const b = e.target.closest("[data-i]"); if (!b) return; done(); const f = L[+b.dataset.i].on; f && f(); };
  $("button, a", p)?.focus({ preventScroll: true });
}
// cartes et livres activables au clavier
if (typeof document !== "undefined") document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".book, .vcard, .spine")) { e.preventDefault(); e.target.click(); } });

// ------------------------------------------------------------ lectures Komga : lu, non lu, reprendre au début (avec « Annuler »)
const readSet = (id, body) => (body ? api(`/api/komga/books/${id}/progress`, { method: "POST", body }) : api(`/api/komga/books/${id}/progress`, { method: "DELETE" }));
export async function setRead(b, what, done) {
  const before = b.completed ? { page: b.pages || 1, completed: true } : b.page ? { page: b.page, completed: false } : null, name = `${b.series_title ? `${b.series_title}, ` : ""}tome ${b.number || "?"}`;
  try {
    await readSet(b.id, what === "lu" ? { page: b.pages || 1, completed: true } : null);
    done && done();
    toast(what === "lu" ? `${name} : marqué comme lu` : `${name} : retiré des lectures`, { label: "Annuler", on: async () => { try { await readSet(b.id, before); done && done(); } catch (e) { toast(e.message); } } });
  } catch (e) { toast(e.message); }
}
export const readMenu = (btn, b, done) => popover(btn, [
  { icon: "play", label: b.completed ? "Relire" : b.page ? `Reprendre page ${b.page}` : "Lire", href: `#/lire/${b.id}` },
  { icon: "start", label: "Reprendre au début", href: `#/lire/${b.id}/1` },
  S.off && (S.off.has(b.id) ? { icon: "trash", label: "Supprimer de cet appareil", on: () => S.off.remove(b.id).then(() => toast("Supprimé de cet appareil")) } : { icon: "download", label: "Télécharger sur cet appareil", on: () => S.off.download([b.id]) }),
  !b.completed && { icon: "check", label: "Marquer comme lu", on: () => setRead(b, "lu", done) },
  (b.page || b.completed) && { icon: "close", label: b.completed ? "Marquer comme non lu" : "Retirer des lectures en cours", on: () => setRead(b, "non", done) },
  b.series_id && { icon: "series", label: "Voir la série", href: `#/kserie/${b.series_id}` }]);
