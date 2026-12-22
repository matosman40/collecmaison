import { ic } from "./core.js";
// Scanner une étagère : une ou plusieurs photos -> tous les livres lus sur les tranches, regroupés par série
import { $, $$, api, esc, toast, cat, S } from "./core.js";

let found = [];   // livres trouvés (toutes photos confondues)

export function drawShelf(box) {
  box.innerHTML = `<div class="panel">
      <h3 style="margin-top:0">${ic("series")} Ajouter plusieurs livres d'un coup</h3>
      <p class="muted" style="margin-top:0;font-size:13.5px">Prends en photo une rangée de ta bibliothèque, <b>tranches bien de face</b>, une étagère à la fois, sans contre-jour.
        CollecMaison lit chaque tranche, retrouve le livre et range les tomes d'une même série ensemble. Tu vérifies, puis tu ajoutes tout.</p>
      <div class="btns" style="justify-content:flex-start;flex-wrap:wrap">
        <label class="btn primary" style="cursor:pointer">${ic("camera")} Prendre une photo<input type="file" accept="image/*" capture="environment" id="sh-cam" hidden></label>
        <label class="btn" style="cursor:pointer">${ic("image")} Choisir des photos<input type="file" accept="image/*" multiple id="sh-files" hidden></label>
        <button class="btn" id="sh-list">${ic("list")} Coller une liste</button>
        ${found.length ? `<button class="btn ghost" id="sh-clear">Tout effacer</button>` : ""}</div>
      ${S.meta?.services?.gemini ? `<p class="muted" style="font-size:12.5px;margin:10px 0 0">✓ Lecture des photos par Google Gemini.</p>`
        : `<p class="muted" style="font-size:12.5px;margin:10px 0 0">Astuce : avec une clé <b>Google Gemini</b> gratuite (${ic("gear")} Réglages → Reconnaissance photo), les photos sombres ou les tranches fines sont bien mieux lues, numéros de tome compris.</p>`}
      <div id="sh-paste" class="hidden" style="margin-top:12px">
        <p class="muted" style="font-size:12.5px;margin:0 0 6px">Une ligne par livre ou par série : <code>Titre ; tomes ; catégorie</code>. Ex. : <code>One Piece ; 1-35, 67 ; manga</code> · <code>Fondation ; Isaac Asimov</code> · <code>Inception ; blu-ray</code></p>
        <textarea class="input" id="sh-text" rows="8" placeholder="Bleach ; 2, 3, 6-8 ; manga&#10;Le Trône de fer l'intégrale 1 ; George R.R. Martin&#10;Jurassic Park Ultimate Trilogy ; blu-ray"></textarea>
        <div class="btns" style="justify-content:flex-start"><button class="btn primary" id="sh-go">Rechercher ces titres</button></div></div>
      <div id="sh-prog" style="margin-top:10px"></div></div>
    <div id="sh-res"></div>`;
  const go = (files) => run([...files]);
  $("#sh-cam", box).onchange = (e) => go(e.target.files);
  $("#sh-files", box).onchange = (e) => go(e.target.files);
  const cl = $("#sh-clear", box); if (cl) cl.onclick = () => { found = []; drawShelf(box); };
  $("#sh-list", box).onclick = () => $("#sh-paste", box).classList.toggle("hidden");
  $("#sh-go", box).onclick = async (e) => {
    const text = $("#sh-text", box).value.trim(); if (!text) return toast("Colle au moins une ligne");
    e.target.disabled = true; $("#sh-prog").innerHTML = `<div class="row" style="gap:10px"><div class="spinner" style="margin:0;width:22px;height:22px"></div><span class="muted">Recherche des titres…</span></div>`;
    try { const d = await api("/api/shelf/text", { method: "POST", body: { text } }); add(d.books); $("#sh-text", box).value = ""; $("#sh-prog").innerHTML = `<span class="muted">${d.books.length} élément${d.books.length > 1 ? "s" : ""} prêt${d.books.length > 1 ? "s" : ""} : vérifie puis ajoute.</span>`; }
    catch (err) { toast(err.message); $("#sh-prog").innerHTML = ""; }
    e.target.disabled = false; render();
  };
  render();
}

