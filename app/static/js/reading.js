// Komga : accueil numérique, fiches série (papier + numérique), liseuse intégrée
import { $, $$, S, api, esc, eur, toast, sheet, closeSheet, ic, cat, condShort, condLabel, linksHTML, quickLinks, imgOr, view } from "./core.js";
import { openItemSheet } from "./item.js";

const kState = { lib: "", search: "" };

function seriesBook(s, i = 0) {
  const tags = [];
  if (s.books && s.read >= s.books) tags.push(`<span class="tag done">✓ lu</span>`);
  else if (s.read) tags.push(`<span class="tag digital">lu ${s.read}/${s.books}</span>`);
  if (s.physical) tags.push(`<span class="tag paper">📖 ${s.physical}</span>`);
  const prog = s.books ? (s.read / s.books) * 100 : 0;
  return `<div class="book" data-ks="${s.id}" style="animation:rise .4s var(--ease) ${Math.min(i, 14) * 30}ms both"><div class="bc">${imgOr(s.thumb, s.title)}
    ${tags.length ? `<div class="tags">${tags.join("")}</div>` : ""}${prog ? `<div class="pg"><i style="width:${prog}%"></i></div>` : ""}</div>
    <div class="cap">${esc(s.title)}<span>${s.books} tome${s.books > 1 ? "s" : ""}</span></div></div>`;
}
const readingBook = (b, i) => `<div class="book" data-read="${b.id}" style="animation:rise .4s var(--ease) ${i * 30}ms both"><div class="bc">${imgOr(b.thumb, b.title)}<div class="pg"><i style="width:${b.progress}%"></i></div></div>
  <div class="cap">${esc(b.series_title || b.title)}<span>Tome ${esc(b.number || "?")} · ${b.progress} %</span></div></div>`;

export function komgaSetupHTML(st) {
  if (st?.configured && !st.ok) return `<div class="panel"><h3>Komga ne répond pas</h3><p class="muted">Erreur : <code>${esc(st.error || "?")}</code></p><a class="btn" href="#/reglages">Vérifier les réglages</a></div>`;
  return `<div class="empty"><div class="e">💾</div><h3>Relie ton serveur Komga</h3>Tes mangas, BD et livres numériques apparaîtront ici, à côté de tes tomes papier,<br>et tu pourras les lire directement dans CollecMaison.<br><br><a class="btn primary" href="#/reglages">Configurer Komga</a></div>`;
}

export async function renderKomgaHome(box, { search = "" } = {}) {
  box.innerHTML = `<div class="spinner"></div>`;
  const home = await api("/api/komga/home");
  const st = home.status;
  if (!st.ok) { box.innerHTML = komgaSetupHTML(st); return; }
  const libs = st.libraries || [];
  if (search) kState.search = search;
  box.innerHTML = `<div class="chips" id="klibs"><span class="chip ${!kState.lib && !kState.search ? "on" : ""}" data-v="">Accueil</span>${libs.map((l) => `<span class="chip ${kState.lib === l.id ? "on" : ""}" data-v="${l.id}">${esc(l.name)}</span>`).join("")}</div><div id="kb"></div>`;
  const kb = $("#kb", box);
  kb.onclick = (e) => {
    const b = e.target.closest(".book"); if (!b) return;
    if (b.dataset.ks) location.hash = `#/kserie/${b.dataset.ks}`;
    if (b.dataset.read) location.hash = `#/lire/${b.dataset.read}`;
  };
  $("#klibs", box).onclick = (e) => { const ch = e.target.closest(".chip"); if (!ch) return; kState.lib = ch.dataset.v; kState.search = ""; renderKomgaHome(box); };
  const grid = async (params, title) => {
    kb.innerHTML = `<div class="spinner"></div>`;
    let page = 0, items = [];
    const more = async () => {
      const r = await api(`/api/komga/series?${new URLSearchParams({ ...params, page, size: 60 })}`);
      items = items.concat(r.items); page++;
      kb.innerHTML = `<div class="summary-bar"><span>${esc(title)} · <b>${r.total}</b> série${r.total > 1 ? "s" : ""}</span></div><div class="gallery">${items.map(seriesBook).join("")}</div>
        ${r.last ? "" : `<div style="text-align:center;margin:22px"><button class="btn" id="kmore">Voir plus</button></div>`}`;
      const km = $("#kmore", kb); if (km) km.onclick = more;
    };
    await more();
  };
  if (kState.search) return grid({ search: kState.search, library_id: kState.lib }, `« ${kState.search} »`);
  if (kState.lib) return grid({ library_id: kState.lib }, libs.find((l) => l.id === kState.lib)?.name || "");
  const shelf = (title, inner, cls = "", link = "") => `<section class="shelf"><div class="shelf-head"><h2>${title}</h2>${link}</div><div class="shelf-row ${cls}">${inner}</div><div class="wood"></div></section>`;
  let html = "";
  if (home.in_progress?.length) html += shelf("📖 Continuer la lecture", home.in_progress.map(readingBook).join(""), "reading");
  if (home.latest?.length) html += shelf("🆕 Ajouts récents", home.latest.map(seriesBook).join(""));
  kb.innerHTML = html + libs.map((l) => `<div data-lib="${l.id}"></div>`).join("");
  for (const l of libs) {
    try {
      const r = await api(`/api/komga/series?${new URLSearchParams({ library_id: l.id, size: 24 })}`);
      const el = $(`[data-lib="${l.id}"]`, kb); if (!el || !r.items.length) continue;
      el.innerHTML = shelf(`💾 ${esc(l.name)}`, r.items.map(seriesBook).join(""), "", `<a href="#" data-golib="${l.id}">Tout voir (${r.total}) →</a>`);
      $("[data-golib]", el).onclick = (e) => { e.preventDefault(); kState.lib = l.id; renderKomgaHome(box); };
    } catch (e) {}
  }
}

