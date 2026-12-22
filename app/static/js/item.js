// Fiche objet + formulaire (champs adaptés à chaque type d'objet)
import { spineHTML, tintSpines } from "./spines.js";
import { analyseSheet } from "./quality.js";
import { ambient } from "./ambient.js";
import { shelve } from "./motion.js";
import { $, $$, S, api, esc, eur, toast, sheet, closeSheet, ic, cat, condsFor, condLabel, condClass, complLabel, statusLabel, coverSrc, coefFor,
  pickerHTML, bindPicker, chartSVG, linksHTML, quickLinks, searchQueryFor, trioHTML, shapeFor, tilt, shrink, lightbox, round2, view, caseOf, volLabel, popover, fakeCover } from "./core.js";

const getVal = (it, key) => (key.startsWith("x.") ? (it.extra || {})[key.slice(2)] : it[key]);
const optLabel = (f, o) => (f.key === "completeness" ? complLabel(o) : f.key === "game" ? (S.meta.card_games.find((g) => g.id === o)?.label || o) : f.key === "finish" ? ({ "": "Normale", holo: "Holo", reverse: "Reverse", foil: "Foil" }[o] ?? o) : o);

function fieldHTML(f, it) {
  const v = getVal(it, f.key) ?? "";
  const name = `name="${esc(f.key)}"`;
  let input;
  if (f.type === "select") input = `<select class="input" ${name}><option value="">—</option>${f.options.filter((o) => o !== "").map((o) => `<option value="${esc(o)}" ${String(v) === String(o) ? "selected" : ""}>${esc(optLabel(f, o))}</option>`).join("")}</select>`;
  else if (f.type === "textarea") input = `<textarea class="input" ${name}>${esc(v)}</textarea>`;
  else input = `<input class="input" ${name} value="${esc(v)}" ${f.type === "number" ? 'inputmode="decimal"' : ""}>`;
  return `<div class="field ${f.half && f.type !== "textarea" ? "" : "full"}"><label>${esc(f.label)}</label>${input}</div>`;
}

export function itemFormHTML(it) {
  const c = it.category || "autre";
  const opt = (list, sel) => list.map((o) => `<option value="${o.id}" ${o.id === sel ? "selected" : ""}>${esc(o.label)}</option>`).join("");
  const fields = S.meta.fields[c] || [];
  return `<div class="form" id="item-form">
    <div class="field full"><label>Type d'objet</label><select class="input" name="category">${opt(S.meta.categories.map((x) => ({ id: x.id, label: `${x.emoji}  ${x.label}` })), c)}</select></div>
    <div class="field full"><label>Titre / nom *</label><input class="input" name="title" value="${esc(it.title)}"></div>
    ${fields.filter((f) => !["x.summary", "x.genres", "completeness"].includes(f.key)).map((f) => fieldHTML(f, it)).join("")}
    ${c !== "carte" ? `<div class="field"><label>Code-barres / ISBN</label><input class="input" name="barcode" value="${esc(it.barcode)}" inputmode="numeric"></div>` : ""}
    <div class="form-sec">État</div>
    <div class="field full">${pickerHTML(condsFor(c), it.condition || (c === "carte" ? "NM" : "bon"), "cond")}</div>
    ${fields.some((f) => f.key === "completeness") ? fieldHTML(fields.find((f) => f.key === "completeness"), it) : ""}
    <div class="form-sec">Mon exemplaire</div>
    <div class="field"><label>Quantité</label><input class="input" name="quantity" type="number" min="1" value="${esc(it.quantity || 1)}" inputmode="numeric"></div>
    <div class="field"><label>Statut</label><select class="input" name="status">${opt(S.meta.statuses, it.status || "owned")}</select></div>
    <div class="field"><label>Prix d'achat (€)</label><input class="input" name="purchase_price" value="${esc(it.purchase_price ?? "")}" inputmode="decimal"></div>
    <div class="field"><label>Date d'achat</label><input class="input" name="purchase_date" type="date" value="${esc(it.purchase_date)}"></div>
    <div class="field"><label>Valeur estimée (€/unité)</label><input class="input" name="estimated_value" value="${esc(it.estimated_value ?? "")}" inputmode="decimal" placeholder="automatique"></div>
    <div class="field"><label>Rangement</label><input class="input" name="location" value="${esc(it.location)}" list="locs" placeholder="Salon, étagère 2…"><datalist id="locs"></datalist></div>
    ${it.status === "sold" ? `<div class="field"><label>Prix de vente (€)</label><input class="input" name="sale_price" value="${esc(it.sale_price ?? "")}" inputmode="decimal"></div>` : ""}
    <div class="form-sec">Description</div>
    ${fields.filter((f) => ["x.genres", "x.summary"].includes(f.key)).map((f) => fieldHTML(f, it)).join("")}
    <div class="field full"><label>Image (adresse web)</label><input class="input" name="cover_url" value="${esc(it.cover_url)}" placeholder="https://… (sinon trouvée automatiquement)"></div>
    <div class="field full"><label>Notes perso (défauts, dédicace, provenance…)</label><textarea class="input" name="notes">${esc(it.notes)}</textarea></div>
  </div>`;
}