async function run(files) {
  const prog = $("#sh-prog");
  for (let i = 0; i < files.length; i++) {
    prog.innerHTML = `<div class="row" style="gap:10px"><div class="spinner" style="margin:0;width:22px;height:22px"></div><span class="muted">Photo ${i + 1}/${files.length} : lecture des tranches… (10 à 40 s)</span></div>`;
    const fd = new FormData(); fd.append("file", files[i]);
    try {
      const r = await fetch("/api/shelf", { method: "POST", body: fd });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || `erreur ${r.status}`);
      add(d.books);
      if (d.warning) toast(`Gemini indisponible (${d.warning}) : lecture intégrée utilisée`);
      toast(`${d.books.length} livre${d.books.length > 1 ? "s" : ""} repéré${d.books.length > 1 ? "s" : ""} sur la photo ${i + 1}`);
    } catch (e) { toast(e.message); }
    render();
  }
  prog.innerHTML = found.length ? `<span class="muted">Vérifie la liste : décoche ce qui est faux, corrige un titre si besoin, puis ajoute.</span>` : `<span class="ko">Aucune tranche lisible. Rapproche-toi (une étagère par photo), évite les reflets et le flou.</span>`;
}

function add(books) {
  const known = new Set(found.map((b) => key(b)));
  books.forEach((b) => { b.sel = !!b.match && !b.owned_id; b.uid = Math.random().toString(36).slice(2); if (!known.has(key(b))) { known.add(key(b)); found.push(b); } });
}
const key = (b) => ((b.match?.title || b.raw) + "|" + (b.volume || "")).toLowerCase().replace(/[^a-z0-9|]/g, "");

function groups() {
  const g = new Map();
  for (const b of found) {
    const s = (b.series || b.match?.title || b.raw || "").trim();
    const k = s.toLowerCase();
    if (!g.has(k)) g.set(k, { name: s, books: [] });
    g.get(k).books.push(b);
  }
  return [...g.values()].map((x) => ({ ...x, books: x.books.sort((a, b) => (+a.volume || 0) - (+b.volume || 0)) }))
    .sort((a, b) => b.books.length - a.books.length || a.name.localeCompare(b.name));
}

function render() {
  const box = $("#sh-res");
  if (!box) return;
  if (!found.length) { box.innerHTML = ""; return; }
  const sel = found.filter((b) => b.sel).length;
  box.innerHTML = `<div class="panel"><div class="row" style="margin-bottom:8px"><h3 class="grow" style="margin:0">${found.length} livre${found.length > 1 ? "s" : ""} lu${found.length > 1 ? "s" : ""}</h3>
      <button class="btn sm" id="sh-all">${sel === found.length ? "Tout décocher" : "Tout cocher"}</button></div>
    ${groups().map((g) => `<div class="sh-grp">${g.books.length > 1 ? `<div class="sh-gh">${ic("series")} ${esc(g.name)} <span class="muted">· ${g.books.length} tomes${g.books.some((b) => b.volume) ? ` (${g.books.map((b) => b.volume).filter(Boolean).join(", ")})` : ""}</span></div>` : ""}
      ${g.books.map((b) => row(b)).join("")}</div>`).join("")}
    <div class="btns" style="position:sticky;bottom:calc(var(--nav-h) + var(--safe-b) + 8px)"><button class="btn primary" id="sh-add" ${sel ? "" : "disabled"}>${ic("plus")} Ajouter ${sel} livre${sel > 1 ? "s" : ""}</button></div></div>`;
  $$(".sh-row input[type=checkbox]", box).forEach((c) => (c.onchange = () => { byUid(c.dataset.u).sel = c.checked; render(); }));
  $$(".sh-row input.sh-t", box).forEach((i) => (i.onchange = () => { const b = byUid(i.dataset.u); b.match = { ...(b.match || { category: "livre" }), title: i.value }; b.sel = true; render(); }));
  $$(".sh-row input.sh-v", box).forEach((i) => (i.onchange = () => { const b = byUid(i.dataset.u); b.volume = i.value; if (b.match) b.match.volume = i.value; render(); }));
  $$(".sh-row select", box).forEach((s) => (s.onchange = () => { const b = byUid(s.dataset.u); b.match = { ...(b.match || { title: b.raw }), category: s.value }; }));
  $("#sh-all", box).onclick = () => { const v = sel !== found.length; found.forEach((b) => (b.sel = v)); render(); };
  $("#sh-add", box).onclick = addAll;
}

