// Komga : accueil numérique, fiches série (papier + numérique), liseuse intégrée
import { ambient } from "./ambient.js";
import { nextBook, shelfHTML } from "./bilan.js";
import { saved, has } from "./offline.js";
import { $, $$, S, api, esc, eur, toast, sheet, closeSheet, ic, cat, condShort, condLabel, linksHTML, quickLinks, imgOr, view, fakeCover, debounce, readMenu, setRead, popover } from "./core.js";
import { openItemSheet, fixSheet } from "./item.js";

const kState = { lib: "", search: "" };

function seriesBook(s, i = 0) {
  const tags = [];
  if (s.books && s.read >= s.books) tags.push(`<span class="tag done">${ic("check")}Lu</span>`);
  if (s.physical) tags.push(`<span class="tag serie" title="${s.physical} en papier">${ic("read")}${s.physical}</span>`);
  const prog = s.books ? (s.read / s.books) * 100 : 0;
  return `<div class="book" tabindex="0" role="button" data-ks="${s.id}"><div class="bc">${imgOr(s.thumb, s.title)}
    ${tags.length ? `<div class="tags">${tags.join("")}</div>` : ""}${prog ? `<div class="pg"><i style="width:${prog}%"></i></div>` : ""}</div>
    <div class="cap"><b>${esc(s.title)}</b><span>${s.read && s.read < s.books ? `${s.read} lu${s.read > 1 ? "s" : ""} sur ${s.books}` : `${s.books} tome${s.books > 1 ? "s" : ""}`}</span></div></div>`;
}
const readingBook = (b, i) => `<div class="book" tabindex="0" role="button" data-read="${b.id}"><div class="bc">${imgOr(b.thumb, b.title)}<div class="pg"><i style="width:${b.progress}%"></i></div></div><button class="b-more" data-i="${i}" aria-label="Gérer cette lecture" title="Gérer cette lecture">${ic("more")}</button>
  <div class="cap"><b>${esc(b.series_title || b.title)}</b><span>Tome ${esc(b.number || "?")}, page ${b.page} sur ${b.pages}</span></div></div>`;

export function komgaSetupHTML(st) {
  if (st?.configured && !st.ok) return `<div class="panel"><h3>Komga ne répond pas</h3><p class="muted">Erreur : <code>${esc(st.error || "?")}</code></p><a class="btn" href="#/reglages">Vérifier les réglages</a></div>`;
  return `<div class="empty"><div class="e">${ic("server")}</div><h3>Relie ton serveur Komga</h3>Tes mangas, BD et livres numériques apparaîtront ici, à côté de tes tomes papier,<br>et tu pourras les lire directement dans CollecMaison.<br><br><a class="btn primary" href="#/reglages">Configurer Komga</a></div>`;
}