export function readItemForm(root) {
  const form = $("#item-form", root), d = { extra: {} };
  $$("input[name], select[name], textarea[name]", form).forEach((el) => {
    const v = el.value.trim();
    if (el.name.startsWith("x.")) d.extra[el.name.slice(2)] = v; else d[el.name] = v;
  });
  const p = $(".picker.cond", form); if (p) d.condition = p.dataset.value || "";
  ["purchase_price", "estimated_value", "sale_price"].forEach((k) => { if (k in d) d[k] = d[k] === "" ? null : parseFloat(String(d[k]).replace(",", ".")); });
  d.quantity = parseInt(d.quantity || "1", 10) || 1;
  return d;
}

function bindForm(sh, data, rerender) {
  $('[name="category"]', sh).onchange = (e) => {
    const cur = readItemForm(sh);
    const nd = { ...data, ...cur, extra: { ...(data.extra || {}), ...cur.extra }, category: e.target.value };
    if ((nd.category === "carte") !== (data.category === "carte")) nd.condition = nd.category === "carte" ? "NM" : "bon";
    rerender(nd);
  };
  bindPicker($(".picker.cond", sh));
  api("/api/locations").then((l) => { const dl = $("#locs", sh); if (dl) dl.innerHTML = l.map((x) => `<option value="${esc(x)}">`).join(""); }).catch(() => {});
}

export function openItemSheet(prefill, { title = "Ajouter à ma bibliothèque", onSaved } = {}) {
  let data = { quantity: 1, status: "owned", extra: {}, ...prefill };
  const sh = sheet("");
  const render = (d) => {
    data = d;
    sh.innerHTML = `<div class="grip"></div><h2>${esc(title)}</h2>${itemFormHTML(d)}
      <div class="btns" style="margin-top:18px;position:sticky;bottom:0;padding:10px 0 4px;background:var(--bg2)"><button class="btn ghost" id="f-cancel">Annuler</button><button class="btn primary" id="f-save">Enregistrer</button></div>`;
    bindForm(sh, d, render);
    $("#f-cancel", sh).onclick = () => closeSheet();
    $("#f-save", sh).onclick = save;
  };
  const save = async () => {
    const f = readItemForm(sh);
    const d = { ...data, ...f, extra: { ...(data.extra || {}), ...Object.fromEntries(Object.entries(f.extra).filter(([, v]) => v !== "")) } };
    if (!d.title) return toast("Il faut au moins un titre");
    if (d.market_value && (d.estimated_value === null || d.estimated_value === data.estimated_value)) d.estimated_value = round2(d.market_value * coefFor(d.category, d.condition, d.completeness));
    try {
      const saved = await api("/api/items", { method: "POST", body: d });
      closeSheet();
      toast(d.status === "wishlist" ? "Ajouté à tes envies " : "Rangé dans ta bibliothèque ✓");
      window.dispatchEvent(new Event("cm:changed"));
      if (onSaved && d.status !== "wishlist") shelve(coverSrc(saved));
      onSaved ? onSaved(saved) : (location.hash = `#/item/${saved.id}`);
    } catch (e) { toast("Erreur : " + e.message); }
  };
  render(data);
}

