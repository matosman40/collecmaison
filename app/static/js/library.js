// Bibliothèque : étagères, galerie, tableau — papier, mixte ou numérique (Komga)
import { ambient } from "./ambient.js";
import { from as carry, level } from "./motion.js";
import { $, $$, S, api, esc, eur, toast, sheet, closeSheet, ic, cat, condShort, condClass, condLabel, coverSrc, statusLabel, complLabel,
  shapeFor, imgOr, allConds, debounce, trioHTML, view, popover } from "./core.js";
import { caseOf, volLabel } from "./core.js";
import { fixSheet } from "./item.js";
import { spineHTML, tintSpines } from "./spines.js";

const store = {
  get(k, d) { try { const v = localStorage.getItem("cm." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("cm." + k, JSON.stringify(v)); } catch (e) {} },
};
export const L = {
  side: store.get("side2", "tout"), mode: store.get("mode", "shelves"), source: store.get("source", "papier") === "mix" ? "mix" : "papier", q: "", category: "", status: "active", condition: "", location: "",
  sort: store.get("sort", "title"), showFilters: false, data: null, items: null, sel: new Set(),
  cols: store.get("cols", ["cover", "title", "category", "subtitle", "volume", "condition", "quantity", "location", "status", "purchase_price", "estimated_value", "gain"]),
  tsort: store.get("tsort", { key: "title", asc: true }),
};

const BOOKISH = ["manga", "bd", "livre", "livre_enfant", "livre_bebe", "magazine"];
// les deux grands côtés de la bibliothèque
export const READING = ["livre", "manga", "bd", "livre_enfant", "livre_bebe", "magazine"];
const inSide = (c) => L.side === "tout" || (L.side === "lecture" ? READING.includes(c) : !READING.includes(c));
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ------------------------------------------------------------ vue principale
export async function viewLibrary() {
  const v = view();
  const nf = () => [L.status !== "active", L.condition, L.location].filter(Boolean).length;
  v.innerHTML = `
    <div class="page-head"><div><h1>Collection</h1><div class="sub" id="lib-sub">&nbsp;</div></div>
      <div class="ph-act"><button class="btn" data-a="add">${ic("plus")} Ajouter</button><button class="btn sq" id="b-more" aria-label="Autres actions" title="Autres actions">${ic("more")}</button></div></div>
    <div class="toolbar">
      <div class="seg" id="scope">${[["tout", "Tout"], ["lecture", "Livres"], ["objets", "Objets"]].map(([k, l]) => `<button data-v="${k}" class="${L.side === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="search">${ic("search")}<input class="input" id="lq" type="search" placeholder="Titre, auteur, code, rangement…" value="${esc(L.q)}" aria-label="Filtrer la collection"></div>
      <div class="seg icons" id="mode">
        ${[["shelves", "shelves", "Étagères"], ["spines", "spines", "Tranches"], ["gallery", "grid", "Galerie"], ["table", "table", "Tableau"]].map(([k, i, l]) => `<button data-v="${k}" class="${L.mode === k ? "on" : ""}" title="${l}" aria-label="${l}">${ic(i)}<span class="lb">${l}</span></button>`).join("")}</div>
      <select class="input" id="f-sort" aria-label="Trier" title="Trier">${[["title", "Titre A à Z"], ["author", "Auteur A à Z"], ["recent", "Ajouts récents"], ["value", "Plus grande valeur"], ["count", "Plus d'exemplaires"], ["complete", "Séries les plus complètes"], ["incomplete", "Séries à compléter"]].map(([k, l]) => `<option value="${k}" ${L.sort === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <button class="btn ${L.showFilters || nf() ? "on" : ""}" id="tglf">${ic("filter")}<span>Filtres</span><b id="nf">${nf() || ""}</b></button>
      ${S.meta.komga ? `<button class="btn ${L.source === "mix" ? "on" : ""}" id="mix" title="Montrer aussi les séries que tu n'as qu'en numérique sur Komga" aria-pressed="${L.source === "mix"}">${ic("server")}<span>Komga</span></button>` : ""}
    </div>
    <div class="chips" id="cats"></div>
    <div class="filters ${L.showFilters ? "" : "hidden"}" id="filters">
      <select class="input" id="f-status" aria-label="Statut"><option value="active">Possédés et en vente</option>${S.meta.statuses.map((s) => `<option value="${s.id}" ${L.status === s.id ? "selected" : ""}>${esc(s.label)}</option>`).join("")}<option value="" ${L.status === "" ? "selected" : ""}>Tous les statuts</option></select>
      <select class="input" id="f-cond" aria-label="État"><option value="">Tous les états</option>${allConds().map((c) => `<option value="${c.id}" ${L.condition === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>
      <select class="input" id="f-loc" aria-label="Rangement"><option value="">Tous les rangements</option></select>
      <button class="btn ghost" id="f-clr">Effacer les filtres</button>
    </div>
    <div id="lib-body"><div class="spinner"></div></div>`;

  $("#scope").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; L.side = b.dataset.v; store.set("side2", L.side); L.category = ""; $$("#scope button").forEach((x) => x.classList.toggle("on", x === b)); draw(); };
  $("#b-more").onclick = (e) => popover(e.currentTarget, [
    { icon: "series", label: "Regrouper des livres en série", on: () => groupSheet(() => { invalidateLibrary(); viewLibrary(); }) },
    { icon: "check", label: "Contrôler les fiches", href: "#/qualite" }, { icon: "download", label: "Exporter en Excel (CSV)", href: "/api/export.csv" }]);
  const mx = $("#mix"); if (mx) mx.onclick = () => { L.source = L.source === "mix" ? "papier" : "mix"; store.set("source", L.source); mx.classList.toggle("on", L.source === "mix"); L.data = null; load(); };
  const cnt = () => { $("#nf").textContent = nf() || ""; $("#tglf").classList.toggle("on", !!nf() || L.showFilters); };
  $("#f-clr").onclick = () => { L.status = "active"; L.condition = L.location = ""; L.items = L.data = null; viewLibrary(); };
  $("#mode").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; L.mode = b.dataset.v; store.set("mode", L.mode); $$("#mode button").forEach((x) => x.classList.toggle("on", x === b)); draw(); };
  $("#tglf").onclick = () => { L.showFilters = !L.showFilters; $("#filters").classList.toggle("hidden"); cnt(); };
  $("#lq").oninput = debounce((e) => { L.q = e.target.value.trim(); draw(); }, 180);
  $("#f-status").onchange = (e) => { L.status = e.target.value; L.items = null; L.data = null; cnt(); load(); };
  $("#f-cond").onchange = (e) => { L.condition = e.target.value; cnt(); draw(); };
  $("#f-loc").onchange = (e) => { L.location = e.target.value; cnt(); draw(); };
  $("#f-sort").onchange = (e) => { L.sort = e.target.value; store.set("sort", L.sort); draw(); };
  api("/api/locations").then((locs) => { const s = $("#f-loc"); if (s) s.insertAdjacentHTML("beforeend", locs.map((l) => `<option ${l === L.location ? "selected" : ""}>${esc(l)}</option>`).join("")); }).catch(() => {});
  await load();
}

async function load() {
  const body = $("#lib-body");
  try {
    const p = new URLSearchParams({ status: L.status, limit: 10000, sort: "title" });
    const [shelves, items] = await Promise.all([
      L.data ? Promise.resolve(L.data) : api(`/api/biblio/shelves?source=${L.source}`),
      L.items ? Promise.resolve(L.items) : api(`/api/items?${p}`).then((r) => r.items),
    ]);
    L.data = shelves; L.items = items;
    // les étagères ne montrent que possédés/en vente : pour les autres statuts on regroupe nous-mêmes
    if (L.status !== "active") L.data = { ...shelves, shelves: groupItems(items) };
    draw();
  } catch (e) { body.innerHTML = `<div class="empty"><div class="e">${ic("warn")}</div><h3>Erreur</h3>${esc(e.message)}</div>`; }
}

function groupItems(items) {
  const by = {};
  for (const it of items) {
    const key = BOOKISH.includes(it.category) ? norm(it.title).replace(/\b(tome|t|vol|volume)\b\.?\s*\d+/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s\d{1,3}$/, "").trim() : `item-${it.id}`;
    const sh = (by[it.category] ||= {});
    const g = (sh[key] ||= { key, category: it.category, title: it.title, subtitle: it.subtitle || it.platform || "", cover: coverSrc(it), count: 0, qty: 0, volumes: [], value: 0, item_id: it.id, condition: it.condition });
    g.count++; g.qty += it.quantity || 1; g.value += (it.estimated_value || 0) * (it.quantity || 1);
    if (it.volume) g.volumes.push(it.volume);
  }
  return S.meta.categories.filter((c) => by[c.id]).map((c) => ({ ...c, groups: Object.values(by[c.id]) }));
}

// filtre commun (étagères + galerie)
function matchGroup(g, itemsByGroup) {
  if (L.category && g.category !== L.category) return false;
  if (L.q) {
    const hay = norm(`${g.title} ${g.subtitle} ${(itemsByGroup[g.key] || []).map((i) => `${i.barcode} ${i.location} ${i.publisher} ${i.notes} ${i.number}`).join(" ")}`);
    if (!norm(L.q).split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (L.condition || L.location) {
    const its = itemsByGroup[g.key] || [];
    if (g.digital_only) return false;
    if (L.condition && !its.some((i) => i.condition === L.condition)) return false;
    if (L.location && !its.some((i) => i.location === L.location)) return false;
  }
  return true;
}
function sortGroups(gs) {
  const pct = (g) => (g.total ? g.count / g.total : g.count > 1 ? 0.5 : 2);
  const f = { title: (a, b) => a.title.localeCompare(b.title, "fr"), author: (a, b) => (a.subtitle || "~").localeCompare(b.subtitle || "~", "fr") || a.title.localeCompare(b.title, "fr"),
    value: (a, b) => b.value - a.value, count: (a, b) => b.qty - a.qty, recent: (a, b) => (b.item_id || 0) - (a.item_id || 0),
    complete: (a, b) => pct(b) - pct(a), incomplete: (a, b) => pct(a) - pct(b) }[L.sort];
  return gs.sort(f || undefined);
}
function itemsByGroupMap() {
  const m = {};
  for (const it of L.items || []) {
    const key = BOOKISH.includes(it.category) ? null : `item-${it.id}`;
    if (key) (m[key] ||= []).push(it);
  }
  // séries : on rattache par titre normalisé
  for (const sh of L.data?.shelves || []) for (const g of sh.groups) if (!m[g.key]) {
    m[g.key] = (L.items || []).filter((i) => i.category === g.category && BOOKISH.includes(i.category) && norm(i.title).replace(/[^a-z0-9]+/g, " ").includes(g.key.slice(0, 40)));
  }
  return m;
}

function draw() {
  if (!L.data) return;
  const shelves = (L.data.shelves || []).filter((s) => inSide(s.id));
  const ibg = itemsByGroupMap();
  // compteurs par catégorie
  const counts = {};
  shelves.forEach((s) => (counts[s.id] = s.groups.reduce((n, g) => n + (g.qty || (g.digital_only ? 1 : 0)), 0)));
  $("#cats").innerHTML = shelves.map((s) => ({ ...s, ...cat(s.id) })).map((s) =>
    `<button class="chip ${L.category === s.id ? "on" : ""}" data-v="${s.id}">${s.icon} ${esc(s.label)}<span class="n">${counts[s.id]}</span></button>`).join("");
  $("#cats").onclick = (e) => { const ch = e.target.closest(".chip"); if (!ch) return; L.category = L.category === ch.dataset.v ? "" : ch.dataset.v; draw(); };
  const items = (L.items || []).filter((i) => inSide(i.category));
  const totV = items.reduce((v, i) => v + (i.estimated_value || 0) * (i.quantity || 1), 0);
  const totQ = items.reduce((n, i) => n + (i.quantity || 1), 0);
  $("#lib-sub").innerHTML = `${totQ} objet${totQ > 1 ? "s" : ""}, environ ${eur(totV, true)}`;
  const body = $("#lib-body");
  if (!items.length && !shelves.some((s) => s.groups.length)) {
    body.innerHTML = `<div class="empty"><div class="e">${ic("library")}</div><h3>Ta bibliothèque est vide</h3>Scanne un code-barres, cherche un titre ou ajoute une carte.<br><br><a class="btn primary" href="#/scan">${ic("scan", 'style="width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2"')} Scanner un objet</a></div>`;
    return;
  }
  if (L.mode === "table") return drawTable(body);
  if (L.mode === "spines") return drawSpines(body);
  const visible = shelves.map((s) => ({ ...s, groups: sortGroups(s.groups.filter((g) => matchGroup(g, ibg))) })).filter((s) => s.groups.length);
  if (!visible.length) { body.innerHTML = `<div class="empty"><div class="e">${ic("search")}</div><h3>Rien trouvé</h3>Essaie un autre mot ou retire des filtres.</div>`; return; }
  if (L.mode === "gallery") {
    body.innerHTML = `<div class="gallery">${visible.map((s) => `<div class="gal-sec">${cat(s.id).icon} ${esc(s.label)} <span>${s.groups.length}</span></div>${s.groups.map((g, i) => bookHTML(g, i)).join("")}`).join("")}</div>`;
  } else {
    // vraie bibliothèque : les livres remplissent plusieurs étagères au lieu d'une seule rangée qui déborde
    const W = body.clientWidth || innerWidth - 32, bw = innerWidth >= 860 ? 138 : innerWidth < 520 ? 98 : 116, gap = innerWidth < 520 ? 16 : 26;
    const per = Math.max(2, Math.floor((W - (innerWidth < 520 ? 20 : 48) + gap) / (bw + gap)));
    const rows = (arr) => { const out = []; for (let i = 0; i < arr.length; i += per) out.push(arr.slice(i, i + per)); return out; };
    body.innerHTML = visible.map((s) => `<section class="shelf"><div class="shelf-head"><h2>${esc(s.label)}</h2>
      <span class="meta">${s.groups.length > 1 ? `${s.groups.length} titres` : "1 titre"}, ${eur(s.groups.reduce((v, g) => v + (g.value || 0), 0), true)}</span></div>
      ${rows(s.groups).map((r, ri) => `<div class="shelf-row wrap">${r.map((g, i) => bookHTML(g, ri * per + i)).join("")}</div><div class="wood"></div>`).join("")}</section>`).join("");
    clearTimeout(draw.rz);
    if (!draw.rzOn) { draw.rzOn = true; addEventListener("resize", () => { clearTimeout(draw.rz); draw.rz = setTimeout(() => { if ($(".shelf-row.wrap")) draw(); }, 300); }); }
  }
  const flat = visible.flatMap((s) => s.groups);
  body.onclick = (e) => { const b = e.target.closest(".book"); if (!b) return; pickBook(b, flat.find((g) => g.key === b.dataset.key && g.category === b.dataset.cat)); };
}

export function bookHTML(g, i = 0) {
  const series = BOOKISH.includes(g.category) && (g.count > 1 || g.komga || g.digital_only);
  const chap = g.komga && g.komga.books > 150;   // Komga en chapitres (scans) : pas comparable aux tomes
  const tot = g.total || (g.missing && !chap ? g.count + g.missing : 0), miss = !g.digital_only && !chap ? g.missing || 0 : 0;
  const tags = [];
  if (!series && g.qty > 1) tags.push(`<span class="tag" title="${g.qty} exemplaires">×${g.qty}</span>`);
  // le nombre de tomes est sur une plaque vissée au bord de l'étagère : la couverture reste entière
  const nb = g.digital_only ? g.komga.books : g.count, plaque = series && nb > 1 ? `<span class="plq">${nb} ${g.digital_only && chap ? "chap." : "tomes"}</span>` : "";
  const kom = g.komga && !g.digital_only ? `<span class="on-k" title="Aussi sur Komga : ${g.komga.books} ${chap ? "chapitres" : "tomes"}">${ic("server")}</span>` : "";
  const sub = g.digital_only ? "Numérique" : miss ? `<em class="miss">${miss} manquant${miss > 1 ? "s" : ""}</em>` : series && tot && g.count >= tot ? `<em class="full">Complète</em>` : series ? (g.count > 1 ? esc(g.subtitle || "") : g.volumes?.length ? `Tome ${esc(g.volumes[0])}` : esc(g.subtitle || "")) : esc(g.subtitle || "");
  const prog = g.komga && g.komga.books ? (g.komga.read / g.komga.books) * 100 : 0;
  return `<div class="book ${shapeFor(g.category)}" tabindex="0" role="button" aria-label="${esc(g.title)}" data-key="${esc(g.key)}" data-cat="${g.category}">
    ${series && g.count > 1 ? `<div class="stack b"></div><div class="stack a"></div>` : ""}
    <div class="bc ${g.category === "film" ? caseOf(g.platform)?.cls || "" : ""}" data-label="${g.category === "film" ? esc(caseOf(g.platform)?.label || "") : ""}">${imgOr(g.cover, g.title, "", series ? "" : g.subtitle || "")}${tags.length ? `<div class="tags">${tags.join("")}</div>` : ""}${prog ? `<div class="pg"><i style="width:${prog}%"></i></div>` : ""}</div>${plaque}
    <div class="cap"><b>${esc(g.title)}</b><span>${sub || "&nbsp;"}${kom}</span>${series && tot > 1 && !g.digital_only ? `<i class="cbar"><u style="width:${Math.min(100, (g.count / tot) * 100)}%"></u></i>` : ""}</div></div>`;
}

// ------------------------------------------------------------ « prendre un livre » sur l'étagère
let picking = null;
export async function pickBook(bookEl, g, opt = {}) {
  if (!g || picking) return;
  const series = BOOKISH.includes(g.category) && (g.count > 1 || g.komga || g.digital_only);
  const src = g.cover;
  const from = $(".bc", bookEl).getBoundingClientRect();
  const shape = shapeFor(g.category);
  const bg = Object.assign(document.createElement("div"), { className: "pick-bg" });
  const panel = Object.assign(document.createElement("div"), { className: "pick-panel" });
  panel.innerHTML = `<div class="slot ${shape}"></div><div class="pick-info"><div class="spinner"></div></div>`;
  const close = Object.assign(document.createElement("button"), { className: "ibtn pick-close", innerHTML: ic("close", 'style="width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2"') });
  document.body.append(bg, panel, close);
  ambient(bg, src);
  document.body.style.overflow = "hidden";
  const slot = $(".slot", panel);
  const to = slot.getBoundingClientRect();
  const fly = Object.assign(document.createElement("div"), { className: `pick-fly ${["box", "card"].includes(shape) ? "contain" : ""}` });
  fly.innerHTML = src ? `<img src="${esc(src)}">` : `<div class="fake" style="position:absolute;inset:0;display:grid;place-items:center;font-family:var(--serif);color:var(--gold2);padding:20px;text-align:center;background:linear-gradient(160deg,#44352a,#231b15)">${esc(g.title)}</div>`;
  Object.assign(fly.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px` });
  document.body.append(fly);
  bookEl.classList.add("picked");
  picking = { bookEl, fly, slot, panel, bg, close };
  const dx = from.left - to.left, dy = from.top - to.top, sx = from.width / to.width, sy = from.height / to.height;
  requestAnimationFrame(() => { bg.classList.add("show"); panel.classList.add("show"); });
  const anim = fly.animate(opt.spine ? [
    { transform: `translate(${dx + (from.width - to.width) / 2}px, ${dy}px) scale(${from.height / to.height}) rotateY(84deg)`, boxShadow: "6px 6px 14px rgba(0,0,0,.5)" },
    { transform: `translate(${dx * 0.6}px, ${dy * 0.6 - 30}px) scale(${(from.height / to.height + 1) / 2}) rotateY(40deg)`, offset: 0.4 },
    { transform: "none", boxShadow: "0 30px 70px rgba(0,0,0,.65)" },
  ] : [
    { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, boxShadow: "6px 6px 14px rgba(0,0,0,.5)" },
    { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 40}px) scale(${(sx + 1) / 2 * 1.05}) rotateY(-28deg) rotateZ(-2deg)`, offset: 0.45 },
    { transform: "none", boxShadow: "0 30px 70px rgba(0,0,0,.65)" },
  ], { duration: level() === "full" ? 620 : 1, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
  const doClose = async (e, fast) => {
    if (!picking) return;
    const p = picking;
    if (fast === true || level() !== "full") { p.fly.remove(); p.panel.remove(); p.bg.remove(); p.close.remove(); bookEl.classList.remove("picked"); document.body.style.overflow = ""; picking = null; return; }
    const now = slot.getBoundingClientRect(), back = $(".bc", bookEl).getBoundingClientRect();
    p.fly.getAnimations().forEach((a) => a.cancel());
    Object.assign(p.fly.style, { left: `${now.left}px`, top: `${now.top}px`, width: `${now.width}px`, height: `${now.height}px`, display: "" });
    slot.innerHTML = "";
    p.panel.classList.remove("show"); p.bg.classList.remove("show"); p.close.remove();
    const a = p.fly.animate([{ transform: "none" }, { transform: `translate(${back.left - now.left}px, ${back.top - now.top}px) scale(${back.width / now.width}, ${back.height / now.height})` }],
      { duration: 420, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" });
    await a.finished.catch(() => {});
    p.fly.remove(); p.panel.remove(); p.bg.remove();
    bookEl.classList.remove("picked");
    document.body.style.overflow = "";
    picking = null;
  };
  close.onclick = doClose; bg.onclick = doClose;
  panel.onclick = (e) => { if (e.target === panel) doClose(); };
  const onKey = (e) => { if (e.key === "Escape") { doClose(); removeEventListener("keydown", onKey); } };
  addEventListener("keydown", onKey);
  // on déplace l'image dans la page une fois arrivée, pour qu'elle défile avec la fiche
  anim.finished.then(() => {
    if (!picking) return;
    const img = fly.firstElementChild.cloneNode(true);
    Object.assign(img.style, { width: "100%", height: "100%", objectFit: ["box", "card"].includes(shape) ? "contain" : "cover", borderRadius: "4px 10px 10px 4px", boxShadow: "0 30px 70px rgba(0,0,0,.65)", background: ["box", "card"].includes(shape) ? "#f3efe8" : "" });
    slot.style.position = "relative"; slot.append(img); fly.style.display = "none";
  }).catch(() => {});
  // contenu
  const info = $(".pick-info", panel);
  const go = (hash) => { const r = slot.getBoundingClientRect(); if (src) carry(new URL(src, location.href).href, r); doClose(null, true); location.hash = hash; };
  try {
    if (series) {
      const d = g.digital_only ? await api(`/api/komga/series/${g.komga.id}`) : await api(`/api/biblio/group?${new URLSearchParams({ category: g.category, key: g.key })}`);
      const readN = d.tomes.filter((t) => t.komga?.completed).length;
      const next = d.tomes.find((t) => t.komga && !t.komga.completed && t.komga.page > 0) || d.tomes.find((t) => t.komga && !t.komga.completed);
      info.innerHTML = `<h2>${esc(d.title)}</h2><div class="by">${esc([d.authors, d.publisher].filter(Boolean).join(" · ")) || cat(g.category).label}</div>
        <div class="badges"><span class="pill2 paper">${ic("read")} ${d.physical_count} en papier</span>${d.komga ? `<span class="pill2 digital">${ic("server")} ${d.komga_count} sur Komga</span><span class="pill2 done">✓ lu ${readN}/${d.komga_count}</span>` : ""}
        ${d.missing_physical.length ? `<span class="pill2">${d.missing_physical.length} manquant${d.missing_physical.length > 1 ? "s" : ""}</span>` : ""}</div>
        ${d.value ? `<div class="vbox"><div><small>Valeur</small><span class="val">${eur(d.value)}</span></div><div><small>Tomes</small><span class="val">${d.physical_count}</span></div><div><small>Moy./tome</small><span class="val">${eur(d.value / Math.max(1, d.physical_count))}</span></div></div>` : ""}
        ${d.summary ? `<p class="resume">${esc(d.summary)}</p>` : ""}
        <div class="btns">${next ? `<button class="btn sky" id="p-read">${ic("play")} ${next.komga.page ? "Reprendre" : "Lire"} T.${esc(next.number)}</button>` : ""}<button class="btn ${next ? "" : "primary"}" id="p-open">Voir la série</button></div>`;
      $("#p-open", info).onclick = () => go(g.digital_only ? `#/kserie/${g.komga.id}` : `#/serie/${g.category}/${encodeURIComponent(g.key)}`);
      const pr = $("#p-read", info); if (pr) pr.onclick = () => go(`#/lire/${next.komga.id}`);
    } else {
      const it = await api(`/api/items/${g.item_id}`);
      const x = it.extra || {};
      const fields = (S.meta.fields[it.category] || []).filter((f) => f.table && f.key !== "completeness").slice(0, 4);
      const meta = fields.map((f) => { const v = f.key.startsWith("x.") ? x[f.key.slice(2)] : it[f.key]; return v ? `${esc(f.label)} : <b style="color:var(--text)">${esc(v)}</b>` : ""; }).filter(Boolean).join(" · ");
      info.innerHTML = `<h2>${esc(it.title)}${volLabel(it.title, it.volume) ? ` <span class="muted">${esc(volLabel(it.title, it.volume))}</span>` : ""}</h2><div class="by">${meta || esc(cat(it.category).label)}</div>
        <div class="badges">${it.condition ? `<span class="badge ${condClass(it.condition)}">${esc(condLabel(it.condition))}</span>` : ""}${it.completeness ? `<span class="badge">${esc(complLabel(it.completeness))}</span>` : ""}
        ${it.quantity > 1 ? `<span class="badge">×${it.quantity}</span>` : ""}${it.location ? `<span class="badge">${ic("pin")} ${esc(it.location)}</span>` : ""}${it.status !== "owned" ? `<span class="badge sky">${esc(statusLabel(it.status))}</span>` : ""}</div>
        <div class="value-card" style="margin-bottom:14px"><div class="lbl">Valeur estimée</div><div class="big">${eur(it.estimated_value)}</div>
          ${it.purchase_price != null && it.estimated_value != null ? `<div class="line ${it.estimated_value >= it.purchase_price ? "pos" : "neg"}">${it.estimated_value >= it.purchase_price ? "▲ +" : "▼ "}${eur((it.estimated_value - it.purchase_price) * it.quantity)} vs achat</div>` : ""}
          ${it.estimated_value ? trioHTML(it.estimated_value) : ""}</div>
        ${x.summary ? `<p class="resume">${esc(x.summary)}</p>` : ""}
        <div class="btns"><button class="btn primary" id="p-open">Ouvrir la fiche</button><button class="btn" id="p-fix">${ic("fix")} Corriger titre / image</button></div>`;
      $("#p-open", info).onclick = () => go(`#/item/${it.id}`);
      $("#p-fix", info).onclick = () => { closePick(); setTimeout(() => fixSheet(it, () => window.dispatchEvent(new Event("cm:changed"))), 350); };
    }
  } catch (e) { info.innerHTML = `<p class="muted" style="text-align:center">Erreur : ${esc(e.message)}</p>`; }
}
export function closePick() { if (picking) picking.close.click(); }

// ------------------------------------------------------------ tableau
const COLS = [
  { k: "cover", l: "", get: (i) => coverSrc(i), html: (i) => coverSrc(i) ? `<img class="th-img" src="${esc(coverSrc(i))}" loading="lazy" onerror="this.style.visibility='hidden'">` : `<div class="th-ph">${cat(i.category).icon}</div>`, nosort: true },
  { k: "title", l: "Titre", get: (i) => i.title, cls: "t" },
  { k: "category", l: "Type", get: (i) => cat(i.category).label, html: (i) => `${cat(i.category).icon} ${esc(cat(i.category).label)}` },
  { k: "subtitle", l: "Auteur / marque", get: (i) => i.subtitle },
  { k: "volume", l: "Tome", get: (i) => i.volume, num: true, sv: (i) => parseFloat(i.volume) || 0 },
  { k: "number", l: "N° / réf.", get: (i) => i.number },
  { k: "platform", l: "Support / plateforme", get: (i) => i.platform },
  { k: "publisher", l: "Éditeur / label", get: (i) => i.publisher },
  { k: "year", l: "Année", get: (i) => i.year, num: true },
  { k: "condition", l: "État", get: (i) => condLabel(i.condition), html: (i) => i.condition ? `<span class="badge ${condClass(i.condition)}">${esc(condShort(i.condition))}</span>` : "" },
  { k: "completeness", l: "Complétude", get: (i) => complLabel(i.completeness) },
  { k: "quantity", l: "Qté", get: (i) => i.quantity, num: true },
  { k: "location", l: "Rangement", get: (i) => i.location },
  { k: "status", l: "Statut", get: (i) => ({ owned: "Possédé", for_sale: "En vente", sold: "Vendu", wishlist: "Envie" }[i.status] || i.status),
    html: (i) => ({ owned: `<span class="faint">Possédé</span>`, for_sale: `<span class="badge sky">En vente</span>`, sold: `<span class="badge">Vendu</span>`, wishlist: `<span class="badge mid">Envie</span>` }[i.status] || esc(i.status)) },
  { k: "barcode", l: "Code-barres", get: (i) => i.barcode },
  { k: "genres", l: "Genres", get: (i) => (i.extra || {}).genres },
  { k: "language", l: "Langue", get: (i) => i.language || (i.extra || {}).language },
  { k: "purchase_price", l: "Achat", get: (i) => i.purchase_price, num: true, money: true },
  { k: "market_value", l: "Marché", get: (i) => i.market_value, num: true, money: true },
  { k: "estimated_value", l: "Valeur", get: (i) => i.estimated_value, num: true, money: true, html: (i) => i.estimated_value != null ? `<span class="val">${eur(i.estimated_value)}</span>` : `<span class="faint">—</span>` },
  { k: "total", l: "Valeur totale", get: (i) => (i.estimated_value || 0) * (i.quantity || 1), num: true, money: true },
  { k: "gain", l: "Plus-value", get: (i) => i.estimated_value != null && i.purchase_price != null ? (i.estimated_value - i.purchase_price) * (i.quantity || 1) : null, num: true, money: true,
    html: (i) => { const g = i.estimated_value != null && i.purchase_price != null ? (i.estimated_value - i.purchase_price) * (i.quantity || 1) : null; return g == null ? "" : `<span class="${g >= 0 ? "pos" : "neg"}">${g >= 0 ? "+" : ""}${eur(g)}</span>`; } },
  { k: "value_updated_at", l: "Prix mis à jour", get: (i) => i.value_updated_at },
  { k: "created_at", l: "Ajouté le", get: (i) => i.created_at, html: (i) => esc((i.created_at || "").slice(0, 10).split("-").reverse().join("/")) },
];

function tableRows() {
  let rows = (L.items || []).filter((i) => {
    if (!inSide(i.category)) return false;
    if (L.category && i.category !== L.category) return false;
    if (L.condition && i.condition !== L.condition) return false;
    if (L.location && i.location !== L.location) return false;
    if (L.q) { const hay = norm(`${i.title} ${i.subtitle} ${i.barcode} ${i.location} ${i.publisher} ${i.notes} ${i.number} ${i.set_name} ${(i.extra || {}).genres || ""}`); if (!norm(L.q).split(/\s+/).every((w) => hay.includes(w))) return false; }
    return true;
  });
  const col = COLS.find((c) => c.k === L.tsort.key) || COLS[1];
  const sv = col.sv || col.get;
  rows.sort((a, b) => {
    let x = sv(a), y = sv(b);
    if (x == null || x === "") return 1; if (y == null || y === "") return -1;
    const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "fr", { numeric: true });
    return L.tsort.asc ? r : -r;
  });
  return rows;
}