export async function viewLecture() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Lecture</h1><div class="sub">Ta bibliothèque numérique Komga</div></div></div>
    <form class="toolbar" id="kf"><div class="search">${ic("search")}<input class="input" id="kq" type="search" placeholder="Chercher une série…" value="${esc(kState.search)}"></div></form><div id="kbox"></div>`;
  $("#kf").onsubmit = (e) => { e.preventDefault(); kState.search = $("#kq").value.trim(); renderKomgaHome($("#kbox")); };
  await renderKomgaHome($("#kbox"));
}

// ------------------------------------------------------------ fiche série
const sf = { v: "all" };
export async function viewSerie(source, a, b) {
  const v = view();
  v.innerHTML = `<div class="spinner"></div>`;
  let d;
  try { d = source === "komga" ? await api(`/api/komga/series/${a}`) : await api(`/api/biblio/group?${new URLSearchParams({ category: a, key: decodeURIComponent(b) })}`); }
  catch (e) { v.innerHTML = `<div class="empty"><div class="e">🤷</div><h3>Série introuvable</h3>${esc(e.message)}</div>`; return; }
  const k = d.komga, cover = d.cover || k?.thumb || "";
  const readN = d.tomes.filter((t) => t.komga?.completed).length;
  const next = d.tomes.find((t) => t.komga && !t.komga.completed && t.komga.page > 0) || d.tomes.find((t) => t.komga && !t.komga.completed);
  const category = d.category || "manga";
  const draw = () => {
    const miss = d.missing_physical.filter((n) => !d.tomes.some((t) => t.number === n));
    let tomes = d.tomes.concat(miss.map((n) => ({ number: n, physical: [], komga: null, ghost: true }))).sort((x, y) => (parseFloat(x.number) || 9999) - (parseFloat(y.number) || 9999));
    if (sf.v === "paper") tomes = tomes.filter((t) => t.physical.length);
    if (sf.v === "digital") tomes = tomes.filter((t) => t.komga && !t.physical.length);
    if (sf.v === "missing") tomes = tomes.filter((t) => !t.physical.length);
    const nMiss = d.tomes.filter((t) => !t.physical.length).length + miss.length;
    v.innerHTML = `
      <div class="hero"><div class="blur" style="background-image:url('${esc(cover)}')"></div>
        <div class="in"><div class="cover3d"><div class="cv">${cover ? `<img src="${esc(cover)}">` : cat(category).icon}<div class="shine"></div></div></div>
          <div><span class="back" onclick="history.length > 1 ? history.back() : (location.hash='#/biblio')">${ic("back", 'style="width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2"')} Retour</span>
            <h1>${esc(d.title)}</h1><div class="by">${esc([d.authors, d.publisher].filter(Boolean).join(" · "))}</div>
            <div class="pills"><span class="pill2 paper">📖 ${d.physical_count} en papier</span>
              ${k ? `<span class="pill2 digital">💾 ${d.komga_count} sur Komga</span><span class="pill2 done">✓ lu ${readN}/${d.komga_count}</span>` : ""}
              ${d.value ? `<span class="pill2">💶 ${eur(d.value)}</span>` : ""}</div></div></div></div>
      <div class="btns" style="margin-bottom:16px">
        ${k ? `<button class="btn sky" id="s-read">▶ ${next ? `${next.komga.page > 0 ? "Reprendre" : "Lire"} le tome ${esc(next.number)}` : "Relire le tome 1"}</button>` : ""}
        ${k?.url ? `<a class="btn" href="${esc(k.url)}" target="_blank" rel="noopener">Ouvrir dans Komga ↗</a>` : ""}
        <button class="btn ${k ? "" : "primary"}" id="s-add">➕ Ajouter un tome papier</button></div>
      ${d.summary ? `<div class="panel"><div class="resume clamp" onclick="this.classList.toggle('clamp')">${esc(d.summary)}</div></div>` : ""}
      <div class="chips" id="sfil">${[["all", `Tous (${d.tomes.length + miss.length})`], ["paper", `📖 Papier (${d.physical_count})`], k ? ["digital", "💾 Seulement Komga"] : null, ["missing", `Manquants en papier (${nMiss})`]].filter(Boolean)
        .map(([val, l]) => `<span class="chip ${sf.v === val ? "on" : ""}" data-v="${val}">${l}</span>`).join("")}</div>
      <div class="tomes" id="tomes">${tomes.map((t, i) => {
        const p = t.physical[0], img = p?.cover || t.komga?.thumb || "";
        const cls = t.ghost || (!t.physical.length && !t.komga) ? "missing" : !t.physical.length ? "only-digital" : "";
        const showImg = img && cls !== "missing";
        return `<div class="tome ${cls}" data-i="${d.tomes.indexOf(t)}" data-n="${esc(t.number)}" style="animation-delay:${Math.min(i, 30) * 14}ms">
          <div class="tc">${showImg ? `<img src="${esc(img)}" loading="lazy"><span class="num">${esc(t.number)}</span>` : `<span class="n">${esc(t.number)}</span>`}
            ${t.komga?.progress && !t.komga.completed ? `<div class="pg"><i style="width:${t.komga.progress}%"></i></div>` : ""}</div>
          <div class="marks">${t.physical.length ? `<span class="tag paper">📖 ${esc(condShort(p.condition) || "papier")}${t.physical.reduce((n, x) => n + (x.quantity || 1), 0) > 1 ? ` ×${t.physical.reduce((n, x) => n + (x.quantity || 1), 0)}` : ""}</span>` : ""}
            ${t.komga ? `<span class="tag ${t.komga.completed ? "done" : "digital"}">${t.komga.completed ? "✓ lu" : "💾"}</span>` : ""}${!t.physical.length && !t.komga ? `<span class="tag faint">manquant</span>` : ""}</div></div>`;
      }).join("")}</div>`;
    $("#sfil").onclick = (e) => { const ch = e.target.closest(".chip"); if (!ch) return; sf.v = ch.dataset.v; draw(); };
    const sr = $("#s-read"); if (sr) sr.onclick = () => (location.hash = `#/lire/${(next || d.tomes.find((t) => t.komga)).komga.id}`);
    $("#s-add").onclick = () => addTome(d, d.missing_physical[0] || "");
    $("#tomes").onclick = (e) => { const el = e.target.closest(".tome"); if (!el) return; tomeSheet(d, d.tomes[+el.dataset.i] || { number: el.dataset.n, physical: [], komga: null }); };
  };
  draw();
}

