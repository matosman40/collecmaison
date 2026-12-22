import { ic } from "./core.js";
import { renderResult } from "./scan.js";
import { verdictHTML, sheet as openSheet, closeSheet as shut, debounce } from "./core.js";
// Valeur & statistiques, envies, réglages
import { collapse, level, setLevel, spread } from "./motion.js";
import { $, $$, S, api, esc, eur, toast, cat, condLabel, coverSrc, chartSVG, view, phoneAccessHTML, bindCopy, volLabel, dressMeta } from "./core.js";
import { bookHTML, pickBook, READING } from "./library.js";

let poll;
export async function viewStats() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Valeur</h1><div class="sub">Ce que vaut ta collection aujourd'hui</div></div></div><div class="spinner"></div>`;
  const s = await api("/api/stats");
  const gain = s.value - s.spent, maxC = Math.max(1, ...s.by_category.map((c) => c.value));
  v.innerHTML = `<div class="page-head"><div><h1>Valeur</h1><div class="sub">Ce que vaut ta collection aujourd'hui</div></div></div>
    <div class="big-value"><div class="lbl">Valeur totale estimée</div><div class="n">${eur(s.value, true)}</div>
      <div class="summary-bar" style="margin:0"><span><b>${s.refs}</b> références</span><span><b>${s.qty}</b> objets</span>${s.unvalued ? `<span><b>${s.unvalued}</b> sans estimation</span>` : ""}</div>
      ${s.history.length > 1 ? chartSVG(s.history.map((h) => h.total_value), 100) : ""}</div>
    <div class="kpis">
      <div class="kpi"><div class="l">Dépensé</div><div class="v">${eur(s.spent, true)}</div></div>
      <div class="kpi"><div class="l">Plus-value latente</div><div class="v ${gain >= 0 ? "pos" : "neg"}">${gain >= 0 ? "+" : ""}${eur(gain, true)}</div></div>
      <div class="kpi"><div class="l">Ventes (${s.sold.n})</div><div class="v gold">${eur(s.sold.revenue, true)}</div></div>
      <div class="kpi"><div class="l">Bénéfice des ventes</div><div class="v ${s.sold.profit >= 0 ? "pos" : "neg"}">${eur(s.sold.profit, true)}</div></div>
      <div class="kpi"><div class="l">${ic("series")} Lecture</div><div class="v gold">${eur(s.by_category.filter((c) => READING.includes(c.category)).reduce((v, c) => v + c.value, 0), true)}</div></div>
      <div class="kpi"><div class="l">${ic("c_jouet")} Objets</div><div class="v gold">${eur(s.by_category.filter((c) => !READING.includes(c.category)).reduce((v, c) => v + c.value, 0), true)}</div></div></div>
    <div class="panel"><h3>Par type d'objet</h3><div class="bars">${s.by_category.map((c, i) => `<div class="bar"><span>${cat(c.category).icon} ${esc(cat(c.category).label)}</span>
      <div class="track"><div class="fill" style="width:${(c.value / maxC) * 100}%;animation-delay:${i * 60}ms"></div></div><span class="val">${eur(c.value, true)}</span></div>`).join("") || `<div class="loading">Rien pour l'instant</div>`}</div></div>
    ${s.top.length ? `<div class="panel"><h3>Les plus précieux</h3><div class="list">${s.top.map((t) => `<a class="li" href="#/item/${t.id}">${coverSrc(t) ? `<img src="${esc(coverSrc(t))}" loading="lazy">` : `<div class="ph">${cat(t.category).icon}</div>`}
      <div class="tx"><b style="color:var(--text)">${esc(t.title)}</b><span>${esc(condLabel(t.condition))}${t.quantity > 1 ? ` · ×${t.quantity}` : ""}</span></div><span class="val">${eur(t.estimated_value)}</span></a>`).join("")}</div></div>` : ""}
    <div class="panel"><div class="row"><h3 class="grow" style="margin:0">Historique des scans</h3><a class="btn sm" href="#/historique">Voir tout</a></div></div>
    <div class="panel"><h3>Mise à jour des prix</h3><p class="muted" style="margin-top:0;font-size:14px">${S.meta.auto_refresh_days ? `Automatique tous les ${S.meta.auto_refresh_days} jours.` : "Automatique désactivée."}</p>
      <div class="row"><button class="btn" id="all">${ic("refresh")} Tout actualiser maintenant</button><span class="muted" id="rs"></span></div></div>
    <div class="panel"><h3>Sauvegarde</h3><div class="btns"><a class="btn" href="/api/export.csv">${ic("download")} Export Excel (CSV)</a><a class="btn" href="/api/backup.json">${ic("download")} Sauvegarde complète</a>
      <label class="btn">${ic("upload")} Restaurer<input type="file" accept=".json" hidden id="imp"></label></div></div>`;
  const status = async () => { const r = await api("/api/refresh-status"); const el = $("#rs"); if (el) el.textContent = r.running ? `${r.done}/${r.total}…` : r.total ? `Terminé (${r.done})` : ""; if (!r.running) { clearInterval(poll); poll = null; } };
  $("#all").onclick = async () => { await api("/api/refresh-all", { method: "POST" }); toast("Actualisation lancée"); clearInterval(poll); poll = setInterval(status, 2500); };
  status();
  $("#imp").onchange = async (e) => { const fd = new FormData(); fd.append("file", e.target.files[0]); try { const r = await api("/api/import.json", { method: "POST", body: fd }); toast(`${r.imported} objet(s) restauré(s)`); viewStats(); } catch (err) { toast(err.message); } };
}

export async function viewWishlist() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Envies</h1><div class="sub" id="ws">&nbsp;</div></div><a class="btn sm" href="#/scan">＋ Ajouter</a></div><div id="wb"><div class="spinner"></div></div>`;
  const r = await api("/api/items?status=wishlist&limit=2000&sort=title");
  $("#ws").innerHTML = `${r.total} objet${r.total > 1 ? "s" : ""} recherché${r.total > 1 ? "s" : ""}${r.value ? ` · budget estimé <b>${eur(r.value, true)}</b>` : ""}`;
  if (!r.total) { $("#wb").innerHTML = `<div class="empty"><div class="e">${ic("star")}</div><h3>Aucune envie pour l'instant</h3>Scanne un objet, ou ouvre une série et choisis « Manquants en envies ».</div>`; return; }
  // les tomes d'une même série sont regroupés : « Bleach · tomes 1, 4 »
  const series = new Map(), singles = [];
  for (const it of r.items) {
    const s = (it.extra || {}).series;
    if (s && it.volume) { if (!series.has(s)) series.set(s, []); series.get(s).push(it); } else singles.push(it);
  }
  const rng = (vols) => { const n = vols.map(Number).filter((x) => !isNaN(x)).sort((a, b) => a - b), out = []; let st = null, pv = null;
    for (const x of n.concat([NaN])) { if (st !== null && x === pv + 1) { pv = x; continue; } if (st !== null) out.push(pv - st >= 2 ? `${st}–${pv}` : st === pv ? `${st}` : `${st} · ${pv}`); st = pv = x; }
    return out.join(" · "); };
  const card = (it) => `<div class="wl-card" data-id="${it.id}">
      <div class="wl-cv">${coverSrc(it) ? `<img src="${esc(coverSrc(it))}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span>${cat(it.category).icon}</span></div>
      <div class="wl-tx"><b>${esc(it.title)}${esc(volLabel(it.title, it.volume))}</b><span>${esc([it.subtitle, it.publisher].filter(Boolean).join(" · ") || cat(it.category).label)}</span>
        ${it.estimated_value ? `<em>≈ ${eur(it.estimated_value)} en occasion</em>` : ""}</div>
      <div class="wl-act"><a class="btn sm" target="_blank" rel="noopener" href="https://www.leboncoin.fr/recherche?text=${encodeURIComponent(it.title)}">Leboncoin</a><a class="btn sm" target="_blank" rel="noopener" href="https://www.vinted.fr/catalog?search_text=${encodeURIComponent(it.title)}">Vinted</a><button class="btn sm primary wl-got">✓ Je l'ai</button></div></div>`;
  $("#wb").innerHTML = `${series.size ? `<div class="h3">Séries à compléter</div><div class="wl-series">${[...series.entries()].map(([s, its]) => `<div class="wl-s">
        <div class="wl-sh"><b>${esc(s)}</b><span>${its.length} tome${its.length > 1 ? "s" : ""} : ${esc(rng(its.map((i) => i.volume)))}</span></div>
        <div class="wl-strip">${its.sort((a, b) => a.volume - b.volume).map((it) => `<button class="wl-t" data-id="${it.id}" title="${esc(it.title)}">${coverSrc(it) ? `<img src="${esc(coverSrc(it))}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span>${esc(it.volume)}</span></button>`).join("")}</div></div>`).join("")}</div>` : ""}
    ${singles.length ? `<div class="h3" style="margin-top:20px">À trouver</div><div class="wl-list">${singles.map(card).join("")}</div>` : ""}`;
  const got = async (id) => { await api(`/api/items/${id}`, { method: "PUT", body: { status: "owned", purchase_date: new Date().toISOString().slice(0, 10) } }); toast("Bienvenue dans la collection ✓"); window.dispatchEvent(new Event("cm:changed")); viewWishlist(); };
  $$(".wl-got").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); got(b.closest(".wl-card").dataset.id); }));
  $$(".wl-card").forEach((c) => (c.onclick = (e) => { if (!e.target.closest("a,button")) location.hash = `#/item/${c.dataset.id}`; }));
  $$(".wl-t").forEach((t) => (t.onclick = () => (location.hash = `#/item/${t.dataset.id}`)));
}