function drawTable(body) {
  const rows = tableRows();
  const cols = COLS.filter((c) => L.cols.includes(c.k));
  const tot = { quantity: 0, purchase_price: 0, estimated_value: 0, total: 0, gain: 0, market_value: 0 };
  rows.forEach((i) => { tot.quantity += i.quantity || 1; tot.purchase_price += (i.purchase_price || 0) * (i.quantity || 1); tot.total += (i.estimated_value || 0) * (i.quantity || 1);
    tot.estimated_value = tot.total; tot.market_value += (i.market_value || 0) * (i.quantity || 1);
    if (i.estimated_value != null && i.purchase_price != null) tot.gain += (i.estimated_value - i.purchase_price) * (i.quantity || 1); });
  const selN = rows.filter((r) => L.sel.has(r.id)).length;
  body.innerHTML = `
    <div class="bulkbar ${selN ? "" : "hidden"}" id="bulk"><b>${selN} sélectionné${selN > 1 ? "s" : ""}</b>
      <select class="input" id="b-status" style="width:auto;padding:7px 30px 7px 10px"><option value="">Statut…</option>${S.meta.statuses.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join("")}</select>
      <button class="btn sm" id="b-loc">${ic("pin")} Rangement</button><button class="btn sm" id="b-ref">${ic("refresh")} Prix</button><button class="btn sm" id="b-enr">${ic("star")} Infos & images</button>
      <button class="btn sm" id="b-csv">${ic("download")} CSV</button><button class="btn sm danger" id="b-del">Supprimer</button><button class="btn sm ghost" id="b-none">✕</button></div>
    <div class="row" style="margin-bottom:10px"><span class="muted grow" style="font-size:13px">${rows.length} ligne${rows.length > 1 ? "s" : ""}</span>
      <button class="btn sm" id="t-cols">Colonnes</button><a class="btn sm" href="/api/export.csv">${ic("download")} Tout exporter</a></div>
    <div class="table-wrap"><table class="data"><thead><tr><th style="width:36px"><input type="checkbox" id="t-all" ${selN && selN === rows.length ? "checked" : ""}></th>
      ${cols.map((c) => `<th data-k="${c.k}" class="${c.num ? "num" : ""} ${L.tsort.key === c.k ? "sorted" + (L.tsort.asc ? " asc" : "") : ""}">${c.l}</th>`).join("")}</tr></thead>
      <tbody>${rows.slice(0, 1500).map((i) => `<tr data-id="${i.id}" class="${L.sel.has(i.id) ? "sel" : ""}"><td><input type="checkbox" ${L.sel.has(i.id) ? "checked" : ""}></td>${cols.map((c) => {
        const raw = c.get(i); const v = c.html ? c.html(i) : c.money ? (raw == null ? "" : eur(raw)) : esc(raw ?? "");
        return `<td class="${c.num ? "num" : ""} ${c.cls || ""}" title="${c.k === "title" ? esc(i.title) : ""}">${v}</td>`; }).join("")}</tr>`).join("")}</tbody>
      <tfoot><tr><td></td>${cols.map((c) => `<td class="${c.num ? "num" : ""}">${c.k === "title" ? "Total" : tot[c.k] != null && c.k !== "quantity" ? `<span class="val">${eur(tot[c.k], true)}</span>` : c.k === "quantity" ? tot.quantity : ""}</td>`).join("")}</tr></tfoot>
    </table></div>${rows.length > 1500 ? `<p class="muted" style="font-size:13px">1 500 premières lignes affichées — affine la recherche.</p>` : ""}`;

  $("thead", body).onclick = (e) => {
    const th = e.target.closest("th[data-k]"); if (!th) return;
    const c = COLS.find((x) => x.k === th.dataset.k); if (c.nosort) return;
    L.tsort = L.tsort.key === c.k ? { key: c.k, asc: !L.tsort.asc } : { key: c.k, asc: !c.num };
    store.set("tsort", L.tsort); drawTable(body);
  };
  $("#t-all").onclick = (e) => { e.stopPropagation(); rows.forEach((r) => (e.target.checked ? L.sel.add(r.id) : L.sel.delete(r.id))); drawTable(body); };
  $("tbody", body).onclick = (e) => {
    const tr = e.target.closest("tr"); if (!tr) return;
    const id = +tr.dataset.id;
    if (e.target.type === "checkbox" || e.target.closest("td") === tr.firstElementChild) { L.sel.has(id) ? L.sel.delete(id) : L.sel.add(id); drawTable(body); return; }
    location.hash = `#/item/${id}`;
  };
  $("#t-cols").onclick = () => {
    const sh = sheet(`<h2>Colonnes du tableau</h2><div class="colpick">${COLS.filter((c) => c.k !== "title").map((c) => `<label><input type="checkbox" value="${c.k}" ${L.cols.includes(c.k) ? "checked" : ""}>${c.l || "Image"}</label>`).join("")}</div>
      <div class="btns" style="margin-top:16px"><button class="btn primary" id="c-ok">Appliquer</button></div>`);
    $("#c-ok", sh).onclick = () => { L.cols = ["title", ...$$("input:checked", sh).map((x) => x.value)]; L.cols.sort((a, b) => COLS.findIndex((c) => c.k === a) - COLS.findIndex((c) => c.k === b)); store.set("cols", L.cols); closeSheet(); drawTable(body); };
  };
  const ids = () => rows.filter((r) => L.sel.has(r.id)).map((r) => r.id);
  const bulk = async (action, data, msg) => { await api("/api/items/bulk", { method: "POST", body: { ids: ids(), action, data } }); toast(msg); if (action === "delete" || action === "update") { L.sel.clear(); L.items = null; L.data = null; load(); } };
  if (selN) {
    $("#b-status").onchange = (e) => e.target.value && bulk("update", { status: e.target.value }, "Statut modifié");
    $("#b-loc").onclick = () => { const sh = sheet(`<h2>Ranger ${selN} objet${selN > 1 ? "s" : ""}</h2><input class="input" id="nl" placeholder="ex : Bureau, étagère 3" list="locs2"><datalist id="locs2"></datalist><div class="btns" style="margin-top:14px"><button class="btn primary" id="nl-ok">Valider</button></div>`);
      api("/api/locations").then((l) => ($("#locs2", sh).innerHTML = l.map((x) => `<option value="${esc(x)}">`).join("")));
      $("#nl-ok", sh).onclick = () => { closeSheet(); bulk("update", { location: $("#nl", sh).value.trim() }, "Rangement modifié"); }; };
    $("#b-ref").onclick = () => bulk("refresh", null, "Actualisation des prix lancée");
    $("#b-enr").onclick = () => bulk("enrich", null, "Récupération des infos et images lancée");
    $("#b-del").onclick = () => { const sh = sheet(`<h2>Supprimer ${selN} objet${selN > 1 ? "s" : ""} ?</h2><p class="muted">Ils seront effacés définitivement, avec leurs photos.</p><div class="btns"><button class="btn ghost" onclick="closeSheet()">Annuler</button><button class="btn danger" id="d-ok">Supprimer</button></div>`);
      $("#d-ok", sh).onclick = () => { closeSheet(); bulk("delete", null, "Supprimé"); }; };
    $("#b-none").onclick = () => { L.sel.clear(); drawTable(body); };
    $("#b-csv").onclick = () => {
      const sel = rows.filter((r) => L.sel.has(r.id)), cs = COLS.filter((c) => c.k !== "cover");
      const csv = "﻿" + [cs.map((c) => c.l || c.k).join(";"), ...sel.map((i) => cs.map((c) => `"${String(c.get(i) ?? "").replace(/"/g, '""')}"`).join(";"))].join("\n");
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "selection_collecmaison.csv" }); a.click();
    };
  }
}
export function invalidateLibrary() { L.data = null; L.items = null; }

