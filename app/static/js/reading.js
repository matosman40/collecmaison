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
              ${d.volumes_total ? `<span class="pill2">📚 ${d.volumes_total} tomes${d.status ? ` · ${esc(d.status)}` : ""}</span>` : ""}
              ${d.value ? `<span class="pill2">💶 ${eur(d.value)}</span>` : ""}</div></div></div></div>
      <div class="btns" style="margin-bottom:16px">
        ${k ? `<button class="btn sky" id="s-read">▶ ${next ? `${next.komga.page > 0 ? "Reprendre" : "Lire"} le tome ${esc(next.number)}` : "Relire le tome 1"}</button>` : ""}
        ${k ? `<button class="btn" id="s-panels">▦ Lire vignette par vignette</button>` : ""}
        ${k?.url ? `<a class="btn" href="${esc(k.url)}" target="_blank" rel="noopener">Ouvrir dans Komga ↗</a>` : ""}
        <button class="btn ${k ? "" : "primary"}" id="s-add">➕ Ajouter un tome papier</button>
        ${nMiss ? `<button class="btn" id="s-wish">✨ Manquants en envies (${nMiss})</button>` : ""}
        ${d.physical_count ? `<button class="btn" id="s-cov">🖼 Jaquettes des tomes</button>` : ""}</div>
      ${d.summary ? `<div class="panel"><div class="resume clamp" onclick="this.classList.toggle('clamp')">${esc(d.summary)}</div></div>` : ""}
      <div class="chips" id="sfil">${[["all", `Tous (${d.tomes.length + miss.length})`], ["paper", `📖 Papier (${d.physical_count})`], k ? ["digital", "💾 Seulement Komga"] : null, ["missing", `Manquants en papier (${nMiss})`]].filter(Boolean)
        .map(([val, l]) => `<span class="chip ${sf.v === val ? "on" : ""}" data-v="${val}">${l}</span>`).join("")}</div>
      <div class="tomes" id="tomes">${tomes.map((t, i) => {
        const p = t.physical[0];
        const cls = t.ghost || (!t.physical.length && !t.komga) ? "missing" : !t.physical.length ? "only-digital" : "";
        // tome qui manque : sa jaquette est cherchée sur internet (grisée)
        const ghostImg = cls === "missing" && t.number !== "?" ? `/api/cover/img?${new URLSearchParams({ series: d.title, vol: t.number, publisher: d.publisher || "", category })}` : "";
        const img = p?.cover || t.komga?.thumb || ghostImg;
        const showImg = !!img;
        return `<div class="tome ${cls}" data-i="${d.tomes.indexOf(t)}" data-n="${esc(t.number)}" style="animation-delay:${Math.min(i, 30) * 14}ms">
          <div class="tc">${showImg ? `<span class="n">${esc(t.number)}</span><img src="${esc(img)}" loading="lazy" onerror="this.remove()"><span class="num">${esc(t.number)}</span>` : `<span class="n">${esc(t.number)}</span>`}
            ${t.komga?.progress && !t.komga.completed ? `<div class="pg"><i style="width:${t.komga.progress}%"></i></div>` : ""}</div>
          <div class="marks">${t.physical.length ? `<span class="tag paper">📖 ${esc(condShort(p.condition) || "papier")}${t.physical.reduce((n, x) => n + (x.quantity || 1), 0) > 1 ? ` ×${t.physical.reduce((n, x) => n + (x.quantity || 1), 0)}` : ""}</span>` : ""}
            ${t.komga ? `<span class="tag ${t.komga.completed ? "done" : "digital"}">${t.komga.completed ? "✓ lu" : "💾"}</span>` : ""}${!t.physical.length && !t.komga ? `<span class="tag faint">manquant</span>` : ""}</div></div>`;
      }).join("")}</div>`;
    $("#sfil").onclick = (e) => { const ch = e.target.closest(".chip"); if (!ch) return; sf.v = ch.dataset.v; draw(); };
    const sr = $("#s-read"); if (sr) sr.onclick = () => (location.hash = `#/lire/${(next || d.tomes.find((t) => t.komga)).komga.id}`);
    const sp = $("#s-panels"); if (sp) sp.onclick = () => {
      const go = () => (location.hash = `#/lire/${(next || d.tomes.find((t) => t.komga)).komga.id}`);
      api("/api/reading-prefs").then((P) => api("/api/reading-prefs", { method: "PUT", body: { scope: "series", key: k.id, prefs: { ...((P.series || {})[k.id] || {}), panels: true } } })).finally(go);
    };
    $("#s-add").onclick = () => addTome(d, d.missing_physical[0] || "");
    const sw = $("#s-wish"); if (sw) sw.onclick = async () => {
      const vols = [...new Set(d.tomes.filter((t) => !t.physical.length && t.number !== "?").map((t) => t.number).concat(miss))];
      if (!confirm(`Ajouter ${vols.length} tome${vols.length > 1 ? "s" : ""} manquant${vols.length > 1 ? "s" : ""} de « ${d.title} » à tes envies ?`)) return;
      const r = await api("/api/series/wishlist", { method: "POST", body: { title: d.title, category, publisher: d.publisher || "", authors: d.authors || "", volumes: vols } });
      toast(`${r.created} tome${r.created > 1 ? "s" : ""} ajouté${r.created > 1 ? "s" : ""} aux envies`);
    };
    const sc = $("#s-cov"); if (sc) sc.onclick = async () => {
      sc.disabled = true; sc.textContent = "🖼 Recherche…";
      await api("/api/covers/run", { method: "POST", body: { category, key: source === "papier" ? decodeURIComponent(b || "") : "", force: false } });
      const t = setInterval(async () => {
        const st = await api("/api/covers/status");
        sc.textContent = `🖼 ${st.done}/${st.total}`;
        if (!st.running) { clearInterval(t); toast(`${st.fixed} jaquette${st.fixed > 1 ? "s" : ""} trouvée${st.fixed > 1 ? "s" : ""}`); window.dispatchEvent(new HashChangeEvent("hashchange")); }
      }, 1500);
    };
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
