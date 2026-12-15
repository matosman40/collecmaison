// Vidéothèque : DVD / Blu-ray physiques + bibliothèque Plex + films achetés en ligne (Apple TV, Google, Prime…)
import { $, $$, api, esc, sheet, closeSheet, toast, view, debounce, caseOf } from "./core.js";
import { openItemSheet, fixSheet } from "./item.js";

const st = { source: localStorage.getItem("cm.vsrc") || "mix", kind: "", q: "", sort: localStorage.getItem("cm.vsort") || "title", genre: "", support: "", seen: "" };
const STORES = ["Apple TV (iTunes)", "Google TV / Play Films", "Prime Video", "Rakuten TV", "Microsoft Store", "Canal VOD", "Orange VOD", "Universal Ciné / FilmoTV", "Steam", "Autre"];
const SHORT = { "Apple TV (iTunes)": "Apple TV", "Google TV / Play Films": "Google", "Prime Video": "Prime", "Rakuten TV": "Rakuten", "Microsoft Store": "Microsoft", "Canal VOD": "Canal", "Orange VOD": "Orange", "Universal Ciné / FilmoTV": "FilmoTV" };
const supShort = (s) => (/4K/i.test(s) ? "4K" : /Blu/i.test(s) ? "Blu-ray" : /DVD/i.test(s) ? "DVD" : /VHS/i.test(s) ? "VHS" : s || "Physique");
let data = null;
const side = () => (["plex", "numerique", "virtuelle"].includes(st.source) ? "virtuelle" : st.source === "physique" ? "physique" : "mix");