// ------------------------------------------------------------ vue « tranches » : les livres rangés comme sur une vraie étagère
function drawSpines(body) {
  const items = tableRows().filter((i) => i.status !== "wishlist");
  if (!items.length) { body.innerHTML = `<div class="empty"><div class="e">${ic("search")}</div><h3>Rien trouvé</h3></div>`; return; }
  const key = (i) => `${norm(i.title).replace(/\b(tome|t|vol)\b\.?\s*\d+/g, "")}|${String(parseFloat(i.volume) || 0).padStart(5, "0")}`;
  const by = {};
  for (const it of items) (by[it.category] ||= []).push(it);
  const cats = S.meta.categories.filter((c) => by[c.id]);
  const scale = innerWidth >= 760 ? 1.25 : 1;
  body.innerHTML = cats.map((c) => {
    const list = by[c.id].sort((a, b) => (key(a) < key(b) ? -1 : 1));
    return `<section class="shelf spines-shelf" data-cat="${c.id}"><div class="shelf-head"><h2>${esc(c.label)}</h2><span class="meta">${list.length}</span></div>
      <div class="spine-pack">${list.map((it) => spineHTML(it, scale)).join("")}</div></section>`;
  }).join("");
  // on range les tranches en rangées de la largeur de l'étagère, chacune posée sur sa planche
  const pack = () => {
    $$(".spine-pack", body).forEach((p) => {
      const sp = $$(".spine", p), max = p.parentElement.clientWidth - 28;
      if (!sp.length) return;
      const rows = []; let cur = [], wsum = 0;
      for (const s of sp) { const ww = s.offsetWidth + 2; if (cur.length && wsum + ww > max) { rows.push(cur); cur = []; wsum = 0; } cur.push(s); wsum += ww; }
      if (cur.length) rows.push(cur);
      p.innerHTML = "";
      rows.forEach((r) => { const row = document.createElement("div"); row.className = "spine-row"; r.forEach((s) => row.append(s)); p.append(row, Object.assign(document.createElement("div"), { className: "wood" })); });
    });
    tintSpines(body);
  };
  requestAnimationFrame(pack);
  clearTimeout(drawSpines.t);
  onresize = () => { clearTimeout(drawSpines.t); drawSpines.t = setTimeout(() => L.mode === "spines" && $(".spine-pack") && drawSpines(body), 250); };
  body.onclick = (e) => {
    const s = e.target.closest(".spine"); if (!s) return;
    const it = items.find((i) => i.id === +s.dataset.id);
    pickBook(s, { key: `item-${it.id}`, category: it.category, title: it.title, cover: coverSrc(it), count: 1, qty: it.quantity, item_id: it.id }, { spine: true });
  };
}


