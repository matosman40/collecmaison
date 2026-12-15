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
export function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 2700);
}

export function sheet(html, onMount) {
  closeSheet(true);
  const bg = Object.assign(document.createElement("div"), { className: "sheet-bg" });
  const sh = Object.assign(document.createElement("div"), { className: "sheet" });
  sh.innerHTML = `<div class="grip"></div>${html}`;
  document.body.append(bg, sh);
  requestAnimationFrame(() => { bg.classList.add("show"); sh.classList.add("show"); });
  bg.onclick = () => closeSheet();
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
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
};
export const ic = (name, extra = "") => `<svg viewBox="0 0 24 24" ${extra}>${P[name] || ""}</svg>`;

// ------------------------------------------------------------ catalogue
export const cat = (id) => (S.meta?.categories || []).find((c) => c.id === id) || { id, label: id, icon: "📦" };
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
export function trioHTML(value) {
  const r = resale(value);
  return `<div class="trio">
    <div><small>Valeur</small><span class="val">${eur(value)}</span><span class="hint">selon l'état</span></div>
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
    <circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="3.5" fill="#f7d48d"/></svg>`;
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
    <p class="muted" style="font-size:12.5px;margin-top:16px">Mets un mot de passe dans ⚙ Réglages : avec ce lien, l'appli est accessible depuis Internet.</p>`);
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
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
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