export async function viewVideo() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Vidéothèque</h1><div class="sub" id="vsub">DVD, Blu-ray, Plex et achats numériques réunis</div></div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" id="v-imp">☁ Importer mes achats</button><button class="btn sm" id="v-add">💿 Ajouter un DVD</button></div></div>
    <div class="seg full side-seg" id="vside" style="margin-bottom:12px">${[["physique", "💿 Physique", " (DVD, Blu-ray)"], ["virtuelle", "☁ Virtuelle", " (Plex, achats)"], ["mix", "Tout", ""]].map(([k, l, more]) => `<button data-v="${k}" class="${side() === k ? "on" : ""}">${l}<span class="hide-m">${more}</span><span class="n" data-n="${k}" style="opacity:.6;margin-left:5px"></span></button>`).join("")}</div>
    <div class="chips ${side() === "virtuelle" ? "" : "hidden"}" id="vsrc">${[["virtuelle", "Plex + achats"], ["plex", "▶ Plex"], ["numerique", "☁ Achats en ligne"]].map(([k, l]) => `<span class="chip ${st.source === k ? "on" : ""}" data-v="${k}">${l}<span class="n" data-n="${k}"></span></span>`).join("")}</div>
    <div class="row" style="gap:8px;margin-bottom:14px;flex-wrap:wrap">
      <input class="input" id="vq" placeholder="Rechercher un film, une série…" value="${esc(st.q)}" style="flex:1;min-width:180px">
      <div class="chips" id="vkind" style="margin:0;padding:0">${[["", "Tout"], ["film", "🎬 Films"], ["serie", "📺 Séries"]].map(([k, l]) => `<span class="chip ${st.kind === k ? "on" : ""}" data-v="${k}">${l}<span class="n" data-k="${k}" style="opacity:.65;margin-left:5px"></span></span>`).join("")}</div>
      <button class="btn sm" id="v-rf" title="Relire Plex">↻</button></div>
    <div class="vfilters">
      <label>Trier <select class="input" id="vs-sort">${[["title", "Titre A → Z"], ["added", "Ajoutés récemment"], ["year", "Année (récent)"], ["year_asc", "Année (ancien)"], ["imdb", "Note IMDb"], ["rt", "Rotten Tomatoes"], ["meta", "Metacritic"], ["duration", "Durée"]].map(([k, l]) => `<option value="${k}" ${st.sort === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Genre <select class="input" id="vs-genre"><option value="">Tous</option></select></label>
      <label>Support <select class="input" id="vs-sup">${[["", "Tous"], ["4k", "4K Ultra HD"], ["bd", "Blu-ray"], ["dvd", "DVD"], ["steel", "Steelbook"], ["box", "Coffrets"], ["dig", "Achat en ligne"], ["plex", "Dans Plex"], ["noplex", "Pas dans Plex"]].map(([k, l]) => `<option value="${k}" ${st.support === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Vu <select class="input" id="vs-seen">${[["", "Tous"], ["seen", "Vus (Plex)"], ["unseen", "Pas encore vus"]].map(([k, l]) => `<option value="${k}" ${st.seen === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    </div>
    <div id="vgrid"><div class="spinner"></div></div>`;
  $$("#vsrc .chip").forEach((c) => (c.onclick = () => { st.source = c.dataset.v; localStorage.setItem("cm.vsrc", st.source); $$("#vsrc .chip").forEach((x) => x.classList.toggle("on", x === c)); draw(); }));
  $$("#vside button").forEach((b) => (b.onclick = () => { st.source = b.dataset.v; localStorage.setItem("cm.vsrc", st.source); viewVideo(); }));
  $$("#vkind .chip").forEach((c) => (c.onclick = () => { st.kind = c.dataset.v; $$("#vkind .chip").forEach((x) => x.classList.toggle("on", x === c)); draw(); }));
  $("#vq").oninput = debounce((e) => { st.q = e.target.value; draw(); }, 200);
  $("#v-rf").onclick = () => load(true);
  $("#vs-sort").onchange = (e) => { st.sort = e.target.value; localStorage.setItem("cm.vsort", st.sort); draw(); };
  $("#vs-genre").onchange = (e) => { st.genre = e.target.value; draw(); };
  $("#vs-sup").onchange = (e) => { st.support = e.target.value; draw(); };
  $("#vs-seen").onchange = (e) => { st.seen = e.target.value; draw(); };
  $("#v-imp").onclick = importSheet;
  $("#v-add").onclick = () => openItemSheet({ category: "film", platform: "Blu-ray", condition: "bon" }, { onSaved: () => load() });
  load();
}

async function load(refresh = false) {
  $("#vgrid").innerHTML = `<div class="spinner"></div>`;
  try {
    const all = await api(`/api/videotheque?source=mix${refresh ? "&refresh=2" : ""}`);
    data = all;
    const c = all.counts;
    const virt = all.items.filter((g) => g.plex || g.digital.length).length;
    const genres = [...new Set(all.items.flatMap((g) => g.genres || []))].filter(Boolean).sort((a, b) => a.localeCompare(b, "fr"));
    const gs = $("#vs-genre"); if (gs) gs.innerHTML = `<option value="">Tous</option>${genres.map((x) => `<option ${st.genre === x ? "selected" : ""}>${esc(x)}</option>`).join("")}`;
    const n = { mix: c.total, physique: c.physical, plex: c.plex, numerique: c.digital, virtuelle: virt };
    const nk = { "": all.items.length, film: all.items.filter((g) => g.kind !== "serie").length, serie: all.items.filter((g) => g.kind === "serie").length };
    $$("#vkind [data-k]").forEach((e) => (e.textContent = nk[e.dataset.k]));
    $$("#vsrc [data-n]").forEach((e) => (e.textContent = n[e.dataset.n] ?? ""));
    const R = all.ratings || {};
    if (R.error && !load.errShown) { load.errShown = true; toast(`⚠ Notes : ${R.error}`); }
    if (R.pending) { clearTimeout(load.t2); load.t2 = setTimeout(() => { if (location.hash.startsWith("#/video")) load(); }, 6000); }
    $("#vnotes")?.remove();
    if (R.configured && R.pending) $("#vsub").insertAdjacentHTML("afterend", `<div id="vnotes" class="vnotes"><i class="spinner sm"></i> Récupération des notes et infos : ${R.pending} titre${R.pending > 1 ? "s" : ""} restant${R.pending > 1 ? "s" : ""}…</div>`);
    if (!R.configured) $("#vsub").insertAdjacentHTML("afterend", `<div id="vnotes" class="vnotes">⭐ Pour afficher les notes IMDb / Rotten Tomatoes / Metacritic : clé OMDb gratuite dans <a href="#/reglages">Réglages → Métadonnées</a>.</div>`);
    if (refresh) toast(all.plex.configured ? `Plex relu : ${all.plex.count} titres` : "Plex n'est pas configuré (Réglages)");
    draw();
    if (all.posters_pending) {  // affiches recherchées en arrière-plan : on rafraîchit quand elles arrivent
      if (!refresh && !load.toasted) { load.toasted = true; toast(`Recherche de ${all.posters_pending} affiche${all.posters_pending > 1 ? "s" : ""} sur internet…`); }
      clearTimeout(load.t); load.t = setTimeout(() => { if (location.hash.startsWith("#/video")) load(); }, 10000);
    }
  } catch (e) { $("#vgrid").innerHTML = `<div class="empty"><div class="e">⚠️</div>${esc(e.message)}</div>`; }
}

function filtered() {
  const q = st.q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  return data.items.filter((g) => {
    if (st.source === "physique" && !g.physical.length) return false;
    if (st.source === "plex" && !g.plex) return false;
    if (st.source === "numerique" && !g.digital.length) return false;
    if (st.source === "virtuelle" && !g.plex && !g.digital.length) return false;
    if (st.kind && g.kind !== st.kind) return false;
    if (q && !g.title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(q)) return false;
    if (st.genre && !(g.genres || []).includes(st.genre)) return false;
    const sups = g.physical.map((p) => p.support || "");
    if (st.support === "4k" && !sups.some((x) => /4K/i.test(x))) return false;
    if (st.support === "bd" && !sups.some((x) => /blu/i.test(x) && !/4K/i.test(x))) return false;
    if (st.support === "dvd" && !sups.some((x) => /dvd/i.test(x))) return false;
    if (st.support === "steel" && !sups.some((x) => /steel/i.test(x))) return false;
    if (st.support === "box" && !sups.some((x) => /coffret/i.test(x))) return false;
    if (st.support === "dig" && !g.digital.length) return false;
    if (st.support === "plex" && !g.plex) return false;
    if (st.support === "noplex" && g.plex) return false;
    if (st.seen === "seen" && !g.plex?.viewed) return false;
    if (st.seen === "unseen" && g.plex?.viewed) return false;
    return true;
  }).sort(sorter());
}
const num = (v) => parseFloat(String(v || "").replace(",", ".").replace("%", "")) || 0;
function sorter() {
  const t = (a, b) => a.title.localeCompare(b.title, "fr", { sensitivity: "base" });
  const by = (f, dir = -1) => (a, b) => (dir * (f(a) - f(b))) || t(a, b);
  return { title: t, added: (a, b) => String(b.added || "").localeCompare(String(a.added || "")) || t(a, b), year: by((g) => +g.year || 0), year_asc: by((g) => +g.year || 9999, 1),
    imdb: by((g) => num(g.imdb)), rt: by((g) => num(g.rt)), meta: by((g) => num(g.meta)), duration: by((g) => num(g.duration)) }[st.sort] || t;
}
const rtIcon = (v) => (num(v) >= 60 ? "🍅" : "🤢");
function ratingsHTML(g, big = false) {
  const r = [];
  if (g.imdb) r.push(`<span class="rt-b imdb" title="Note IMDb">${big ? "IMDb " : "★ "}<b>${esc(g.imdb)}</b></span>`);
  if (g.rt) r.push(`<span class="rt-b tomato" title="Rotten Tomatoes">${rtIcon(g.rt)} <b>${esc(g.rt)}</b></span>`);
  if (g.meta) r.push(`<span class="rt-b meta ${num(g.meta) >= 61 ? "g" : num(g.meta) >= 40 ? "m" : "r"}" title="Metacritic"><b>${esc(g.meta)}</b>${big ? " Metacritic" : ""}</span>`);
  if (!r.length && g.tmdb) r.push(`<span class="rt-b" title="Note TMDB">TMDB <b>${esc(g.tmdb)}</b></span>`);
  return r.join("");
}

// le support le plus « noble » possédé donne le boîtier : 4K > Blu-ray > DVD ; un film seulement numérique reste une affiche
const RANK = (p) => (/4K/i.test(p) ? 5 : /steel/i.test(p) ? 4 : /blu/i.test(p) ? 3 : /dvd/i.test(p) ? 2 : /vhs/i.test(p) ? 1 : 0);
function caseFor(g) {
  const best = [...g.physical].sort((a, b) => RANK(b.support) - RANK(a.support))[0];
  return best ? caseOf(best.support || "DVD") : null;
}
function badges(g) {
  const b = [];
  const sup = [...new Set(g.physical.map((p) => supShort(p.support)))];
  sup.forEach((s) => b.push(`<span class="vb phy">💿 ${esc(s)}</span>`));
  [...new Set(g.digital.map((d) => SHORT[d.store] || d.store || "Numérique"))].forEach((s) => b.push(`<span class="vb dig">☁ ${esc(s)}</span>`));
  if (g.plex) b.push(`<span class="vb plx">▶ Plex${g.plex.resolution ? ` ${esc(String(g.plex.resolution).toUpperCase().replace("K", "K"))}` : ""}</span>`);
  return b.join("");
}

const seasonsOf = (g) => +(g.plex?.seasons || 0);
// saisons de la série vue par Plex par rapport au total connu (OMDb) : de quoi repérer ce qui manque
const missSeasons = (g) => (g.kind === "serie" && g.plex && +g.seasons_total > seasonsOf(g) ? +g.seasons_total - seasonsOf(g) : 0);

function draw() {
  const list = filtered();
  const P = data.plex;
  $("#vsub").textContent = `${data.counts.total} titres · ${data.counts.physical} en DVD/Blu-ray · ${data.counts.digital} achetés en ligne · ${P.configured ? `${data.counts.plex} dans Plex` : "Plex non relié"}${data.counts.both ? ` · ${data.counts.both} en double` : ""}`;
  if (!list.length && st.kind === "serie" && (P.sections || data.plex_sections || []).length) {
    const secs = data.plex_sections || [];
    const hidden = secs.filter((x) => x.type === "show" && !x.shown);
    const has = secs.some((x) => x.type === "show" && x.shown);
    $("#vgrid").innerHTML = `<div class="empty"><div class="e">📺</div><h3>Aucune série trouvée</h3><p class="muted">${hidden.length ? `Ta bibliothèque Plex « ${esc(hidden.map((x) => x.title).join(", "))} » (séries) est masquée : coche-la dans Réglages → Plex.` : has ? "Aucune série dans les bibliothèques Plex affichées. Ajoute un coffret de série en DVD / Blu-ray, ou une série achetée en ligne." : "Plex n'a aucune bibliothèque de séries."}</p><a class="btn primary" href="#/reglages">Ouvrir les Réglages</a></div>`;
    return;
  }
  if (!list.length) {
    $("#vgrid").innerHTML = `<div class="empty"><div class="e">🎬</div><h3>${st.source === "plex" && !P.configured ? "Relie Plex dans les Réglages" : "Rien ici pour l'instant"}</h3>
      <p class="muted">${st.source === "plex" && !P.configured ? "Adresse du serveur + jeton Plex : ⚙ Réglages → Plex." : st.source === "numerique" ? "« ☁ Importer mes achats » : colle la liste de tes films Apple TV, Google, Prime…" : "Scanne tes DVD et Blu-ray ou ajoute-les à la main."}</p>
      ${st.source === "plex" && !P.configured ? `<a class="btn primary" href="#/reglages">Ouvrir les Réglages</a>` : ""}</div>`;
    return;
  }
  $("#vgrid").innerHTML = `<div class="vgrid">${list.map((g, i) => `<div class="vcard" data-i="${data.items.indexOf(g)}" style="--d:${Math.min(i, 30) * 18}ms">
      <div class="vposter ${caseFor(g)?.cls || ""}" data-label="${esc(caseFor(g)?.label || "")}">${g.poster ? `<img loading="lazy" src="${esc(g.poster)}" alt="" onerror="this.remove()">` : ""}<div class="vph">${esc(g.title)}</div>
        ${g.plex?.viewed ? `<span class="vseen" title="Vu dans Plex">✓</span>` : ""}${g.kind === "serie" ? `<span class="vkind">Série${g.seasons_owned?.length === 1 ? ` · S${g.seasons_owned[0]}` : ""}</span>` : ""}${g.match != null && g.match < 0.75 ? `<span class="vcheck" title="Identification peu sûre : ouvre la fiche puis « 🔎 Corriger »">À vérifier</span>` : ""}</div>
      <div class="vt">${esc(g.title)}</div><div class="vy">${esc([g.year, g.kind === "serie" && seasonsOf(g) ? `${seasonsOf(g)} saison${seasonsOf(g) > 1 ? "s" : ""}` : g.duration ? `${g.duration} min` : ""].filter(Boolean).join(" · "))}${g.imdb ? ` · <span class="vimdb">★ ${esc(g.imdb)}</span>` : g.rt ? ` · ${rtIcon(g.rt)} ${esc(g.rt)}` : ""}</div><div class="vbs">${badges(g)}</div>${missSeasons(g) ? `<div class="vseasons">⚠ ${missSeasons(g)} saison${missSeasons(g) > 1 ? "s" : ""} manquante${missSeasons(g) > 1 ? "s" : ""}</div>` : ""}</div>`).join("")}</div>`;
  $$(".vcard").forEach((c) => (c.onclick = () => detail(data.items[+c.dataset.i])));
}

function detail(g) {
  const p = g.plex;
  const sh = sheet(`<div class="vdet">
      <div class="vdp ${caseFor(g)?.cls || ""}" data-label="${esc(caseFor(g)?.label || "")}">${g.poster ? `<img src="${esc(g.poster)}" alt="">` : "🎬"}</div>
      <div class="vdi"><h2 style="margin:0">${esc(g.title)} ${g.year ? `<span class="muted">(${esc(g.year)})</span>` : ""}</h2>
        <div class="muted" style="font-size:13.5px;margin-top:4px">${[g.kind === "serie" ? "Série" : "Film", g.rated || p?.content_rating, (p?.duration || g.duration) && `${p?.duration || g.duration} min${g.kind === "serie" ? "/ép." : ""}`, p?.seasons && `${p.seasons} saison${p.seasons > 1 ? "s" : ""}${g.seasons_total && +g.seasons_total !== +p.seasons ? ` sur ${g.seasons_total}` : ""}`, p?.episodes && `${p.episodes} épisodes`].filter(Boolean).map(esc).join(" · ")}</div>
        ${missSeasons(g) ? `<div class="vseasons">⚠ ${missSeasons(g)} saison${missSeasons(g) > 1 ? "s" : ""} manquante${missSeasons(g) > 1 ? "s" : ""} dans Plex (${g.seasons_total} au total)</div>` : ""}
        <div class="vbs" style="margin-top:8px">${badges(g)}</div>
        ${ratingsHTML(g, true) ? `<div class="rt-row">${ratingsHTML(g, true)}${g.imdb_id ? `<a class="rt-link" href="https://www.imdb.com/title/${esc(g.imdb_id)}/" target="_blank" rel="noopener">IMDb ↗</a>` : ""}</div>` : ""}
        ${(g.genres || []).length ? `<div class="vgen">${g.genres.slice(0, 6).map((x) => `<span>${esc(x)}</span>`).join("")}</div>` : ""}</div></div>
    ${g.match != null && g.match < 0.75 ? `<div class="vwarn">⚠ Identification peu sûre (${Math.round(g.match * 100)} %) : vérifie la jaquette et les infos, sinon utilise « 🔎 Corriger » sur ton exemplaire ci-dessous.</div>` : ""}
    ${g.summary ? `<p class="resume clamp" style="-webkit-line-clamp:5" onclick="this.classList.toggle('clamp')">${esc(g.summary)}</p>` : ""}
    ${(() => { const rows = [["Réalisation", g.director || (p?.directors || []).join(", ")], ["Créée par", g.creators], ["Chaîne", g.network], ["Statut", { Ended: "Terminée", Running: "En cours", "To Be Determined": "À confirmer", Canceled: "Annulée" }[g.status] || g.status], ["Saisons possédées", g.kind === "serie" && g.seasons_owned?.length ? `${g.seasons_owned.sort((a, b) => a - b).join(", ")}${g.seasons_total ? ` sur ${g.seasons_total}` : ""}` : ""], ["Distribution", g.actors], ["Scénario", g.writer], ["Pays", g.country], ["Langue", g.language], ["Studio", p?.studio], ["Sortie", g.released || p?.originally], ["Récompenses", g.awards], ["Votes IMDb", g.imdb_votes], ["Ajouté", (g.added || "").slice(0, 10)]].filter(([, v]) => v);
      return rows.length ? `<dl class="vfacts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""; })()}
    <div class="h3">Ce que tu possèdes</div>
    <div class="list">
      ${g.physical.map((x) => `<div class="svc"><a href="#/item/${x.id}">💿 ${esc(x.support || "Physique")}${x.condition ? ` · ${esc(x.condition)}` : ""}${x.value ? ` · ${(+x.value).toFixed(2).replace(".", ",")} €` : ""}</a><button class="btn sm v-fix" data-id="${x.id}">🔎 Corriger</button></div>`).join("")}
      ${g.digital.map((x) => `<div class="svc"><a href="#/item/${x.id}">☁ ${esc(x.store || "Achat numérique")} <span class="muted">· non revendable</span></a><button class="btn sm v-fix" data-id="${x.id}">🔎 Corriger</button></div>`).join("")}
      ${p ? `<div class="svc"><span>▶ Plex · ${esc(p.section)}${p.resolution ? ` · ${esc(String(p.resolution).toUpperCase())}` : ""}${p.viewed ? " · vu" : ""}</span>${p.url ? `<a class="btn sm" href="${esc(p.url)}" target="_blank" rel="noopener">Ouvrir dans Plex</a>` : ""}</div>` : ""}
    </div>
    <div class="btns" style="margin-top:14px">
      ${!g.physical.length ? `<button class="btn" id="d-phy">💿 J'ai aussi le DVD / Blu-ray</button>` : ""}
      ${!g.digital.length ? `<button class="btn" id="d-dig">☁ Je l'ai acheté en ligne</button>` : ""}
      <button class="btn primary" onclick="closeSheet()">Fermer</button></div>`);
  const pre = { category: "film", title: g.title, year: g.year, cover_url: p?.poster ? "" : g.poster, extra: { summary: g.summary || "", kind: g.kind === "serie" ? "Série" : "Film" } };
  $$(".v-fix", sh).forEach((bt) => (bt.onclick = async () => { const it = await api(`/api/items/${bt.dataset.id}`); closeSheet(true); fixSheet(it, () => load()); }));
  const b1 = $("#d-phy", sh); if (b1) b1.onclick = () => { closeSheet(true); openItemSheet({ ...pre, platform: "Blu-ray", condition: "bon" }, { onSaved: () => load() }); };
  const b2 = $("#d-dig", sh); if (b2) b2.onclick = () => { closeSheet(true); openItemSheet({ ...pre, platform: "Numérique (acheté en ligne)", extra: { ...pre.extra, store: "Apple TV (iTunes)" } }, { onSaved: () => load() }); };
}

function importSheet() {
  const sh = sheet(`<h2 style="margin-top:0">☁ Importer mes films achetés en ligne</h2>
    <p class="muted" style="font-size:13.5px;margin-top:0">Apple TV, Google, Prime Video… n'ont pas d'accès ouvert à tes achats. Colle simplement la liste de tes titres (un par ligne, « Titre (2010) » accepté) ou importe un fichier CSV d'export. Les affiches et résumés sont ajoutés tout seuls (clé TMDB gratuite dans les Réglages).</p>
    <div class="form"><div class="field"><label>Acheté sur</label><select class="input" id="i-store">${STORES.map((s) => `<option>${esc(s)}</option>`).join("")}</select></div>
      <div class="field"><label>Fichier CSV (facultatif)</label><input class="input" type="file" id="i-file" accept=".csv,.txt,text/csv,text/plain"></div>
      <div class="field full"><label>Titres</label><textarea class="input" id="i-text" rows="9" placeholder="Inception (2010)&#10;Le Seigneur des anneaux : La Communauté de l'anneau&#10;Interstellar"></textarea></div></div>
    <details style="margin:6px 0 10px;font-size:13px" class="muted"><summary style="cursor:pointer">Où trouver la liste de mes achats ?</summary>
      <p><b>Apple TV / iTunes</b> : app TV → Bibliothèque → Films achetés (ou sur Mac : app TV → Bibliothèque). Pour un fichier complet : privacy.apple.com → « Obtenir une copie de vos données » → <i>Informations des services multimédias Apple</i> ; le fichier d'historique d'achats (CSV) s'importe tel quel.</p>
      <p><b>Google TV / Play Films</b> : takeout.google.com → « Google Play Films et séries » ou « Achats ».</p>
      <p><b>Prime Video, Rakuten, Orange, Canal…</b> : rubrique « Mes achats / Ma vidéothèque » de l'appli, puis copie les titres.</p></details>
    <div class="btns"><button class="btn" onclick="closeSheet()">Annuler</button><button class="btn primary" id="i-go">Importer</button></div>`);
  $("#i-file", sh).onchange = async (e) => { const f = e.target.files[0]; if (f) $("#i-text", sh).value = await f.text(); };
  $("#i-go", sh).onclick = async (e) => {
    const text = $("#i-text", sh).value.trim();
    if (!text) return toast("Colle au moins un titre");
    e.target.disabled = true; e.target.textContent = "Import…";
    try {
      const r = await api("/api/import/numerique", { method: "POST", body: { store: $("#i-store", sh).value, text } });
      closeSheet();
      toast(`${r.created} titre${r.created > 1 ? "s" : ""} ajouté${r.created > 1 ? "s" : ""}${r.skipped ? ` · ${r.skipped} déjà présent${r.skipped > 1 ? "s" : ""}` : ""}`);
      st.source = "numerique"; localStorage.setItem("cm.vsrc", "numerique");
      viewVideo();
    } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = "Importer"; }
  };
}