export async function renderKomgaHome(box, { search = "" } = {}) {
  box.innerHTML = `<div class="spinner"></div>`;
  const [home, marks] = await Promise.all([api("/api/komga/home"), api("/api/reading-marks").catch(() => ({}))]);
  const st = home.status;
  if (!st.ok) { box.innerHTML = komgaSetupHTML(st); return; }
  const libs = st.libraries || [];
  if (search) kState.search = search;
  box.innerHTML = `<div class="chips" id="klibs"><button class="chip ${!kState.lib && !kState.search ? "on" : ""}" data-v="">Accueil</button>${libs.map((l) => `<button class="chip ${kState.lib === l.id ? "on" : ""}" data-v="${l.id}">${esc(l.name)}</button>`).join("")}</div><div id="kb"></div>`;
  const kb = $("#kb", box);
  kb.onclick = (e) => {
    const mb = e.target.closest(".b-more"); if (mb) return readMenu(mb, home.in_progress[+mb.dataset.i], () => renderKomgaHome(box));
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
  if (home.in_progress?.length) html += shelf("Continuer la lecture", home.in_progress.map(readingBook).join(""), "reading");
  const ml = Object.entries(marks || {}).flatMap(([id, m]) => m.pages.map((p) => ({ id, p, ...m })));
  if (ml.length) html += `<section class="k-marks"><h2>Marque-pages</h2><div class="chips">${ml.slice(0, 30).map((m) => `<a class="chip" href="#/lire/${esc(m.id)}/${m.p}">${ic("mark")} ${esc(m.title)}, tome ${esc(m.number || "?")}, page ${m.p}</a>`).join("")}</div></section>`;
  html += `<div id="k-next"></div>`;
  if (home.latest?.length) html += shelf("Ajouts récents", home.latest.map(seriesBook).join(""));
  kb.innerHTML = html + libs.map((l) => `<div data-lib="${l.id}"></div>`).join("");
  api("/api/reading-next").then((r) => { const el = $("#k-next", kb); if (el && r.next.length) { el.innerHTML = shelfHTML("Que lire ensuite", r.next.map(nextBook).join("")); $$("[data-go]", el).forEach((x) => (x.onclick = (e) => { e.stopPropagation(); location.hash = x.dataset.go; })); } }).catch(() => {});
  for (const l of libs) {
    try {
      const r = await api(`/api/komga/series?${new URLSearchParams({ library_id: l.id, size: 24 })}`);
      const el = $(`[data-lib="${l.id}"]`, kb); if (!el || !r.items.length) continue;
      el.innerHTML = shelf(`${esc(l.name)}`, r.items.map(seriesBook).join(""), "", `<a href="#" data-golib="${l.id}">Tout voir (${r.total})</a>`);
      $("[data-golib]", el).onclick = (e) => { e.preventDefault(); kState.lib = l.id; renderKomgaHome(box); };
    } catch (e) {}
  }
}

export async function viewLecture() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Lire</h1><div class="sub">Ta bibliothèque numérique Komga</div></div><div class="row k-links"><a class="btn" href="#/bilan">${ic("chart")} Mes lectures</a><a class="btn" href="#/telecharges" title="Tomes à lire sans réseau">${ic("download")} Sur cet appareil${saved().length ? ` <b>${saved().length}</b>` : ""}</a></div></div>
    <form class="toolbar" id="kf"><div class="search">${ic("search")}<input class="input" id="kq" type="search" placeholder="Chercher une série…" value="${esc(kState.search)}"></div></form><div id="kbox"></div>`;
  $("#kf").onsubmit = (e) => { e.preventDefault(); kState.search = $("#kq").value.trim(); renderKomgaHome($("#kbox")); };
  $("#kq").oninput = debounce((e) => { const q = e.target.value.trim(); if (q === kState.search || q.length === 1) return; kState.search = q; renderKomgaHome($("#kbox")); }, 280);
  await renderKomgaHome($("#kbox"));
}

// ------------------------------------------------------------ fiche série

export async function viewSerie(source, a, b) {
  const v = view();
  v.innerHTML = `<div class="spinner"></div>`;
  let d;
  try { d = source === "komga" ? await api(`/api/komga/series/${a}`) : await api(`/api/biblio/group?${new URLSearchParams({ category: a, key: decodeURIComponent(b) })}`); }
  catch (e) { v.innerHTML = `<div class="empty"><div class="e">${ic("search")}</div><h3>Série introuvable</h3>${esc(e.message)}</div>`; return; }
  const k = d.komga, chapters = d.komga_kind === "chapters", category = d.category || "manga";
  const cover = d.cover || k?.thumb || "";
  const unit = chapters ? "chapitre" : "tome";
  const kItems = chapters ? d.chapters : d.tomes.filter((t) => t.komga).map((t) => t.komga);
  const next = kItems.find((x) => !x.completed && x.page > 0) || kItems.find((x) => !x.completed);
  const owned = d.tomes.filter((t) => t.physical.length);
  const missing = d.missing_physical || [];
  const wished = new Set((d.wished || []).map(String));
  const last = d.last_known || 0;
  const pct = last ? Math.round((d.physical_count / last) * 100) : 0;
  const unnum = source !== "komga" && !last && ["livre_enfant", "livre_bebe", "livre", "bd"].includes(category) && d.tomes.every((t) => t.number === "?");
  let cg = null;
  const syncCg = () => { cg = unnum && sx.cat?.name === d.title ? sx.cat : null; };
  syncCg();
  if (unnum && !cg && sx.catLoading !== d.title) {
    sx.catLoading = d.title;
    api(`/api/series/catalog?${new URLSearchParams({ name: d.title, author: d.authors || "" })}`).then((r) => { sx.cat = r; sx.catLoading = ""; draw(); }).catch(() => { sx.cat = { name: d.title, books: [], owned: 0, missing: 0 }; sx.catLoading = ""; draw(); });
  }
  if (!["owned", "missing", "digital", "catalog"].includes(sx.tab) || (sx.tab === "digital" && !k) || (sx.tab === "owned" && !owned.length && k)) sx.tab = owned.length ? "owned" : k ? "digital" : "missing";
  const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
  const stat = (n, l, cls = "") => `<div class="sx-stat ${cls}"><b>${n}</b><span>${l}</span></div>`;

  const tile = (t, kind) => {
    const p = t.physical?.[0];
    const ghost = kind === "missing";
    const img = p?.cover || t.komga?.thumb || (ghost ? `/api/cover/img?${new URLSearchParams({ series: d.title, vol: t.number, publisher: d.publisher || "", category })}` : "");
    const qty = (t.physical || []).reduce((n, x) => n + (x.quantity || 1), 0);
    return `<button class="sx-tome ${ghost ? "ghost" : ""} ${wished.has(String(t.number)) ? "wished" : ""}" data-n="${esc(t.number)}">
      <span class="sx-cv">${ghost ? `<span class="sx-ph">${esc(t.number)}</span>` : fakeCover(`${d.title} — Tome ${t.number}`)}${img ? `<img src="${esc(img)}" loading="lazy" alt="" onerror="this.remove()">` : ""}
        ${t.komga?.progress && !t.komga.completed ? `<i class="sx-pg" style="--p:${t.komga.progress}%"></i>` : ""}</span>
      <span class="sx-tl"><b>${t.number === "?" ? esc(p?.title || "Livre") : `Tome ${esc(t.number)}`}</b>${ghost ? (wished.has(String(t.number)) ? `<em class="w">envie</em>` : `<em>manquant</em>`)
        : `${p ? `<em class="c-${esc(p.condition || "x")}">${esc(condShort(p.condition) || "papier")}${qty > 1 ? ` ×${qty}` : ""}</em>` : ""}${t.komga ? (t.komga.completed ? `<em class="dg">${ic("check")} Lu</em>` : p ? `<em class="kk" title="Aussi sur Komga">${ic("server")}</em>` : `<em class="dg">À lire</em>`) : ""}`}</span></button>`;
  };

  const draw = () => {
    syncCg();
    const tabs = [["owned", "Ma collection", owned.length], unnum ? ["catalog", "Livres manquants", cg ? cg.missing : "…"] : null, !unnum ? ["missing", "Manquants", missing.length] : null, k ? ["digital", chapters ? "Chapitres numériques" : "Numérique", d.komga_count] : null].filter(Boolean);
    let body = "";
    if (sx.tab === "owned") {
      body = owned.length ? `<div class="sx-grid">${owned.map((t) => tile(t, "owned")).join("")}</div>`
        : `<div class="sx-empty">Aucun ${unit} papier pour l'instant.<br><button class="btn primary" id="s-add2">${ic("plus")} Ajouter un tome</button></div>`;
    } else if (sx.tab === "catalog") {
      body = !cg ? `<div class="spinner"></div><p class="muted" style="text-align:center">Recherche de tous les livres de la série…</p>`
        : !cg.books.length ? `<div class="sx-empty">Je n'ai pas trouvé le catalogue de cette série sur internet.<br><button class="btn" id="c-retry">${ic("refresh")} Réessayer</button></div>`
        : `<div class="sx-note"><div><b>${cg.missing} livre${cg.missing > 1 ? "s" : ""} à trouver</b> sur ${cg.books.length} référencés · tu en as ${cg.owned}</div>
            <div class="sx-hint">Catalogue d'après Google Books / Open Library : quelques éditions ou rééditions peuvent apparaître en double.</div></div>
          <div class="sx-grid">${cg.books.map((b, i) => [b, i]).sort((x, y) => (!!x[0].owned_id) - (!!y[0].owned_id)).map(([b, i]) => `<button class="sx-tome ${b.owned_id ? "" : "ghost"} ${b.wish_id ? "wished" : ""}" data-ci="${i}">
            <span class="sx-cv">${fakeCover(b.title)}${b.cover_url ? `<img src="${esc(b.cover_url)}" loading="lazy" alt="" onerror="this.remove()">` : ""}</span>
            <span class="sx-tl"><b>${esc(b.title)}</b>${b.owned_id ? `<em class="c-bon">✓ possédé</em>` : b.wish_id ? `<em class="w">envie</em>` : `<em>manquant</em>`}</span></button>`).join("")}</div>`;
    } else if (sx.tab === "missing") {
      body = missing.length ? `<div class="sx-note"><div><b>${plural(missing.length, "tome")} à trouver</b>${d.volumes_total ? ` sur ${d.volumes_total} parus${d.total_source === "estimated" ? " (dernier tome trouvé en librairie)" : ""}` : last ? ` jusqu'au tome ${last}` : ""}</div>
            <div class="sx-ranges">${esc(d.missing_ranges)}</div>
            ${!d.volumes_total ? `<div class="sx-hint">Le nombre de tomes parus n'est pas connu : indique-le dans la fiche d'un tome (« Nb de tomes de la série ») pour voir tous les manquants.</div>` : ""}</div>
          <div class="sx-grid">${missing.map((n) => tile({ number: n, physical: [] }, "missing")).join("")}</div>`
        : `<div class="sx-empty">✓ Il ne te manque aucun tome${d.volumes_total ? ` (${d.volumes_total} parus)` : ""}.</div>`;
    } else if (chapters) {
      const pages = Math.ceil(d.chapters.length / 100);
      sx.page = Math.min(sx.page, pages - 1);
      const slice = d.chapters.slice(sx.page * 100, sx.page * 100 + 100);
      body = `${next ? `<a class="sx-continue" href="#/lire/${next.id}"><span class="sx-cc"><img src="${esc(next.thumb)}" alt="" onerror="this.remove()"></span>
            <span><small>${next.page > 0 ? "Reprendre" : "À lire ensuite"}</small><b>Chapitre ${esc(next.number)}</b><span>${esc(next.title && !/^\d+$/.test(next.title) ? next.title : "")}</span></span><span class="sx-go">${ic("play")}</span></a>` : ""}
        <div class="sx-chhead"><span>${plural(d.komga_count, "chapitre")} · ${d.komga_read} lu${d.komga_read > 1 ? "s" : ""}</span>
          <div class="sx-legend"><i class="r"></i>lu <i class="p"></i>en cours <i></i>à lire</div></div>
        ${pages > 1 ? `<div class="sx-pager">${Array.from({ length: pages }, (_, i) => `<button class="${i === sx.page ? "on" : ""}" data-p="${i}">${i * 100 + 1}–${Math.min((i + 1) * 100, d.chapters.length)}</button>`).join("")}</div>` : ""}
        <div class="sx-chgrid">${slice.map((c) => `<a href="#/lire/${c.id}" class="sx-ch ${c.completed ? "r" : c.page > 0 ? "p" : ""}" title="${esc(c.title || `Chapitre ${c.number}`)}">${esc(c.number)}</a>`).join("")}</div>`;
    } else {
      const kt = d.tomes.filter((t) => t.komga);
      body = `<div class="sx-grid">${kt.map((t) => tile(t, "digital")).join("")}</div>`;
    }
    v.innerHTML = `
      <section class="sx-hero"><div class="sx-bg" style="background-image:url('${esc(cover)}')"></div>
        <div class="sx-in">
          <div class="sx-cover">${cover ? `<img src="${esc(cover)}" alt="">` : `<span>${cat(category).icon}</span>`}</div>
          <div class="sx-meta">
            <span class="sx-back" onclick="history.length > 1 ? history.back() : (location.hash='#/biblio')">${ic("back", 'style="width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:2"')} Retour</span>
            <div class="sx-kicker">${esc([cat(category).label, d.publisher, d.status].filter(Boolean).join(" · "))}</div>
            <h1>${esc(d.title)}</h1>
            ${d.authors ? `<div class="sx-by">${esc(d.authors)}</div>` : ""}
            <div class="sx-stats">${stat(d.physical_count, `${unit === "tome" ? "tome" : "tome"}${d.physical_count > 1 ? "s" : ""} papier`)}
              ${last ? stat(missing.length, `manquant${missing.length > 1 ? "s" : ""}`, missing.length ? "warn" : "ok") : ""}
              ${k ? stat(d.komga_count, chapters ? `chapitre${d.komga_count > 1 ? "s" : ""} Komga` : `tome${d.komga_count > 1 ? "s" : ""} Komga`, "sky") : ""}
              ${d.value ? stat(eur(d.value, true), "valeur", "gold") : ""}</div>
            ${last ? `<div class="sx-prog"><i style="width:${Math.min(100, pct)}%"></i></div>
              <div class="sx-ptext">Collection papier complète à <b>${pct} %</b>${d.volumes_total ? ` · ${d.volumes_total} tomes parus${d.total_source === "estimated" ? " (estimation)" : ""}` : ` · jusqu'au tome ${last}`}</div>` : ""}
          </div></div></section>
      <div class="sx-actions">
        ${next ? `<a class="btn sky" href="#/lire/${next.id}">${ic("play")} ${next.page > 0 ? "Reprendre" : "Lire"} ${chapters ? "le chapitre" : "le tome"} ${esc(next.number)}</a>` : ""}
        ${k ? `<button class="btn" id="s-panels">${ic("panels")} Lire case par case</button>` : ""}
        <button class="btn ${k ? "" : "primary"}" id="s-add">${ic("plus")} Ajouter un tome</button>
        ${missing.length ? `<button class="btn" id="s-wish">${ic("star")} Manquants en envies</button>` : ""}
        ${cg?.missing ? `<button class="btn" id="c-wish">${ic("star")} Livres manquants en envies</button>` : ""}
        ${d.physical_count ? `<button class="btn ghost" id="s-cov">${ic("image")} Jaquettes</button>` : ""}
        ${k?.url ? `<a class="btn ghost" href="${esc(k.url)}" target="_blank" rel="noopener">Komga ${ic("ext")}</a>` : ""}${k ? `<button class="btn sq" id="s-more" aria-label="Gérer la lecture" title="Gérer la lecture">${ic("more")}</button>` : ""}</div>
      ${d.summary ? `<p class="sx-summary clamp" onclick="this.classList.toggle('clamp')">${esc(d.summary)}</p>` : ""}
      ${cg?.missing && sx.tab !== "catalog" ? `<button class="sx-alert" id="c-alert"><b>${ic("warn")} ${cg.missing} livre${cg.missing > 1 ? "s" : ""} manquant${cg.missing > 1 ? "s" : ""}</b><span>${cg.owned} possédé${cg.owned > 1 ? "s" : ""} sur ${cg.books.length} référencés</span><em>Voir</em></button>` : ""}
      ${missing.length && sx.tab !== "missing" ? `<button class="sx-alert" id="s-alert"><b>${ic("warn")} ${plural(missing.length, "tome")} manquant${missing.length > 1 ? "s" : ""}</b><span>${esc(d.missing_ranges || "")}</span><em>Voir</em></button>` : ""}
      <div class="sx-tabs">${tabs.map(([key, l, n]) => `<button data-t="${key}" class="${sx.tab === key ? "on" : ""} ${key === "missing" && n ? "sx-tab-miss" : ""}">${l}<span>${n}</span></button>`).join("")}</div>
      <div class="sx-body">${body}</div>`;
    ambient($(".sx-hero", v), cover);
    const ca = $("#c-alert", v); if (ca) ca.onclick = () => { sx.tab = "catalog"; draw(); };
    const cr = $("#c-retry", v); if (cr) cr.onclick = () => { sx.cat = null; sx.catLoading = ""; api(`/api/series/catalog?${new URLSearchParams({ name: d.title, author: d.authors || "", refresh: 1 })}`).then((r) => { sx.cat = r; draw(); }); };
    $$(".sx-tome[data-ci]", v).forEach((el) => (el.onclick = () => catBook(d, cg.books[+el.dataset.ci], category)));
    const al = $("#s-alert", v); if (al) al.onclick = () => { sx.tab = "missing"; draw(); };
    $$(".sx-tabs button", v).forEach((bt) => (bt.onclick = () => { sx.tab = bt.dataset.t; draw(); }));
    $$(".sx-pager button", v).forEach((bt) => (bt.onclick = () => { sx.page = +bt.dataset.p; draw(); }));
    $$(".sx-tome", v).forEach((el) => (el.onclick = () => { const t = d.tomes.find((x) => x.number === el.dataset.n) || { number: el.dataset.n, physical: [], komga: null }; tomeSheet(d, t); }));
    const sp = $("#s-panels"); if (sp) sp.onclick = () => {
      const go = () => (location.hash = `#/lire/${(next || kItems[0]).id}`);
      api("/api/reading-prefs").then((P) => api("/api/reading-prefs", { method: "PUT", body: { scope: "series", key: k.id, prefs: { ...((P.series || {})[k.id] || {}), panels: true } } })).finally(go);
    };
    const again = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
    const sm = $("#s-more"); if (sm) sm.onclick = () => {
      const all = async (lu) => { if (!confirm(lu ? `Marquer toute la série « ${d.title} » comme lue dans Komga ?` : `Remettre toute la série « ${d.title} » à non lue ? Les positions de lecture seront effacées.`)) return; try { await api(`/api/komga/series/${k.id}/progress`, { method: "PUT", body: { completed: lu } }); toast(lu ? "Série marquée comme lue" : "Série marquée comme non lue"); again(); } catch (e) { toast(e.message); } };
      const todo = kItems.filter((x) => !x.completed && !has(x.id)).slice(0, chapters ? 10 : 3);
      popover(sm, [todo.length && { icon: "download", label: todo.length > 1 ? `Télécharger les ${todo.length} prochains ${unit}s` : `Télécharger le ${unit} ${todo[0].number}`, on: () => S.off.download(todo.map((x) => x.id)) }, { icon: "start", label: "Relire depuis le premier", href: `#/lire/${kItems[0].id}/1` }, kItems.some((x) => !x.completed) && { icon: "check", label: "Tout marquer comme lu", on: () => all(true) }, kItems.some((x) => x.completed || x.page) && { icon: "close", label: "Tout marquer comme non lu", on: () => all(false) }]);
    };
    $("#s-add").onclick = () => addTome(d, missing[0] || "");
    const a2 = $("#s-add2"); if (a2) a2.onclick = () => addTome(d, missing[0] || "");
    const cw = $("#c-wish"); if (cw) cw.onclick = async () => {
      const bks = cg.books.filter((b) => !b.owned_id && !b.wish_id);
      if (!bks.length) return toast("Tout est déjà dans tes envies");
      if (!confirm(`Ajouter ${bks.length} livre${bks.length > 1 ? "s" : ""} manquant${bks.length > 1 ? "s" : ""} de « ${d.title} » à tes envies ?`)) return;
      const r = await api("/api/series/create", { method: "POST", body: { name: d.title, category, books: bks.map((b) => ({ ...b, status: "wishlist" })) } });
      toast(`${r.created} livre${r.created > 1 ? "s" : ""} ajouté${r.created > 1 ? "s" : ""} aux envies`); sx.cat = null; window.dispatchEvent(new HashChangeEvent("hashchange"));
    };
    const sw = $("#s-wish"); if (sw) sw.onclick = async () => {
      const vols = missing.filter((n) => !wished.has(String(n)));
      if (!vols.length) return toast("Tous les manquants sont déjà dans tes envies");
      if (!confirm(`Ajouter ${plural(vols.length, "tome")} manquant${vols.length > 1 ? "s" : ""} de « ${d.title} » à tes envies ?`)) return;
      const r = await api("/api/series/wishlist", { method: "POST", body: { title: d.title, category, publisher: d.publisher || "", authors: d.authors || "", volumes: vols } });
      toast(`${plural(r.created, "tome")} ajouté${r.created > 1 ? "s" : ""} aux envies`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    };
    const sc = $("#s-cov"); if (sc) sc.onclick = async () => {
      sc.disabled = true; sc.textContent = "Recherche…";
      await api("/api/covers/run", { method: "POST", body: { category, key: source === "papier" ? decodeURIComponent(b || "") : "", force: false } });
      const t = setInterval(async () => {
        const st = await api("/api/covers/status");
        sc.textContent = `${st.done}/${st.total}`;
        if (!st.running) { clearInterval(t); toast(`${plural(st.fixed, "jaquette")} trouvée${st.fixed > 1 ? "s" : ""}`); window.dispatchEvent(new HashChangeEvent("hashchange")); }
      }, 1500);
    };
  };
  draw();
}
const sx = { tab: "owned", page: 0, cat: null, catLoading: "" };