function addTome(d, number, status = "owned") {
  openItemSheet({ category: d.category || "manga", title: d.title, volume: number, subtitle: d.authors || "", publisher: d.publisher || "", condition: "bon", status },
    { title: status === "wishlist" ? `Envie : ${d.title} T.${number}` : `Ajouter ${d.title}${number ? ` T.${number}` : ""}`, onSaved: () => window.dispatchEvent(new HashChangeEvent("hashchange")) });
}
function tomeSheet(d, t) {
  const sh = sheet(`<h2>${esc(d.title)} — tome ${esc(t.number)}</h2>
    ${t.komga ? `<p class="muted" style="margin-top:-6px">💾 Sur Komga · ${t.komga.pages} pages${t.komga.completed ? " · ✓ lu" : t.komga.page ? ` · page ${t.komga.page}` : ""}</p>` : ""}
    <p class="muted">${t.physical.length ? `📖 En papier : ${t.physical.map((p) => `${esc(condLabel(p.condition) || "—")}${p.value ? ` (${eur(p.value)})` : ""}`).join(", ")}` : "Tu n'as pas ce tome en papier."}</p>
    <div class="list">${t.komga ? `<a class="btn sky block" href="#/lire/${t.komga.id}">▶ ${t.komga.page && !t.komga.completed ? "Reprendre" : "Lire"} maintenant</a>` : ""}
      ${t.physical.map((p) => `<a class="btn block" href="#/item/${p.id}">Ma fiche papier (${esc(condShort(p.condition) || "—")})</a>`).join("")}
      <button class="btn block" id="t-add">➕ ${t.physical.length ? "Ajouter un autre exemplaire" : "Je l'ai en papier"}</button>
      ${!t.physical.length ? `<button class="btn block" id="t-wish">✨ Ajouter à mes envies</button>` : ""}
      <div class="h3" style="margin-top:8px">Prix en occasion</div>${linksHTML(quickLinks(`${d.title} tome ${t.number}`, d.category))}</div>`);
  $("#t-add", sh).onclick = () => addTome(d, t.number);
  const w = $("#t-wish", sh); if (w) w.onclick = () => addTome(d, t.number, "wishlist");
  $$("a.btn", sh).forEach((x) => x.addEventListener("click", () => closeSheet()));
}

