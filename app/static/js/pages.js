// Valeur & statistiques, envies, réglages
import { $, $$, S, api, esc, eur, toast, cat, condLabel, coverSrc, chartSVG, view, phoneAccessHTML, bindCopy } from "./core.js";
import { bookHTML, pickBook } from "./library.js";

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
      <div class="kpi"><div class="l">Envies (${s.wishlist.n})</div><div class="v">${eur(s.wishlist.v, true)}</div></div></div>
    <div class="panel"><h3>Par type d'objet</h3><div class="bars">${s.by_category.map((c, i) => `<div class="bar"><span>${cat(c.category).icon} ${esc(cat(c.category).label)}</span>
      <div class="track"><div class="fill" style="width:${(c.value / maxC) * 100}%;animation-delay:${i * 60}ms"></div></div><span class="val">${eur(c.value, true)}</span></div>`).join("") || `<div class="loading">Rien pour l'instant</div>`}</div></div>
    ${s.top.length ? `<div class="panel"><h3>Les plus précieux</h3><div class="list">${s.top.map((t) => `<a class="li" href="#/item/${t.id}">${coverSrc(t) ? `<img src="${esc(coverSrc(t))}" loading="lazy">` : `<div class="ph">${cat(t.category).icon}</div>`}
      <div class="tx"><b style="color:var(--text)">${esc(t.title)}</b><span>${esc(condLabel(t.condition))}${t.quantity > 1 ? ` · ×${t.quantity}` : ""}</span></div><span class="val">${eur(t.estimated_value)}</span></a>`).join("")}</div></div>` : ""}
    <div class="panel"><h3>Mise à jour des prix</h3><p class="muted" style="margin-top:0;font-size:14px">${S.meta.auto_refresh_days ? `Automatique tous les ${S.meta.auto_refresh_days} jours.` : "Automatique désactivée."}</p>
      <div class="row"><button class="btn" id="all">↻ Tout actualiser maintenant</button><span class="muted" id="rs"></span></div></div>
    <div class="panel"><h3>Sauvegarde</h3><div class="btns"><a class="btn" href="/api/export.csv">⬇ Export Excel (CSV)</a><a class="btn" href="/api/backup.json">⬇ Sauvegarde complète</a>
      <label class="btn">⬆ Restaurer<input type="file" accept=".json" hidden id="imp"></label></div></div>`;
  const status = async () => { const r = await api("/api/refresh-status"); const el = $("#rs"); if (el) el.textContent = r.running ? `${r.done}/${r.total}…` : r.total ? `Terminé (${r.done})` : ""; if (!r.running) { clearInterval(poll); poll = null; } };
  $("#all").onclick = async () => { await api("/api/refresh-all", { method: "POST" }); toast("Actualisation lancée"); clearInterval(poll); poll = setInterval(status, 2500); };
  status();
  $("#imp").onchange = async (e) => { const fd = new FormData(); fd.append("file", e.target.files[0]); try { const r = await api("/api/import.json", { method: "POST", body: fd }); toast(`${r.imported} objet(s) restauré(s)`); viewStats(); } catch (err) { toast(err.message); } };
}

export async function viewWishlist() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Envies</h1><div class="sub" id="ws">&nbsp;</div></div><a class="btn sm" href="#/scan">＋ Ajouter</a></div><div id="wb"><div class="spinner"></div></div>`;
  const r = await api("/api/items?status=wishlist&limit=2000&sort=title");
  $("#ws").innerHTML = `${r.total} objet${r.total > 1 ? "s" : ""} recherché${r.total > 1 ? "s" : ""} · budget estimé <b>${eur(r.value, true)}</b>`;
  if (!r.total) { $("#wb").innerHTML = `<div class="empty"><div class="e">✨</div><h3>Aucune envie pour l'instant</h3>Scanne un objet ou ouvre une série et choisis « Envie ».</div>`; return; }
  const groups = r.items.map((it) => ({ key: `item-${it.id}`, category: it.category, title: it.title + (it.volume ? ` T.${it.volume}` : ""), subtitle: it.estimated_value ? eur(it.estimated_value) : it.subtitle,
    cover: coverSrc(it), count: 1, qty: it.quantity, item_id: it.id }));
  $("#wb").innerHTML = `<div class="gallery">${groups.map((g, i) => bookHTML(g, i)).join("")}</div>`;
  $("#wb").onclick = (e) => { const b = e.target.closest(".book"); if (b) pickBook(b, groups.find((g) => g.key === b.dataset.key)); };
}