async function groupSheet(onDone) {
  const sh = sheet(`<h2 style="margin-top:0">${ic("series")} Regrouper en série</h2><div class="qa-load"><div class="spinner"></div></div>`);
  let d;
  try { d = await api("/api/series/loose"); } catch (e) { sh.innerHTML += `<p class="muted">Erreur : ${esc(e.message)}</p>`; return; }
  const draw = (q = "") => d.loose.filter((b) => !q || (b.title + " " + b.subtitle).toLowerCase().includes(q.toLowerCase()))
    .map((b) => `<label class="grp-row"><input type="checkbox" value="${b.id}"><span class="grp-t">${esc(b.title)}</span><small class="muted">${esc(b.subtitle)}</small></label>`).join("") || `<p class="muted">Aucun livre isolé.</p>`;
  sh.innerHTML = `<div class="grip"></div><h2 style="margin-top:0">${ic("series")} Regrouper en série</h2>
    <p class="muted" style="margin:0 0 10px">Coche les livres isolés de la même série (ou collection), donne-lui un nom, puis valide. ${d.loose.length} livre${d.loose.length > 1 ? "s" : ""} sans série.</p>
    <input class="in" id="g-q" placeholder="Filtrer (ex. musée, sportif…)" style="width:100%;margin-bottom:8px">
    <div id="g-list" style="max-height:42vh;overflow:auto;display:grid;gap:4px">${draw()}</div>
    <input class="in" id="g-name" list="g-ds" placeholder="Nom de la série (ex. Esprit sportif)" style="width:100%;margin:12px 0 8px"><datalist id="g-ds">${d.series.map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
    <div class="btns"><button class="btn" id="g-x">Fermer</button><button class="btn primary" id="g-ok">${ic("series")} Regrouper la sélection</button></div>
    <h3 style="margin:18px 0 6px">${ic("plus")} Créer une série qui existe</h3>
    <p class="muted" style="margin:0 0 8px">Tape le nom d'une série (T'choupi, P'tit Loup, Trotro…) : je cherche tous ses livres, tu choisis ceux que tu as, le reste va dans tes envies.</p>
    <div class="row" style="gap:8px"><input class="in" id="c-name" placeholder="Nom de la série" style="flex:1"><button class="btn" id="c-go">${ic("fix")} Chercher</button></div><div id="c-res"></div>`;
  const sel = new Set();
  const bind = () => $$("#g-list input", sh).forEach((i) => { i.checked = sel.has(i.value); i.onchange = () => (i.checked ? sel.add(i.value) : sel.delete(i.value)); });
  bind();
  $("#g-q", sh).oninput = (e) => { $("#g-list", sh).innerHTML = draw(e.target.value); bind(); };
  $("#c-go", sh).onclick = async () => {
    const nm = $("#c-name", sh).value.trim(); if (!nm) return toast("Tape un nom de série");
    const res = $("#c-res", sh); res.innerHTML = `<div class="spinner"></div>`;
    let cg; try { cg = await api(`/api/series/catalog?${new URLSearchParams({ name: nm })}`); } catch (e) { res.innerHTML = `<p class="muted">Erreur : ${esc(e.message)}</p>`; return; }
    if (!cg.books.length) { res.innerHTML = `<p class="muted">Aucun livre trouvé pour « ${esc(nm)} ». Essaie l'orthographe exacte du titre.</p>`; return; }
    res.innerHTML = `<p class="muted" style="margin:10px 0 6px">${cg.books.length} livres trouvés · tu en as déjà ${cg.owned}. Coche ceux que tu possèdes :</p>
      <div style="max-height:38vh;overflow:auto;display:grid;gap:4px">${cg.books.map((b, i) => `<label class="grp-row"><input type="checkbox" data-i="${i}" ${b.owned_id ? "checked disabled" : ""}><span class="grp-t">${esc(b.title)}</span><small class="muted">${b.owned_id ? "✓ possédé" : b.wish_id ? "envie" : esc(b.year || "")}</small></label>`).join("")}</div>
      <div class="btns" style="margin-top:10px"><button class="btn primary" id="c-ok">✓ Créer la série</button></div>`;
    $("#c-ok", res).onclick = async () => {
      const own = new Set($$("input[data-i]:checked:not(:disabled)", res).map((i) => +i.dataset.i));
      const books = cg.books.filter((b, i) => !b.owned_id && !b.wish_id).map((b) => ({ ...b, status: cg.books.indexOf(b) >= 0 && own.has(cg.books.indexOf(b)) ? "owned" : "wishlist" }));
      const r = await api("/api/series/create", { method: "POST", body: { name: nm, category: "livre_enfant", books } });
      toast(`✓ Série « ${nm} » : ${r.created} fiche${r.created > 1 ? "s" : ""} créée${r.created > 1 ? "s" : ""}`); closeSheet(); onDone && onDone();
    };
  };
  $("#g-x", sh).onclick = () => closeSheet();
  $("#g-ok", sh).onclick = async () => {
    const name = $("#g-name", sh).value.trim();
    if (!sel.size) return toast("Coche au moins un livre");
    if (!name) return toast("Donne un nom à la série");
    await api("/api/series/assign", { method: "POST", body: JSON.stringify({ ids: [...sel], series: name }) });
    toast(`✓ ${sel.size} livre${sel.size > 1 ? "s" : ""} rattaché${sel.size > 1 ? "s" : ""} à « ${name} »`);
    closeSheet(); onDone && onDone();
  };
}
export { groupSheet };