const byUid = (u) => found.find((b) => b.uid === u);
const CATS = ["livre", "manga", "bd", "livre_enfant", "livre_bebe", "magazine", "film", "jeu_video", "jouet", "jeu_societe", "console", "autre"];

function row(b) {
  const m = b.match || {};
  const conf = !b.match ? "lo" : b.score >= 0.6 ? "hi" : "mid";
  return `<div class="sh-row ${b.sel ? "on" : ""}">
    <input type="checkbox" data-u="${b.uid}" ${b.sel ? "checked" : ""}>
    <div class="sh-cv">${m.cover_url ? `<img src="${esc(m.cover_url)}" onerror="this.remove()">` : cat(m.category || "livre").icon}</div>
    <div class="sh-tx">
      ${b.thumb ? `<img class="sh-spine" src="${b.thumb}" alt="tranche lue" title="Tranche lue : ${esc(b.raw)}">` : `<div class="muted" style="font-size:11.5px">Lu : « ${esc(b.raw)} »</div>`}
      <input class="input sh-t" data-u="${b.uid}" value="${esc(m.title || b.raw)}">
      <div class="sh-meta"><select class="input" data-u="${b.uid}">${CATS.map((c) => `<option value="${c}" ${(m.category || "livre") === c ? "selected" : ""}>${cat(c).icon} ${cat(c).label}</option>`).join("")}</select>
        <input class="input sh-v" data-u="${b.uid}" placeholder="Tome" value="${esc(b.volume || m.volume || "")}" inputmode="numeric">
        <span class="muted">${esc([m.subtitle, m.publisher, m.year].filter(Boolean).join(" · "))}</span>
        <span class="sh-c ${conf}">${conf === "hi" ? "sûr" : conf === "mid" ? "à vérifier" : "non trouvé"}</span>
        ${b.owned_id ? `<a class="sh-c own" href="#/item/${b.owned_id}">déjà chez toi</a>` : ""}</div></div></div>`;
}

async function addAll(e) {
  const list = found.filter((b) => b.sel);
  e.target.disabled = true;
  let n = 0;
  for (const b of list) {
    const m = b.match || { title: b.raw, category: "livre" };
    e.target.textContent = `Ajout ${n + 1}/${list.length}…`;
    try {
      const vol = b.volume || m.volume || "";
      await api("/api/items", { method: "POST", body: { ...m, cover_url: vol && (m.category || "livre") !== "film" ? "" : m.cover_url || "", title: m.title || b.raw, volume: (m.category || "livre") === "film" ? "" : b.volume || m.volume || "", category: m.category || "livre", platform: m.platform || "",
        condition: "bon", status: "owned", source: m.source || "etagere", extra: { ...(m.extra || {}), series: b.series || (m.extra || {}).series || "" } } });
      n++;
    } catch (err) {}
  }
  found = found.filter((b) => !b.sel);
  dispatchEvent(new Event("cm:changed"));
  toast(`${n} livre${n > 1 ? "s" : ""} ajouté${n > 1 ? "s" : ""} à ta bibliothèque — fiches et valeurs complétées en arrière-plan`);
  render();
}