// rubriques : [clé, icône, nom, description, groupes de réglages du serveur]
const SECS = [["apparence", "image", "Apparence", "Couleur du mur", []], ["telephone", "phone", "Téléphone et accès", "Adresse, QR code", ["Accès à distance"]], ["lecture", "read", "Lecture et Komga", "Liaison Komga, sens de lecture", ["Komga"]], ["plex", "tv", "Vidéos et Plex", "Liaison Plex, bibliothèques", ["Plex"]],
  ["prix", "euro", "Prix et revente", "eBay, Discogs, frais, marge", ["Prix", "Revente"]], ["fiches", "library", "Fiches et jaquettes", "Bases de livres, films, photos", ["Métadonnées", "Reconnaissance photo"]], ["securite", "lock", "Sécurité", "Mot de passe", ["Sécurité"]], ["systeme", "server", "Système", "Test des services, version", []]];
const secOf = (g) => (SECS.find((x) => x[4].includes(g)) || SECS[7])[0];
const flat = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export async function viewSettings(sec = "", force = false) {
  const v = view();
  if (!force && $("#set") && v._setShow) return v._setShow(sec);
  v.innerHTML = `<div class="page-head"><div><h1>Réglages</h1><div class="sub">Sources de prix et de métadonnées, Komga, Plex, mot de passe</div></div></div><div class="spinner"></div>`;
  const { settings } = await api("/api/settings");
  const groups = [...new Set(settings.map((s) => s.group))];
  const [ks, ps] = await Promise.all([api("/api/komga/status").catch(() => ({})), api("/api/plex/status").catch(() => ({}))]);
  v.innerHTML = `<div class="page-head"><div><h1>Réglages</h1><div class="sub">Tout est gratuit. Les clés restent sur ton serveur.</div></div></div>
    <div id="set"><div class="set-side"><div class="search">${ic("search")}<input class="input" type="search" id="set-q" placeholder="Chercher un réglage" aria-label="Chercher un réglage"></div>
      <nav class="set-nav" aria-label="Rubriques">${SECS.map(([k, i, l, d]) => `<a href="#/reglages/${k}" data-k="${k}">${ic(i)}<span><b>${l}</b><small>${d}</small></span>${ic("right")}</a>`).join("")}</nav></div>
    <div class="set-main"><a class="set-back" href="#/reglages">${ic("back")} Toutes les rubriques</a><h2 class="set-h"></h2><p class="set-none muted" hidden>Aucun réglage ne correspond.</p>
    ${S.update ? `<div class="panel" style="border-color:rgba(239,108,92,.5);background:rgba(239,108,92,.07)"><h3 style="color:var(--red)">Nouvelle version disponible</h3>
      <p style="margin:0 0 8px;font-size:14px">Ton serveur fait tourner <b>${esc(S.update.current)}</b>, la dernière version est <b>${esc(S.update.latest)}</b>. Dans le terminal du serveur :</p>
      <code style="display:block;white-space:pre-wrap;background:var(--s2);padding:10px;border-radius:10px;font-size:12.5px">cd /var/lib/casaos/apps/collecmaison && docker compose pull && docker compose up -d</code>
      <p class="muted" style="font-size:12.5px;margin:8px 0 0">« docker restart » ne suffit pas : il relance l'ancienne image.</p></div>` : ""}
    <div class="panel" data-sec="apparence"><h3>Couleur du mur</h3><div class="walls" id="walls">${window.__walls.map(([k, l]) => `<button data-w="${k}" class="${window.__wall() === k ? "on" : ""}"><i data-wall="${k}"></i>${l}</button>`).join("")}</div></div>
    <div class="panel" data-sec="apparence"><h3>Animations</h3><div class="seg full" id="mvl">${[["full", "Complètes"], ["soft", "Douces"], ["off", "Aucune"]].map(([k, l]) => `<button type="button" data-v="${k}" class="${level() === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <p class="help" id="mvh"></p></div>
    <div class="panel" data-sec="telephone"><h3>Accès depuis le téléphone</h3><div id="pa"><div class="spinner"></div></div></div>
    <div class="panel" data-sec="systeme"><div class="row" style="margin-bottom:10px"><h3 class="grow" style="margin:0">Tester les services</h3><button class="btn sm primary" id="diag">Tout tester</button></div>
      <p class="muted" style="font-size:13px;margin:0" id="diag-out">Vérifie, depuis ton serveur, que chaque base (livres, musique, objets, cartes, recherche web) répond bien.</p></div>
    <div class="panel" data-sec="fiches"><div class="row" style="margin-bottom:6px"><h3 class="grow" style="margin:0">Jaquettes</h3><button class="btn sm" id="cov-run">Chercher toutes les jaquettes</button></div>
      <p class="muted" style="font-size:13px;margin:0" id="cov-out">Cherche sur internet une image pour chaque livre qui n'en a pas, et une image différente pour chaque tome d'une série (au lieu de la même partout).</p></div>
    <div class="panel" id="rd-panel" data-sec="lecture"><h3>Mode de lecture par défaut (Komga)</h3><div id="rd"><div class="loading">…</div></div></div>
    <form id="sf">${groups.map((g) => `<div class="panel" data-sec="${secOf(g)}"><div class="row" style="margin-bottom:10px"><h3 class="grow" style="margin:0">${esc(g)}${g === "Komga" ? ` · <span class="${ks.ok ? "ok" : "ko"}" style="text-transform:none;letter-spacing:0">${ks.ok ? `✓ relié (${(ks.libraries || []).length} bibliothèque${(ks.libraries || []).length > 1 ? "s" : ""})` : ks.configured ? "✗ ne répond pas" : "non configuré"}</span>` : ""}${g === "Plex" ? ` · <span class="${ps.ok ? "ok" : "ko"}" style="text-transform:none;letter-spacing:0">${ps.ok ? `✓ ${esc(ps.name || "relié")} (${(ps.sections || []).length} bibliothèque${(ps.sections || []).length > 1 ? "s" : ""} vidéo)` : ps.configured ? `✗ ${esc(ps.error || "ne répond pas")}` : "non configuré"}</span>` : ""}</h3>
        ${["Komga", "Plex", "Prix", "Métadonnées"].includes(g) ? `<button type="button" class="btn sm g-test">Tester</button>` : ""}</div>
      <div class="form">${settings.filter((s) => s.group === g).map((s) => s.key === "PLEX_SECTIONS" ? plexSectionsHTML(s, ps) : `<div class="field ${s.help && s.help.length > 60 ? "full" : ""}"><label for="set-${s.key}">${esc(s.label)}${s.set ? ' <span class="ok">✓</span>' : ""}</label>
        <input class="input" id="set-${s.key}" name="${s.key}" ${s.secret ? 'type="password" autocomplete="new-password"' : ""} value="${esc(s.value)}" placeholder="${s.from_env ? "défini dans docker-compose" : ""}">
        ${s.help ? `<div class="help">${esc(s.help)}</div>` : ""}</div>`).join("")}</div></div>`).join("")}
      <div class="set-save" hidden><span>Non enregistré</span><button type="button" class="btn" id="set-undo">Annuler</button><button class="btn primary">Enregistrer</button></div></form>
    <div class="panel" data-sec="systeme"><h3>À propos</h3><p class="muted" style="margin:0;font-size:14px">CollecMaison v${esc(S.meta.version)}${S.meta.build_date ? ` · image du ${esc(S.meta.build_date)}` : ""} · <a href="https://github.com/matosman40/collecmaison" target="_blank">github.com/matosman40/collecmaison</a>${S.meta.auth ? ` · <a href="/logout">Se déconnecter</a>` : ""}</p></div></div></div>`;
  const panels = $$("[data-sec]", v), title = $(".set-h", v), box = $("#set", v), q = $("#set-q", v), saveBar = $(".set-save", v);
  const wide = () => innerWidth >= 960;
  let curSec = sec;
  // une rubrique à la fois ; sur téléphone la liste des rubriques est la première page
  const show = (k) => {
    if (!SECS.some((x) => x[0] === k)) k = "";
    curSec = k; const on = k || (wide() ? SECS[0][0] : "");
    q.value = ""; box.classList.remove("find"); box.classList.toggle("list", !k); $(".set-none", v).hidden = true;
    panels.forEach((p) => { p.hidden = p.dataset.sec !== on; $$(".field", p).forEach((f) => (f.hidden = false)); });
    $$(".set-nav a", v).forEach((a) => { const o = a.dataset.k === on && wide(); a.classList.toggle("on", o); o ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
    title.textContent = SECS.find((x) => x[0] === on)?.[2] || "";
  };
  v._setShow = show; show(sec);
  q.oninput = () => {
    const w = flat(q.value.trim()).split(/\s+/).filter(Boolean); if (!w.length) return show(curSec);
    box.classList.add("find"); let n = 0; title.textContent = "Résultats";
    panels.forEach((p) => {
      const F = $$(".field", p), h = flat(p.querySelector("h3")?.textContent + " " + SECS.find((x) => x[0] === p.dataset.sec).slice(2, 4).join(" ")), all = w.every((x) => h.includes(x)); let any = all || (!F.length && w.every((x) => flat(p.textContent).includes(x)));
      F.forEach((f) => { const ok = all || w.every((x) => `${h} ${flat(f.textContent)}`.includes(x)); f.hidden = !ok; any = any || ok; });
      p.hidden = !any; n += any;
    });
    $(".set-none", v).hidden = n > 0;
  };
  const init = Object.fromEntries($$("#sf input[name]").map((i) => [i.name, i.value]));
  const dirty = () => (saveBar.hidden = $$("#sf input[name]").every((i) => i.value === init[i.name]));
  $("#sf").addEventListener("input", dirty); $("#sf").addEventListener("change", () => setTimeout(dirty));
  $("#set-undo").onclick = () => { $$("#sf input[name]").forEach((i) => (i.value = init[i.name])); dirty(); };
  const runDiag = async (btn) => {
    const b = $("#diag"); b.disabled = true; b.textContent = "Test en cours…";
    if (btn) { btn.disabled = true; btn.textContent = "…"; }
    try {
      const d = await api("/api/diagnostic");
      const okN = d.results.filter((r) => r.ok).length, bad = d.results.filter((r) => !r.ok && !r.optional).length;
      $("#diag-out").outerHTML = `<div id="diag-out"><p style="margin:0 0 8px;font-size:13.5px"><b class="ok">${okN} OK</b>${bad ? ` · <b class="ko">${bad} en panne</b>` : ""} · v${esc(d.version)}${d.build_date ? ` du ${esc(d.build_date)}` : ""}</p>
        <div class="list">${d.results.map((r) => `<div class="svc ${r.optional ? "opt" : ""}"><span><i class="dot ${r.ok ? "ok" : r.optional ? "" : "ko"}"></i>${esc(r.name)}</span><span class="${r.ok ? "ok" : r.optional ? "muted" : "ko"}" style="text-align:right">${esc(r.detail)}${r.ms ? ` · ${r.ms} ms` : ""}</span></div>`).join("")}</div></div>`;
      $("#diag-out").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) { toast(err.message); }
    b.disabled = false; b.textContent = "Relancer le test"; if (btn) location.hash = "#/reglages/systeme";
    if (btn) { btn.disabled = false; btn.textContent = "Tester"; }
  };
  $("#walls").onclick = (e) => { const b = e.target.closest("button"); if (!b || b.classList.contains("on")) return; spread(e, () => { window.__wall(b.dataset.w); $$("#walls button").forEach((x) => x.classList.toggle("on", x === b)); }); };
  const mvh = () => ($("#mvh").textContent = { full: "Les livres volent, s'ouvrent et leurs pages se tournent.", soft: "De simples fondus, sans mouvement ample.", off: "Tout s'affiche immédiatement." }[level()]); mvh();
  $("#mvl").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; setLevel(b.dataset.v); $$("#mvl button").forEach((x) => x.classList.toggle("on", x === b)); mvh(); };
  $("#diag").onclick = () => runDiag();
  // « Tester » d'un groupe : enregistre d'abord ce qui vient d'être saisi, puis teste toutes les API
  $$(".g-test").forEach((b) => (b.onclick = async () => {
    const values = Object.fromEntries($$("#sf input").map((i) => [i.name, i.value]));
    try { await api("/api/settings", { method: "PUT", body: { values } }); } catch (e) {}
    runDiag(b);
  }));
  $("#cov-run").onclick = async (e) => {
    e.target.disabled = true;
    const st0 = await api("/api/covers/run", { method: "POST", body: {} });
    const out = $("#cov-out");
    const t = setInterval(async () => {
      const st = await api("/api/covers/status");
      out.innerHTML = `<b>${st.done}/${st.total}</b> livres vérifiés · <b class="ok">${st.fixed}</b> jaquette${st.fixed > 1 ? "s" : ""} trouvée${st.fixed > 1 ? "s" : ""}${st.running ? " · en cours…" : " · terminé ✓"}`;
      if (!st.running) { clearInterval(t); e.target.disabled = false; window.dispatchEvent(new Event("cm:changed")); }
    }, 1500);
    if (!st0.total) { out.textContent = "Tous tes livres ont déjà leur propre jaquette ✓"; }
  };
  $$(".plx-sec input[type=checkbox]").forEach((cb) => (cb.onchange = () => {
    const all = $$(".plx-sec input[type=checkbox]"), on = all.filter((x) => x.checked);
    $("#plex-sections").value = on.length === all.length ? "" : on.map((x) => x.value).join(",");
  }));
  drawReadingDefaults();
  phoneAccessHTML().then((h) => { const el = $("#pa"); if (el) { el.innerHTML = h; bindCopy(el); } });
  $("#sf").onsubmit = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries($$("#sf input").map((i) => [i.name, i.value]));
    try {
      const r = await api("/api/settings", { method: "PUT", body: { values } });
      S.meta = dressMeta(await api("/api/meta"));
      toast(r.komga?.ok ? "Enregistré, Komga est relié" : "Enregistré");
      viewSettings(curSec, true);
    } catch (err) { toast(err.message); }
  };
}

function plexSectionsHTML(s, ps) {
  const chosen = new Set((s.value || "").split(",").map((x) => x.trim()).filter(Boolean));
  const secs = ps.sections || [];
  return `<div class="field full"><label>${esc(s.label)}</label><input type="hidden" name="PLEX_SECTIONS" id="plex-sections" value="${esc(s.value || "")}">
    ${secs.length ? `<div class="plx-sec" style="display:flex;flex-wrap:wrap;gap:8px">${secs.map((x) => `<label class="chip ${!chosen.size || chosen.has(String(x.key)) ? "on" : ""}" style="display:inline-flex;gap:6px;align-items:center">
      <input type="checkbox" value="${esc(x.key)}" ${!chosen.size || chosen.has(String(x.key)) ? "checked" : ""} style="accent-color:var(--gold)" onchange="this.parentNode.classList.toggle('on', this.checked)">${x.type === "show" ? "" : ""} ${esc(x.title)}</label>`).join("")}</div>`
      : `<div class="muted" style="font-size:13px">Renseigne d'abord l'adresse et le jeton Plex, enregistre : la liste de tes bibliothèques apparaîtra ici.</div>`}
    <div class="help">${esc(s.help)}</div></div>`;
}

// ------------------------------------------------------------ historique de tout ce qui a été scanné / vérifié
const KIND = { barcode: "Code-barres", titre: "Titre", carte: "Carte" };
export async function viewHistory() {
  const v = view();
  const h = { q: "", offset: 0, rows: [] };
  v.innerHTML = `<div class="page-head"><div><h1>Historique</h1><div class="sub" id="hs">&nbsp;</div></div><a class="btn sm" href="#/scan">${ic("camera")} Scanner</a></div>
    <div class="toolbar"><div class="search"><svg viewBox="0 0 24 24" style="stroke:var(--faint);fill:none;stroke-width:2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input class="input" id="hq" type="search" placeholder="Titre, code-barres…"></div><button class="btn txt" id="hclr">${ic("trash")} Tout effacer</button></div>
    <div id="hl"><div class="spinner"></div></div>`;
  const day = (s) => new Date(s.replace(" ", "T") + "Z").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = (s) => new Date(s.replace(" ", "T") + "Z").toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const load = async (more = false) => {
    if (!more) { h.offset = 0; h.rows = []; }
    const r = await api(`/api/scans?${new URLSearchParams({ q: h.q, limit: 100, offset: h.offset, full: 1 })}`);
    h.rows = h.rows.concat(r.scans); h.offset += r.scans.length;
    const added = h.rows.filter((x) => x.added_item_id).length;
    $("#hs").innerHTML = `<b>${r.total}</b> recherche${r.total > 1 ? "s" : ""} · ${added} ajoutée${added > 1 ? "s" : ""} à la bibliothèque`;
    let last = "", html = "";
    for (const s of h.rows) {
      const d = day(s.created_at);
      if (d !== last) { html += `<div class="h3" style="margin:18px 2px 8px;text-transform:none;letter-spacing:0;font-size:13px">${esc(d.charAt(0).toUpperCase() + d.slice(1))}</div>`; last = d; }
      const val = s.market_value, est = s.estimate || {};
      const resale = est.adjusted || val;
      const vd = resale && s.asked_price ? verdictHTML(resale, s.asked_price).match(/class="verdict (v-\w+)"/)?.[1] : "";
      const vlabel = { "v-great": ["Très bonne affaire", "good"], "v-good": ["Bonne affaire", "good"], "v-meh": ["Marge faible", "mid"], "v-bad": ["À éviter", "bad"] }[vd];
      html += `<div class="li" data-sid="${s.id}">${s.cover_url ? `<img src="${esc(s.cover_url)}" loading="lazy" onerror="this.style.visibility='hidden'">` : `<div class="ph">${cat(s.category).icon}</div>`}
        <div class="tx"><b>${esc(s.title || `Code ${s.query}`)}</b><span>${time(s.created_at)} · ${KIND[s.kind] || ""}${s.category ? ` · ${esc(cat(s.category).label)}` : ""}${s.asked_price ? ` · demandé ${eur(s.asked_price)}` : ""}</span>
          <div class="row" style="gap:5px;margin-top:4px">${s.added_item_id ? `<span class="badge good">✓ dans la biblio</span>` : ""}${vlabel ? `<span class="badge ${vlabel[1]}">${vlabel[0]}</span>` : ""}${!s.title ? `<span class="badge">non reconnu</span>` : ""}</div></div>
        <div style="text-align:right"><span class="val ${val ? "" : "none"}">${val ? eur(resale) : "—"}</span><br><button class="btn sm ghost" data-del="${s.id}" title="Retirer de l'historique" aria-label="Retirer de l'historique">${ic("close")}</button></div></div>`;
    }
    $("#hl").innerHTML = h.rows.length ? `<div class="list">${html}</div>${h.offset < r.total ? `<div style="text-align:center;margin:18px"><button class="btn" id="hmore">Voir plus</button></div>` : ""}`
      : `<div class="empty"><div class="e">${ic("clock")}</div><h3>Aucun scan pour l'instant</h3>Tout ce que tu scannes ou vérifies (codes-barres, titres, cartes) s'affichera ici, avec la valeur et le prix demandé.</div>`;
    const hm = $("#hmore"); if (hm) hm.onclick = () => load(true);
  };
  $("#hq").oninput = debounce((e) => { h.q = e.target.value.trim(); load(); }, 250);
  $("#hclr").onclick = () => {
    const sh = openSheet(`<h2>Effacer tout l'historique ?</h2><p class="muted">Les objets déjà ajoutés à ta bibliothèque ne sont pas touchés.</p>
      <div class="btns"><button class="btn ghost" onclick="closeSheet()">Annuler</button><button class="btn danger" id="hok">Effacer</button></div>`);
    $("#hok", sh).onclick = async () => { await api("/api/scans", { method: "DELETE" }); shut(); load(); };
  };
  $("#hl").onclick = async (e) => {
    const del = e.target.closest("[data-del]");
    if (del) { e.stopPropagation(); collapse(del.closest(".li")); await api(`/api/scans/${del.dataset.del}`, { method: "DELETE" }); return load(); }
    const li = e.target.closest(".li"); if (!li) return;
    const sh = openSheet(`<div id="hres"><div class="spinner"></div></div>`);
    try {
      const res = await api(`/api/scans/${li.dataset.sid}`);
      const box = $("#hres", sh);
      renderResult(box, res, { onDone: () => { shut(); load(); } });
      box.insertAdjacentHTML("afterbegin", `<p class="muted" style="font-size:12.5px;margin:0 0 8px">Recherche du ${esc(day(res.scan.created_at))} à ${time(res.scan.created_at)}${res.item.barcode ? ` · <a href="#" id="relook">relancer la recherche</a>` : ""}</p>`);
      const rl = $("#relook", sh); if (rl) rl.onclick = async (ev) => { ev.preventDefault(); box.innerHTML = `<div class="spinner"></div>`; renderResult(box, await api(`/api/lookup/barcode/${encodeURIComponent(res.item.barcode)}`), { onDone: () => { shut(); load(); } }); };
    } catch (err) { toast(err.message); }
  };
  load();
}

// ------------------------------------------------------------ lecture par défaut : par bibliothèque Komga et par dossier
const RMODES = [["", "Automatique"], ["rtl", "Manga (droite → gauche)"], ["ltr", "Classique / BD (gauche → droite)"], ["vertical", "Vertical page par page"], ["webtoon", "Webtoon (défilement)"]];
async function drawReadingDefaults() {
  const box = $("#rd"); if (!box) return;
  let F, P;
  try { [F, P] = await Promise.all([api("/api/komga/folders"), api("/api/reading-prefs")]); } catch (e) { box.innerHTML = `<p class="muted">Komga n'est pas relié.</p>`; return; }
  if (!F.libraries.length) { box.innerHTML = `<p class="muted" style="margin:0">Relie Komga (ci-dessous) pour régler le mode de lecture de chaque bibliothèque et dossier.</p>`; return; }
  const sel = (v) => RMODES.map(([k, l]) => `<option value="${k}" ${(v || "") === k ? "selected" : ""}>${l}</option>`).join("");
  const row = (scope, key, label, sub, pr = {}) => `<div class="svc" style="align-items:center;flex-wrap:wrap" data-scope="${scope}" data-key="${esc(key)}">
      <span style="flex:1;min-width:160px"><b>${esc(label)}</b>${sub ? `<br><span class="muted" style="font-size:12px">${esc(sub)}</span>` : ""}</span>
      <select class="input rd-mode" style="width:auto;padding:7px 30px 7px 10px">${sel(pr.mode)}</select>
      <label class="switch-line" style="margin:0"><span class="switch rd-pan ${pr.panels ? "on" : ""}"></span><span style="font-size:13px">Case par case</span></label>
      ${scope === "path" ? `<button class="btn sm ghost rd-del" title="Retirer">✕</button>` : ""}</div>`;
  const rules = P.paths || [];
  box.innerHTML = `<p class="muted" style="font-size:13px;margin:0 0 6px">Ordre de priorité : une série réglée à part &gt; un dossier &gt; la bibliothèque &gt; automatique (sens indiqué dans Komga, nom du dossier).</p>
    <div class="h3" style="margin-top:12px">Bibliothèques</div>${F.libraries.map((l) => row("library", l.id, l.name, "", (P.libraries || {})[l.id])).join("")}
    <div class="h3" style="margin-top:16px">Dossiers et sous-dossiers</div>${rules.length ? rules.map((r) => row("path", r.prefix, r.prefix.split("/").pop(), r.prefix, r)).join("") : `<p class="muted" style="font-size:13px">Aucun réglage par dossier.</p>`}
    <div class="row" style="margin-top:10px"><select class="input grow" id="rd-new" style="flex:1;min-width:0"><option value="">Choisir un dossier à régler…</option>${F.folders.filter((f) => !rules.some((r) => r.prefix === f.path)).map((f) => `<option value="${esc(f.path)}">${esc(f.path)} (${f.series} série${f.series > 1 ? "s" : ""})</option>`).join("")}</select><button class="btn sm" id="rd-add">Ajouter</button></div>
    ${Object.keys(P.series || {}).length ? `<p class="muted" style="font-size:12.5px;margin-top:12px">${Object.keys(P.series).length} série(s) ont leur propre réglage (modifiable depuis la liseuse, bouton Aa).</p>` : ""}`;
  const save = async (el) => {
    const mode = $(".rd-mode", el).value, panels = $(".rd-pan", el).classList.contains("on");
    await api("/api/reading-prefs", { method: "PUT", body: { scope: el.dataset.scope, key: el.dataset.key, prefs: mode || panels ? { mode: mode || undefined, panels } : null } });
    toast("Mode de lecture enregistré");
  };
  $$("[data-scope]", box).forEach((el) => {
    $(".rd-mode", el).onchange = () => save(el);
    $(".switch-line", el).onclick = () => { $(".rd-pan", el).classList.toggle("on"); save(el); };
    const d = $(".rd-del", el); if (d) d.onclick = async () => { await api("/api/reading-prefs", { method: "PUT", body: { scope: "path", key: el.dataset.key, prefs: null } }); drawReadingDefaults(); };
  });
  $("#rd-add", box).onclick = async () => {
    const v = $("#rd-new", box).value; if (!v) return toast("Choisis un dossier");
    await api("/api/reading-prefs", { method: "PUT", body: { scope: "path", key: v, prefs: { mode: "rtl", panels: false } } });
    drawReadingDefaults();
  };
}