// ------------------------------------------------------------ liseuse
const RP = (() => { try { return JSON.parse(localStorage.getItem("cm.reader") || "{}"); } catch (e) { return {}; } })();
const saveRP = () => { try { localStorage.setItem("cm.reader", JSON.stringify(RP)); } catch (e) {} };
let readerCleanup = null;
export function leaveReader() { if (readerCleanup) { readerCleanup(); readerCleanup = null; } }

export async function viewReader(bookId) {
  leaveReader();
  document.body.classList.add("reading");
  const v = view();
  v.innerHTML = `<div class="reader"><div class="spinner" style="margin-top:40vh"></div></div>`;
  let b;
  try { b = await api(`/api/komga/books/${bookId}`); }
  catch (e) { v.innerHTML = `<div class="reader"><div class="endcard"><div><h2>Impossible d'ouvrir ce tome</h2><p>${esc(e.message)}</p><button class="btn" onclick="history.back()">Retour</button></div></div></div>`; return; }
  const total = b.pages || b.pages_info.length;
  const dirAuto = /RIGHT_TO_LEFT/.test(b.reading_direction || "") ? "rtl" : /WEBTOON|VERTICAL/.test(b.reading_direction || "") ? "webtoon" : "ltr";
  let mode = RP[b.series_id] || dirAuto;
  let fit = RP.fit || "screen";
  let page = b.completed || !b.page ? 1 : Math.min(b.page, total);
  let uiOn = true, saveT, ended = false;
  const url = (n) => `/api/komga/books/${bookId}/pages/${n}`;
  const R = $(".reader", v);
  const modeLabel = () => ({ ltr: "Gauche → droite", rtl: "Manga (droite → gauche)", webtoon: "Défilement vertical" }[mode]);
  R.innerHTML = `
    <div class="stage" id="stage"></div><div class="scroll hidden" id="scroll"></div>
    <div class="zone l" data-z="l"></div><div class="zone c" data-z="c"></div><div class="zone r" data-z="r"></div>
    <div class="ui top"><button class="ibtn" id="r-back">${ic("back", 'style="width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2"')}</button>
      <div class="ttl"><b>${esc(b.series_title || b.title)}</b><span>Tome ${esc(b.number || "?")}${b.title && b.title !== b.series_title && !/^(tome|vol(ume)?|t\.?)\s*[\d.]+$/i.test(b.title) ? ` · ${esc(b.title)}` : ""}</span></div>
      <button class="ibtn" id="r-fit" title="Ajuster">⤢</button><button class="ibtn" id="r-mode" title="Sens de lecture">⇄</button></div>
    <div class="ui bot"><div class="pgline"><span id="r-pg"></span><span id="r-mode-l">${modeLabel()}</span></div><input type="range" min="1" max="${total}" value="${page}" id="r-range"></div>`;
  const stage = $("#stage", R), scroll = $("#scroll", R);
  const save = (n) => {
    clearTimeout(saveT);
    saveT = setTimeout(() => api(`/api/komga/books/${bookId}/progress`, { method: "POST", body: { page: n, completed: n >= total } }).catch(() => {}), 900);
  };
  const preload = (n) => { for (let i = 1; i <= 3; i++) if (n + i <= total) new Image().src = url(n + i); };
  const setUi = (on) => { uiOn = on; R.classList.toggle("ui-off", !on); };
  const label = () => { $("#r-pg", R).textContent = `${page} / ${total}`; $("#r-range", R).value = page; };
  const endCard = () => {
    ended = true;
    save(total);
    const ec = document.createElement("div"); ec.className = "endcard";
    ec.innerHTML = `<div><div style="font-size:46px">🎉</div><h2>Tome ${esc(b.number || "")} terminé</h2><p class="muted">${esc(b.series_title || "")}</p><div class="btns" style="justify-content:center;margin-top:16px">
      ${b.next ? `<a class="btn primary" href="#/lire/${b.next.id}">Tome suivant ${b.next.number ? `(${esc(b.next.number)})` : ""} →</a>` : ""}
      <a class="btn" href="#/kserie/${b.series_id}">Voir la série</a><button class="btn ghost" id="ec-stay">Rester</button></div></div>`;
    R.append(ec);
    $("#ec-stay", ec).onclick = () => { ec.remove(); ended = false; };
  };
  const show = (n, dir = 0) => {
    if (n > total) return endCard();
    if (n < 1) { if (b.previous) location.hash = `#/lire/${b.previous.id}`; return; }
    page = n;
    const img = new Image(); img.src = url(n); img.alt = "";
    img.style.opacity = "0";
    img.onload = () => { img.style.opacity = "1"; };
    stage.innerHTML = ""; stage.append(img);
    label(); save(n); preload(n);
  };
  const renderMode = () => {
    stage.classList.toggle("fitw", fit === "width");
    $("#r-mode-l", R).textContent = modeLabel();
    if (mode === "webtoon") {
      stage.classList.add("hidden"); scroll.classList.remove("hidden"); $$(".zone", R).forEach((z) => z.classList.add("hidden"));
      scroll.innerHTML = b.pages_info.map((p) => `<img data-n="${p.n}" loading="lazy" src="${url(p.n)}" style="aspect-ratio:${p.w && p.h ? `${p.w}/${p.h}` : "2/3"}">`).join("");
      const io = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { page = +en.target.dataset.n; label(); save(page); } }), { root: scroll, threshold: 0.5 });
      $$("img", scroll).forEach((im) => io.observe(im));
      const target = $(`img[data-n="${page}"]`, scroll); if (target) setTimeout(() => target.scrollIntoView(), 50);
      scroll.onclick = () => setUi(!uiOn);
    } else {
      stage.classList.remove("hidden"); scroll.classList.add("hidden"); scroll.innerHTML = ""; $$(".zone", R).forEach((z) => z.classList.remove("hidden"));
      show(page);
    }
  };
  const step = (d) => { if (ended) return; show(page + d); };
  const zoneAct = (z) => {
    if (z === "c") return setUi(!uiOn);
    const fwd = (z === "r") !== (mode === "rtl");
    step(fwd ? 1 : -1);
  };
  $$(".zone", R).forEach((z) => (z.onclick = () => zoneAct(z.dataset.z)));
  // glisser du doigt
  let sx = null;
  R.addEventListener("pointerdown", (e) => { sx = e.clientX; }, { passive: true });
  R.addEventListener("pointerup", (e) => {
    if (sx === null || mode === "webtoon") return;
    const dx = e.clientX - sx; sx = null;
    if (Math.abs(dx) > 60) step((dx < 0) !== (mode === "rtl") ? 1 : -1);
  }, { passive: true });
  const onKey = (e) => {
    if (e.key === "Escape") return $("#r-back", R).click();
    if (mode === "webtoon") return;
    if (e.key === "ArrowRight") step(mode === "rtl" ? -1 : 1);
    if (e.key === "ArrowLeft") step(mode === "rtl" ? 1 : -1);
    if (e.key === " ") { e.preventDefault(); step(1); }
  };
  addEventListener("keydown", onKey);
  $("#r-range", R).oninput = (e) => { const n = +e.target.value; if (mode === "webtoon") { const t = $(`img[data-n="${n}"]`, scroll); t && t.scrollIntoView(); } else show(n); };
  $("#r-back", R).onclick = () => (history.length > 1 ? history.back() : (location.hash = `#/kserie/${b.series_id}`));
  $("#r-mode", R).onclick = () => { mode = { ltr: "rtl", rtl: "webtoon", webtoon: "ltr" }[mode]; RP[b.series_id] = mode; saveRP(); toast(modeLabel()); renderMode(); };
  $("#r-fit", R).onclick = () => { fit = fit === "screen" ? "width" : "screen"; RP.fit = fit; saveRP(); renderMode(); toast(fit === "width" ? "Pleine largeur" : "Page entière"); };
  setTimeout(() => setUi(false), 2200);
  renderMode();
  readerCleanup = () => { removeEventListener("keydown", onKey); document.body.classList.remove("reading"); };
}