function editSheet(it, done) {
  let data = it;
  const sh = sheet("");
  const render = (d) => {
    data = d;
    sh.innerHTML = `<div class="grip"></div><h2>Modifier</h2>${itemFormHTML(d)}
      <div class="btns" style="margin-top:18px;position:sticky;bottom:0;padding:10px 0 4px;background:var(--bg2)"><button class="btn ghost" id="f-cancel">Annuler</button><button class="btn primary" id="f-save">Enregistrer</button></div>`;
    bindForm(sh, d, render);
    $("#f-cancel", sh).onclick = () => closeSheet();
    $("#f-save", sh).onclick = async () => {
      const f = readItemForm(sh);
      if (f.estimated_value === it.estimated_value) delete f.estimated_value;
      try { await api(`/api/items/${it.id}`, { method: "PUT", body: f }); closeSheet(); toast("Enregistré ✓"); window.dispatchEvent(new Event("cm:changed")); done(); }
      catch (e) { toast("Erreur : " + e.message); }
    };
  };
  render(data);
}

// ------------------------------------------------------------ fiche
export async function viewItem(id) {
  const v = view();
  v.innerHTML = `<div class="spinner"></div>`;
  let it;
  try { it = await api(`/api/items/${id}`); } catch (e) { v.innerHTML = `<div class="empty"><div class="e">${ic("search")}</div><h3>Objet introuvable</h3></div>`; return; }
  const c = it.category, x = it.extra || {}, shape = shapeFor(c);
  const src = coverSrc(it);
  const fields = (S.meta.fields[c] || []).filter((f) => !["x.summary", "x.tracklist"].includes(f.key));
  const kv = [["Type", `${cat(c).icon} ${esc(cat(c).label)}`],
    ...fields.map((f) => { const val = getVal(it, f.key); return val ? [esc(f.label), esc(optLabel(f, val))] : null; }).filter(Boolean),
    x.product_url && ["Fiche du magasin", `<a href="${esc(x.product_url)}" target="_blank" rel="noopener">${esc(new URL(x.product_url).hostname.replace("www.", ""))} ${ic("ext")}</a>`],
    it.barcode && ["Code-barres", esc(it.barcode)], it.location && ["Rangement", esc(it.location)], ["Statut", esc(statusLabel(it.status))],
    it.purchase_price != null && ["Acheté", eur(it.purchase_price) + (it.purchase_date ? ` le ${new Date(it.purchase_date).toLocaleDateString("fr-FR")}` : "")],
    it.status === "sold" && it.sale_price != null && ["Vendu", eur(it.sale_price)], ["Ajouté le", esc((it.created_at || "").slice(0, 10).split("-").reverse().join("/"))]].filter(Boolean);
  const gain = it.estimated_value != null && it.purchase_price != null ? (it.estimated_value - it.purchase_price) * it.quantity : null;
  // bouton principal : ce qu'on a le plus de chances de vouloir faire avec cet objet
  const BOOK = ["livre", "manga", "bd", "livre_enfant", "livre_bebe", "magazine"].includes(c);
  const mainAct = (l) => (it.status === "wishlist" ? `<button class="btn primary" id="b-got">${ic("check")} Je l'ai trouvé</button>`
    : it.status === "for_sale" ? `<button class="btn primary" data-m="sold">${ic("euro")} Marquer comme vendu</button>`
    : l?.book ? `<a class="btn primary" href="#/lire/${l.book.id}">${ic("play")} ${l.book.page && !l.book.completed ? `Reprendre page ${l.book.page}` : l.book.completed ? "Relire" : "Lire"}</a>`
    : l?.series ? `<a class="btn primary" href="#/serie/${l.series.category}/${encodeURIComponent(l.series.key)}">${ic("series")} Voir la série</a>`
    : it.status === "sold" || (BOOK && !l) ? "" : `<button class="btn primary" data-m="sell">${ic("tag")} Mettre en vente</button>`);
  v.innerHTML = `
    <div class="hero"><div class="blur" style="background-image:url('${esc(x.backdrop || src)}')"></div>
      <div class="in"><div class="cover3d"><div class="cv ${shape} ${["box", "card"].includes(shape) ? "contain" : ""} ${c === "film" ? caseOf(it.platform)?.cls || "" : ""}" data-label="${c === "film" ? esc(caseOf(it.platform)?.label || "") : ""}" id="cv">${src ? `<img src="${esc(src)}" alt="">` : fakeCover(it.title, it.subtitle)}<div class="shine"></div></div></div>
        <div><span class="back" onclick="history.length > 1 ? history.back() : (location.hash='#/biblio')">${ic("back", 'style="width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2"')} Retour</span>
          <h1>${esc(it.title)}${volLabel(it.title, it.volume) ? ` <span class="muted" style="font-weight:400">${esc(volLabel(it.title, it.volume))}</span>` : ""}</h1>
          <div class="by">${esc([it.subtitle, it.platform, it.publisher, it.year].filter(Boolean).join(" · "))}</div>
          <div class="badges">${it.condition ? `<span class="badge ${condClass(it.condition)}">${esc(condLabel(it.condition))}</span>` : ""}${it.completeness ? `<span class="badge">${esc(complLabel(it.completeness))}</span>` : ""}
            ${x.verified ? `<span class="badge ok" title="Fiche vérifiée le ${esc(x.verified.at || "")} : plus modifiée automatiquement">${ic("check")} Vérifiée</span>` : ""}${(x.ratings || []).map((r) => `<span class="badge" title="${esc(r.source)}">★ ${(r.scale === 5 ? r.value : r.scale === 100 ? r.value / 20 : r.value / 2).toFixed(1)}/5</span>`).join("")}${it.quantity > 1 ? `<span class="badge">×${it.quantity}</span>` : ""}${it.grading ? `<span class="badge sky">${esc(it.grading)}</span>` : ""}${it.status !== "owned" ? `<span class="badge sky">${esc(statusLabel(it.status))}</span>` : ""}${it.location ? `<span class="badge">${ic("pin")} ${esc(it.location)}</span>` : ""}</div>
          ${it.estimated_value != null && it.status !== "sold" ? `<button class="hero-val" id="b-val" title="Voir le détail du prix"><b>${eur(it.estimated_value * (it.quantity || 1))}</b><span>${it.quantity > 1 ? `les ${it.quantity}` : "valeur estimée"}</span>${gain != null && Math.abs(gain) >= 0.01 ? `<em class="${gain >= 0 ? "pos" : "neg"}">${gain > 0 ? "+" : ""}${eur(gain)}</em>` : ""}</button>` : ""}
          <div id="b-serie"></div>
          <div class="hero-act"><span id="b-main">${mainAct()}</span><button class="btn" id="b-edit">${ic("edit")} Modifier</button><button class="btn sq" id="b-more" aria-label="Autres actions" title="Autres actions">${ic("more")}</button></div></div></div></div>
    <div class="detail"><div>
      ${x.summary ? `<div class="panel"><h3>Résumé</h3><div class="resume clamp" onclick="this.classList.toggle('clamp')">${esc(x.summary)}</div>${x.genres ? `<div class="row" style="margin-top:12px">${x.genres.split(/,\s*/).slice(0, 8).map((g) => `<span class="badge">${esc(g)}</span>`).join("")}</div>` : ""}</div>` : ""}
      ${!src ? `<div class="panel"><h3>${ic("image")} Choisir une image</h3><div id="img-box"></div></div>` : ""}
      <div class="panel"><h3>Informations</h3><dl class="kv">${kv.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join("")}</dl></div>
      ${x.tracklist ? `<div class="panel"><h3>Titres</h3><div class="tracklist">${esc(x.tracklist)}</div></div>` : ""}
      ${it.notes ? `<div class="panel"><h3>Mes notes</h3><div class="resume">${esc(it.notes)}</div></div>` : ""}
      ${["livre", "manga", "bd", "livre_enfant", "livre_bebe", "magazine", "cd", "vinyle", "film", "jeu_video"].includes(c) ? `<div class="panel"><h3>Tranche</h3>
        <div class="spine-preview" id="sp-prev"><div class="spine-row" style="padding:0">${spineHTML(it, 1.3)}</div>
          <div><p class="muted" style="margin:0 0 10px;font-size:13px">${(it.extra || {}).spine ? "Photo de la vraie tranche." : "Dessinée d'après la couverture. Pour la vraie, photographie la tranche du livre (bien droite, cadrée serré)."}</p>
          <div class="row"><label class="btn sm">${ic("camera")} Photo de la tranche<input type="file" accept="image/*" capture="environment" hidden id="sp-in"></label>${(it.extra || {}).spine ? `<button class="btn sm ghost" id="sp-del">Revenir à la tranche dessinée</button>` : ""}</div></div></div></div>` : ""}
      <div class="panel"><h3>Photos de mon exemplaire</h3><div class="photos" id="photos">
        ${it.photos.map((p) => `<div class="ph"><img src="/media/photos/${encodeURIComponent(p.filename)}" loading="lazy"><button data-pid="${p.id}" title="Supprimer">✕</button></div>`).join("")}
        <label class="add">${ic("camera")}<br>Ajouter<input type="file" accept="image/*" multiple hidden id="ph-in"></label></div></div>
    </div><div>
      <div class="value-card"><h3>${it.estimated_value != null ? "Détail du prix" : "Valeur estimée"}</h3>${it.estimated_value != null && it.quantity > 1 ? `<div class="line">Un exemplaire : <b style="color:var(--text)">${eur(it.estimated_value)}</b></div>` : ""}
        ${it.quantity > 1 && it.estimated_value != null ? `<div class="line">Total ×${it.quantity} : <b style="color:var(--text)">${eur(it.estimated_value * it.quantity)}</b></div>` : ""}
        ${it.market_value != null ? `<div class="line">Prix du marché ${eur(it.market_value)} × état ${coefFor(c, it.condition, it.completeness).toFixed(2)}</div>` : ""}
        ${gain != null ? `<div class="line ${gain >= 0 ? "pos" : "neg"}" style="font-weight:650;margin-top:4px">${gain >= 0 ? "▲ +" : "▼ "}${eur(gain)} par rapport au prix d'achat</div>` : ""}
        <div class="src">${esc(it.value_source || (it.estimated_value != null ? "Valeur saisie à la main" : "Pas encore de prix automatique"))}${it.value_updated_at ? ` · ${esc(it.value_updated_at)}` : ""}</div>
        ${it.estimated_value ? trioHTML(it.estimated_value, true) : ""}
        ${chartSVG(it.history.map((h) => h.estimated_value))}
        <div class="row" style="margin-top:12px;position:relative;z-index:1"><button class="btn sm" id="b-ref">${ic("refresh")} Actualiser le prix</button><button class="btn sm" id="b-enr">${ic("star")} Infos & image</button></div></div>
      <div class="panel"><h3>Prix réels en occasion</h3>${linksHTML(quickLinks(searchQueryFor(it), c, it.game))}</div>
    </div></div>`;
  ambient($(".hero", v), src); tilt($("#cv"));
  const bindMain = () => { const m = $("#b-main [data-m]"); if (m) m.onclick = () => (m.dataset.m === "sold" ? sold() : forSale()); };
  bindMain();
  if (BOOK) api(`/api/items/${id}/links`).catch(() => ({})).then((l) => {
    const el = $("#b-main"); if (!el || el.closest("main, body") !== $("#b-serie")?.closest("main, body")) return;
    if (it.status !== "wishlist") { el.innerHTML = mainAct(l); bindMain(); }
    if (l.series?.missing && it.status !== "sold") $("#b-serie").innerHTML = `<a class="hero-miss" href="#/serie/${l.series.category}/${encodeURIComponent(l.series.key)}">${ic("warn")}<span>${l.series.missing === 1 ? "Il manque 1 tome" : `Il manque ${l.series.missing} tomes`} à ta série</span><b>Compléter</b></a>`;
  });
  if ($("#b-val")) $("#b-val").onclick = () => $(".value-card").scrollIntoView({ behavior: "smooth", block: "center" });
  $("#b-more").onclick = (e) => popover(e.currentTarget, [
    { icon: "fix", label: "Corriger titre et jaquette", on: () => fixSheet(it, reload) },
    ["livre", "manga", "bd", "livre_enfant", "livre_bebe"].includes(c) && { icon: "refresh", label: "Réanalyser la fiche", on: () => analyseSheet(it, reload) },
    it.status !== "wishlist" && it.status !== "sold" && { icon: "tag", label: it.status === "for_sale" ? "Retirer de la vente" : "Mettre en vente", on: () => forSale() },
    it.status !== "sold" && it.status !== "wishlist" && { icon: "euro", label: "Marquer comme vendu", on: () => sold() },
    { icon: "copy", label: "Dupliquer", on: () => dup() }, { icon: "trash", label: "Supprimer", danger: true, on: () => del() }]);
  if (src) $("#cv").onclick = () => lightbox(src);
  const reload = () => viewItem(id);
  const put = async (body, msg) => { await api(`/api/items/${id}`, { method: "PUT", body }); toast(msg); window.dispatchEvent(new Event("cm:changed")); reload(); };
  $("#b-ref").onclick = async (e) => { e.target.disabled = true; e.target.textContent = "Recherche…";
    try { const r = await api(`/api/items/${id}/refresh`, { method: "POST" }); toast(r.estimate.market ? `Nouvelle valeur : ${eur(r.estimate.adjusted)}` : "Pas de prix trouvé automatiquement : regarde les ventes réelles"); reload(); } catch (err) { toast(err.message); e.target.disabled = false; } };
  $("#b-enr").onclick = async (e) => { e.target.disabled = true; e.target.textContent = "Recherche…";
    try { await api(`/api/items/${id}/enrich`, { method: "POST" }); toast("Fiche complétée "); reload(); } catch (err) { toast(err.message); e.target.disabled = false; } };
  $("#b-edit").onclick = () => editSheet(it, reload);
  if ($("#img-box")) loadImageChoices($("#img-box"), it, reload);
  const sold = () => {
    const sh = sheet(`<h2>Marquer comme vendu</h2><div class="field"><label>Prix de vente (€)</label><input class="input" id="sp" inputmode="decimal" value="${esc(it.estimated_value ?? "")}"></div>
      <div class="btns" style="margin-top:14px"><button class="btn ghost" onclick="closeSheet()">Annuler</button><button class="btn primary" id="sp-ok">Valider</button></div>`);
    $("#sp-ok", sh).onclick = () => { closeSheet(); put({ status: "sold", sale_price: parseFloat($("#sp", sh).value.replace(",", ".")) || null }, "Vente enregistrée "); };
  };
  const forSale = () => put({ status: it.status === "for_sale" ? "owned" : "for_sale" }, it.status === "for_sale" ? "Retiré de la vente" : "En vente ");
  const bg = $("#b-got"); if (bg) bg.onclick = () => put({ status: "owned", purchase_date: new Date().toISOString().slice(0, 10) }, "Bienvenue dans la bibliothèque ✓");
  const dup = async () => { const n = await api(`/api/items/${id}/duplicate`, { method: "POST" }); toast("Copie créée"); location.hash = `#/item/${n.id}`; };
  const del = () => {
    const sh = sheet(`<h2>Supprimer « ${esc(it.title)} » ?</h2><p class="muted">L'objet, ses photos et son historique de prix seront effacés définitivement.</p>
      <div class="btns" style="margin-top:14px"><button class="btn ghost" onclick="closeSheet()">Annuler</button><button class="btn danger" id="del-ok">Supprimer</button></div>`);
    $("#del-ok", sh).onclick = async () => { await api(`/api/items/${id}`, { method: "DELETE" }); closeSheet(); toast("Supprimé"); window.dispatchEvent(new Event("cm:changed")); location.hash = "#/biblio"; };
  };
  tintSpines(document);
  const spIn = $("#sp-in");
  if (spIn) spIn.onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    toast("Envoi de la tranche…");
    const fd = new FormData(); fd.append("file", await shrink(f), "spine.jpg");
    try { await api(`/api/items/${id}/spine`, { method: "POST", body: fd }); window.dispatchEvent(new Event("cm:changed")); reload(); } catch (err) { toast(err.message); }
  };
  const spDel = $("#sp-del"); if (spDel) spDel.onclick = async () => { await api(`/api/items/${id}/spine`, { method: "DELETE" }); window.dispatchEvent(new Event("cm:changed")); reload(); };
  $("#ph-in").onchange = async (e) => {
    const files = [...e.target.files];
    for (const [i, f] of files.entries()) {
      toast(`Envoi de la photo ${i + 1}/${files.length}…`);
      const fd = new FormData(); fd.append("file", await shrink(f), f.name.replace(/\.\w+$/, ".jpg"));
      try { await api(`/api/items/${id}/photos`, { method: "POST", body: fd }); } catch (err) { toast(err.message); }
    }
    reload();
  };
  $("#photos").onclick = async (e) => {
    const b = e.target.closest("button[data-pid]");
    if (b) { await api(`/api/photos/${b.dataset.pid}`, { method: "DELETE" }); return reload(); }
    const im = e.target.closest(".ph img"); if (im) lightbox(im.src);
  };
}