function catBook(d, b, category) {
  const sh = sheet(`<h2 style="margin-top:0">${esc(b.title)}</h2><p class="muted" style="margin-top:-6px">${esc([b.author, b.publisher, b.year].filter(Boolean).join(" · "))}</p>
    ${b.cover_url ? `<img src="${esc(b.cover_url)}" alt="" style="max-height:200px;border-radius:10px;display:block;margin:0 auto 12px">` : ""}
    <div class="list">${b.owned_id ? `<a class="btn block" href="#/item/${b.owned_id}">✓ Voir ma fiche</a>` : `<button class="btn primary block" id="cb-own">${ic("read")} Je l'ai</button>${b.wish_id ? `<a class="btn block" href="#/item/${b.wish_id}">${ic("star")} Déjà dans mes envies</a>` : `<button class="btn block" id="cb-wish">${ic("star")} Ajouter à mes envies</button>`}`}
      <div class="h3" style="margin-top:8px">Prix en occasion</div>${linksHTML(quickLinks(b.title, category))}</div>`);
  const add = async (status) => {
    await api("/api/series/create", { method: "POST", body: { name: d.title, category, books: [{ ...b, status }] } });
    closeSheet(); toast(status === "owned" ? "✓ Ajouté à ta collection" : "✓ Ajouté aux envies"); sx.cat = null; window.dispatchEvent(new HashChangeEvent("hashchange"));
  };
  const o = $("#cb-own", sh); if (o) o.onclick = () => add("owned");
  const w = $("#cb-wish", sh); if (w) w.onclick = () => add("wishlist");
  $$("a.btn", sh).forEach((x) => x.addEventListener("click", () => closeSheet()));
}

function addTome(d, number, status = "owned") {
  openItemSheet({ category: d.category || "manga", title: d.title, volume: number, subtitle: d.authors || "", publisher: d.publisher || "", condition: "bon", status },
    { title: status === "wishlist" ? `Envie : ${d.title} T.${number}` : `Ajouter ${d.title}${number ? ` T.${number}` : ""}`, onSaved: () => window.dispatchEvent(new HashChangeEvent("hashchange")) });
}
function tomeSheet(d, t) {
  const sh = sheet(`<h2>${esc(d.title)} — tome ${esc(t.number)}</h2>
    ${t.komga ? `<p class="muted" style="margin-top:-6px">${ic("server")} Sur Komga · ${t.komga.pages} pages${t.komga.completed ? " · ✓ lu" : t.komga.page ? ` · page ${t.komga.page}` : ""}</p>` : ""}
    <p class="muted">${t.physical.length ? `En papier : ${t.physical.map((p) => `${esc(condLabel(p.condition) || "—")}${p.value ? ` (${eur(p.value)})` : ""}`).join(", ")}` : "Tu n'as pas ce tome en papier."}</p>
    <div class="list">${t.komga ? `<a class="btn sky block" href="#/lire/${t.komga.id}">${ic("play")} ${t.komga.page && !t.komga.completed ? "Reprendre" : "Lire"} maintenant</a><div class="btns">${t.komga.page || t.komga.completed ? `<a class="btn" href="#/lire/${t.komga.id}/1">${ic("start")} Depuis le début</a>` : ""}<button class="btn" id="t-off">${has(t.komga.id) ? `${ic("trash")} Retirer de l'appareil` : `${ic("download")} Télécharger`}</button><button class="btn" id="t-read">${ic(t.komga.completed ? "close" : "check")} ${t.komga.completed ? "Marquer non lu" : "Marquer lu"}</button></div>` : ""}
      ${t.physical.map((p) => `<a class="btn block" href="#/item/${p.id}">Ma fiche papier (${esc(condShort(p.condition) || "—")})</a><button class="btn block t-fix" data-id="${p.id}">${ic("fix")} Corriger titre / jaquette de ce tome</button>`).join("")}
      <button class="btn block" id="t-add">${ic("plus")} ${t.physical.length ? "Ajouter un autre exemplaire" : "Je l'ai en papier"}</button>
      ${!t.physical.length && !(t.wish || []).length ? `<button class="btn block" id="t-wish">${ic("star")} Ajouter à mes envies</button>` : ""}
      ${(t.wish || []).map((w) => `<a class="btn block" href="#/item/${w.id}">${ic("star")} Dans mes envies</a>`).join("")}
      <div class="h3" style="margin-top:8px">Prix en occasion</div>${linksHTML(quickLinks(`${d.title} tome ${t.number}`, d.category))}</div>`);
  const tf = $("#t-off", sh); if (tf) tf.onclick = () => { closeSheet(); has(t.komga.id) ? S.off.remove(t.komga.id).then(() => toast("Supprimé de cet appareil")) : S.off.download([t.komga.id]); };
  const tr = $("#t-read", sh); if (tr) tr.onclick = () => { closeSheet(); setRead({ ...t.komga, series_title: d.title }, t.komga.completed ? "non" : "lu", () => window.dispatchEvent(new HashChangeEvent("hashchange"))); };
  $("#t-add", sh).onclick = () => addTome(d, t.number);
  $$(".t-fix", sh).forEach((bt) => (bt.onclick = async () => { const it = await api(`/api/items/${bt.dataset.id}`); closeSheet(true); fixSheet(it, () => window.dispatchEvent(new HashChangeEvent("hashchange"))); }));
  const w = $("#t-wish", sh); if (w) w.onclick = () => addTome(d, t.number, "wishlist");
  $$("a.btn", sh).forEach((x) => x.addEventListener("click", () => closeSheet()));
}