export async function viewSettings() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Réglages</h1><div class="sub">Sources de prix et de métadonnées, Komga, mot de passe</div></div></div><div class="spinner"></div>`;
  const { settings } = await api("/api/settings");
  const groups = [...new Set(settings.map((s) => s.group))];
  const ks = await api("/api/komga/status").catch(() => ({}));
  v.innerHTML = `<div class="page-head"><div><h1>Réglages</h1><div class="sub">Tout est gratuit. Les clés restent sur ton serveur.</div></div></div>
    ${S.update ? `<div class="panel" style="border-color:rgba(239,108,92,.5);background:rgba(239,108,92,.07)"><h3 style="color:var(--red)">⬆ Nouvelle version disponible</h3>
      <p style="margin:0 0 8px;font-size:14px">Ton serveur fait tourner <b>${esc(S.update.current)}</b>, la dernière version est <b>${esc(S.update.latest)}</b>. Dans le terminal du serveur :</p>
      <code style="display:block;white-space:pre-wrap;background:var(--s2);padding:10px;border-radius:10px;font-size:12.5px">cd /var/lib/casaos/apps/collecmaison && docker compose pull && docker compose up -d</code>
      <p class="muted" style="font-size:12.5px;margin:8px 0 0">« docker restart » ne suffit pas : il relance l'ancienne image.</p></div>` : ""}
    <div class="panel"><h3>📱 Accès depuis le téléphone</h3><div id="pa"><div class="spinner"></div></div></div>
    <div class="panel"><div class="row" style="margin-bottom:10px"><h3 class="grow" style="margin:0">🩺 Sources de données</h3><button class="btn sm" id="diag">Tester les sources</button></div>
      <p class="muted" style="font-size:13px;margin:0" id="diag-out">Vérifie, depuis ton serveur, que chaque base (livres, musique, objets, cartes, recherche web) répond bien.</p></div>
    <form id="sf">${groups.map((g) => `<div class="panel"><h3>${esc(g)}${g === "Komga" ? ` · <span class="${ks.ok ? "ok" : "ko"}" style="text-transform:none;letter-spacing:0">${ks.ok ? `✓ relié (${(ks.libraries || []).length} bibliothèque${(ks.libraries || []).length > 1 ? "s" : ""})` : ks.configured ? "✗ ne répond pas" : "non configuré"}</span>` : ""}</h3>
      <div class="form">${settings.filter((s) => s.group === g).map((s) => `<div class="field ${s.help && s.help.length > 60 ? "full" : ""}"><label>${esc(s.label)}${s.set ? ' <span class="ok">✓</span>' : ""}</label>
        <input class="input" name="${s.key}" ${s.secret ? 'type="password" autocomplete="new-password"' : ""} value="${esc(s.value)}" placeholder="${s.from_env ? "défini dans docker-compose" : ""}">
        ${s.help ? `<div class="help">${esc(s.help)}</div>` : ""}</div>`).join("")}</div></div>`).join("")}
      <div class="btns" style="position:sticky;bottom:calc(var(--nav-h) + var(--safe-b) + 8px)"><button class="btn primary">Enregistrer</button></div></form>
    <div class="panel" style="margin-top:14px"><h3>À propos</h3><p class="muted" style="margin:0;font-size:14px">CollecMaison v${esc(S.meta.version)} · <a href="https://github.com/matosman40/collecmaison" target="_blank">github.com/matosman40/collecmaison</a>${S.meta.auth ? ` · <a href="/logout">Se déconnecter</a>` : ""}</p></div>`;
  $("#diag").onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "Test en cours…";
    try {
      const d = await api("/api/diagnostic");
      $("#diag-out").outerHTML = `<div class="list" id="diag-out">${d.results.map((r) => `<div class="svc"><span>${r.ok ? "✅" : "⚠️"} ${esc(r.name)}</span><span class="${r.ok ? "ok" : "ko"}" style="text-align:right">${esc(r.detail)}${r.ms ? ` · ${r.ms} ms` : ""}</span></div>`).join("")}</div>`;
    } catch (err) { toast(err.message); }
    e.target.disabled = false; e.target.textContent = "Relancer le test";
  };
  phoneAccessHTML().then((h) => { const el = $("#pa"); if (el) { el.innerHTML = h; bindCopy(el); } });
  $("#sf").onsubmit = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries($$("#sf input").map((i) => [i.name, i.value]));
    try {
      const r = await api("/api/settings", { method: "PUT", body: { values } });
      S.meta = await api("/api/meta");
      toast(r.komga?.ok ? "Enregistré ✓ — Komga relié" : "Enregistré ✓");
      viewSettings();
    } catch (err) { toast(err.message); }
  };
}