// ------------------------------------------------------------ mauvaise fiche : on cherche la bonne (titre, ISBN, code-barres) et on la réapplique
export function fixSheet(it, reload = () => {}) {
  const BOOK = ["livre", "manga", "bd", "livre_enfant", "livre_bebe", "magazine"];
  const q0 = BOOK.includes(it.category) && it.volume ? `${(it.extra || {}).series || it.title.replace(/\s*[—–-]\s*tome.*$/i, "")} tome ${it.volume}` : it.title;
  const sh = sheet(`<h2 style="margin-top:0">Retrouver la bonne fiche</h2>
    <p class="muted" style="margin-top:-4px;font-size:13.5px">Tape le bon titre (ou l'ISBN / le code-barres), choisis le bon résultat : titre, auteur, image et infos sont remplacés. Ton état, ton prix d'achat et tes notes sont gardés.</p>
    <form id="fx-f" class="row" style="gap:8px;flex-wrap:wrap"><input class="input" id="fx-q" value="${esc(q0)}" style="flex:1;min-width:200px">
      <select class="input" id="fx-c" style="width:auto">${(S.meta.categories || []).map((c) => `<option value="${c.id}" ${c.id === it.category ? "selected" : ""}>${c.emoji} ${esc(c.label)}</option>`).join("")}</select>
      <button class="btn primary">Rechercher</button></form>
    <div class="h3" style="margin-top:16px">Images trouvées sur internet <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:500">— touche celle qui convient</span></div>
    <div id="fx-img-box"></div>
    <div class="h3" style="margin-top:16px">Ou la bonne fiche complète</div>
    <div id="fx-r" style="margin-top:6px"></div>
    <details style="margin-top:12px"><summary class="muted" style="cursor:pointer;font-size:13px">Juste changer le nom, sans chercher</summary>
      <div class="row" style="gap:8px;margin-top:8px"><input class="input" id="fx-n" value="${esc(it.title)}" style="flex:1"><button class="btn" id="fx-save">Renommer</button></div></details>
    <details style="margin-top:8px"><summary class="muted" style="cursor:pointer;font-size:13px">Mettre une image trouvée sur internet (adresse de l'image)</summary>
      <div class="row" style="gap:8px;margin-top:8px"><input class="input" id="fx-u" placeholder="https://…jpg" style="flex:1"><button class="btn" id="fx-img">Utiliser cette image</button></div>
      <div class="muted" style="font-size:12px;margin-top:6px">Sur le site, appui long (ou clic droit) sur l'image → « Copier l'adresse de l'image ».</div></details>`);
  const go = async (e) => {
    e && e.preventDefault();
    const q = $("#fx-q", sh).value.trim(), cat = $("#fx-c", sh).value, box = $("#fx-r", sh);
    if (!q) return;
    box.innerHTML = `<div class="spinner"></div>`;
    let res = [];
    try {
      const digits = q.replace(/[\s-]/g, "");
      if (/^\d{8,14}$|^\d{9}[\dX]$/i.test(digits)) {
        const r = await api(`/api/lookup/barcode/${encodeURIComponent(digits)}`);
        if (r.found) res = [r.item];
      }
      res = res.concat((await api(`/api/lookup/text?${new URLSearchParams({ q, category: cat })}`)).results || []);
    } catch (err) { box.innerHTML = `<div class="ko">${esc(err.message)}</div>`; return; }
    if (!res.length) { box.innerHTML = `<div class="muted" style="padding:14px 0">Aucun résultat. Essaie un autre titre, l'auteur, ou l'ISBN imprimé au dos.${cat !== "film" && !S.meta.services?.ebay ? " Pour les objets, la clé eBay (Réglages) donne beaucoup plus de résultats." : ""}</div>`; return; }
    box.innerHTML = `<div class="fx-list">${res.slice(0, 24).map((r, i) => `<button class="fx-it" data-i="${i}">
        <span class="fx-cv">${r.cover_url ? `<img src="${esc(r.cover_url)}" alt="" onerror="this.remove()">` : cat(r.category).icon}</span>
        <span class="fx-tx"><b>${esc(r.title)}</b><span>${esc([r.subtitle, r.publisher, r.year].filter(Boolean).join(" · "))}</span><em>${esc(r.source || "")}${r.barcode ? ` · ${esc(r.barcode)}` : ""}</em></span></button>`).join("")}</div>`;
    $$(".fx-it", box).forEach((b) => (b.onclick = async () => {
      const r = res[+b.dataset.i];
      $$(".fx-it", box).forEach((x) => (x.disabled = true)); b.classList.add("on");
      try {
        await api(`/api/items/${it.id}/reidentify`, { method: "POST", body: { item: { ...r, category: r.category || cat } } });
        closeSheet(); toast("Fiche corrigée ✓"); window.dispatchEvent(new Event("cm:changed")); reload();
      } catch (err) { toast(err.message); $$(".fx-it", box).forEach((x) => (x.disabled = false)); }
    }));
  };
  $("#fx-f", sh).onsubmit = (e) => { go(e); loadImageChoices($("#fx-img-box", sh), it, () => { closeSheet(); reload(); }, $("#fx-q", sh).value.trim()); };
  loadImageChoices($("#fx-img-box", sh), it, () => { closeSheet(); reload(); });
  $("#fx-img", sh).onclick = async () => {
    const u = $("#fx-u", sh).value.trim(); if (!/^https?:\/\//.test(u)) return toast("Colle une adresse qui commence par http");
    await api(`/api/items/${it.id}/reidentify`, { method: "POST", body: { item: { cover_url: u } } });
    closeSheet(); toast("Image mise à jour ✓"); window.dispatchEvent(new Event("cm:changed")); reload();
  };
  $("#fx-save", sh).onclick = async () => {
    const t = $("#fx-n", sh).value.trim(); if (!t) return;
    await api(`/api/items/${it.id}`, { method: "PUT", body: { title: t } });
    closeSheet(); toast("Renommé ✓"); window.dispatchEvent(new Event("cm:changed")); reload();
  };
  go();
}


// ------------------------------------------------------------ propositions d'images trouvées sur internet
export async function loadImageChoices(box, it, onPicked, q = "") {
  box.innerHTML = `<div class="ic-load"><div class="spinner" style="margin:0;width:20px;height:20px"></div><span class="muted">Recherche d'images sur internet…</span></div>`;
  let r;
  try { r = await api(`/api/items/${it.id}/images${q ? `?q=${encodeURIComponent(q)}` : ""}`); } catch (e) { box.innerHTML = `<div class="muted">${esc(e.message)}</div>`; return; }
  if (!r.images.length) { box.innerHTML = `<div class="muted" style="font-size:13px">Aucune image trouvée pour « ${esc(r.query)} ». Corrige le titre ci-dessus ou colle l'adresse d'une image.</div>`; return; }
  box.innerHTML = `<div class="ic-grid">${r.images.map((im, i) => `<button class="ic-pick" data-i="${i}" title="${esc(im.label || im.source)}"><img src="${esc(im.url)}" loading="lazy" alt="" onerror="this.closest('.ic-pick').remove()"><span>${esc(im.source)}</span></button>`).join("")}</div>`;
  $$(".ic-pick", box).forEach((b) => (b.onclick = async () => {
    const im = r.images[+b.dataset.i];
    $$(".ic-pick", box).forEach((x) => x.classList.remove("on")); b.classList.add("on");
    try { await api(`/api/items/${it.id}/reidentify`, { method: "POST", body: { item: { cover_url: im.url } } }); toast("Image choisie ✓"); window.dispatchEvent(new Event("cm:changed")); onPicked && onPicked(); }
    catch (e) { toast(e.message); }
  }));
}
