import { ic } from "./core.js";
// Qualité des fiches livres : réanalyse, validation champ par champ, verrouillage ✔, file de contrôle
import { $, $$, api, esc, sheet, closeSheet, toast, view } from "./core.js";

const LV = { error: ["⛔", "err"], warn: ["", "warn"], info: ["ℹ", "info"] };
const pc = (n) => Math.round((n || 0) * 100);
const gaugeCls = (n) => (n >= 0.8 ? "hi" : n >= 0.55 ? "mid" : "lo");
const srcChips = (srcs, agree, of) => `<span class="qa-src">${(srcs || []).map((s) => `<i>${esc(LABEL[s] || s)}</i>`).join("")}${of > 1 ? `<em>${agree}/${of}</em>` : ""}</span>`;
const LABEL = { bnf: "BnF", sudoc: "SUDOC", googlebooks: "Google", inventaire: "Inventaire", openlibrary: "Open Library", anilist: "AniList", mangadex: "MangaDex" };
const stars = (r) => { const v = r.scale === 5 ? r.value : r.scale === 100 ? r.value / 20 : r.value / 2; return `<span class="qa-rate" title="${esc(r.source)}">★ <b>${v.toFixed(1)}</b>/5 <small>${esc(r.source)}${r.count ? ` · ${esc(String(r.count))} avis` : ""}</small></span>`; };

// ============================================================ feuille de réanalyse d'un livre
export async function analyseSheet(it, onDone) {
  const sh = sheet(`<h2 style="margin-top:0">${ic("refresh")} Réanalyse</h2><div class="qa-load"><div class="spinner"></div><p class="muted">Interrogation de la BnF, du SUDOC, de Google Books, d'Inventaire et d'Open Library…</p></div>`);
  let a;
  try { a = await api(`/api/items/${it.id}/analyse`, { method: "POST" }); }
  catch (e) { sh.innerHTML = `<h2 style="margin-top:0">${ic("refresh")} Réanalyse</h2><p class="muted">${esc(e.message)}</p><div class="btns"><button class="btn" onclick="closeSheet()">Fermer</button></div>`; return; }
  const st = { vals: {}, chk: {}, cover: "", rows: a.rows.map((r) => ({ ...r })) };
  st.rows.forEach((r) => { st.vals[r.key] = r.proposed; st.chk[r.key] = r.status !== "same" && r.checked; });
  const draw = () => {
    const changed = st.rows.filter((r) => r.status !== "same");
    sh.innerHTML = `
      <div class="qa-top"><h2 style="margin:0">${ic("refresh")} ${esc(it.title)}</h2><div class="muted" style="font-size:13px">${esc([it.subtitle, it.publisher, it.year].filter(Boolean).join(" · "))}</div></div>
      <div class="qa-head">
        <div class="qa-gauge ${gaugeCls(a.confidence)}" style="--p:${pc(a.confidence)}"><b>${pc(a.confidence)}<small>%</small></b></div>
        <div class="qa-meta"><div><b>${a.confidence >= 0.8 ? "Fiche fiable" : a.confidence >= 0.55 ? "À vérifier" : "Peu sûre"}</b> ${a.verified ? `<span class="qa-ok">${ic("check")} vérifiée</span>` : ""}</div>
          <div class="qa-srcs">${Object.entries(a.diag || {}).map(([k, v]) => `<span class="${v === "trouvé" ? "ok" : ""}">${v === "trouvé" ? "✓" : "·"} ${esc(k.replace(" (recherche)", ""))}</span>`).join("") || (a.sources.length ? a.sources.map((s) => `<span class="ok">✓ ${esc(s.label)}</span>`).join("") : "")}</div>
          ${a.ratings?.length ? `<div class="qa-rates">${a.ratings.map(stars).join("")}</div>` : ""}</div></div>
      ${a.flags.length ? `<div class="qa-flags">${a.flags.filter((f) => f.level !== "info" || a.flags.length < 5).map((f) => `<div class="qa-flag ${LV[f.level][1]}"><span>${LV[f.level][0]}</span>${esc(f.text)}</div>`).join("")}</div>` : ""}
      <div class="qa-h">Champs <small>coche ce que tu acceptes ; tu peux corriger la valeur à la main</small></div>
      <div class="qa-rows">${st.rows.map((r) => `<div class="qa-row ${r.status}">
          <label class="qa-chk">${r.status === "same" ? `<span class="qa-same">✓</span>` : `<input type="checkbox" data-k="${r.key}" ${st.chk[r.key] ? "checked" : ""}>`}</label>
          <div class="qa-body"><div class="qa-lab">${esc(r.label)} ${r.status === "fill" ? `<em class="f">à compléter</em>` : r.status === "change" ? `<em class="c">à changer</em>` : `<em class="s">identique</em>`} ${srcChips(r.sources, r.agree, r.of)}</div>
            ${r.status === "same" ? `<div class="qa-cur">${esc(r.current)}</div>` : `${r.status === "change" ? `<div class="qa-cur old">${esc(r.current)}</div>` : ""}
              ${r.key === "summary" ? `<textarea class="input qa-in" data-v="${r.key}" rows="3">${esc(st.vals[r.key])}</textarea>` : `<input class="input qa-in" data-v="${r.key}" value="${esc(st.vals[r.key])}">`}
              ${r.alternatives?.length ? `<div class="qa-alts">Autres versions : ${r.alternatives.map((x, i) => `<button type="button" class="qa-alt" data-k="${r.key}" data-i="${i}" title="${esc((x.sources || []).map((s) => LABEL[s] || s).join(", "))}">${esc(String(x.value).slice(0, 50))}</button>`).join("")}</div>` : ""}`}</div></div>`).join("")}
        ${!st.rows.length ? `<div class="muted" style="padding:10px 0">Aucune donnée trouvée pour ce livre.</div>` : ""}</div>
      ${a.editions?.length ? `<div class="qa-h">Autres éditions trouvées <small>ce n'est pas la bonne ? choisis l'édition</small></div>
        <div class="qa-eds">${a.editions.map((e, i) => `<button type="button" class="qa-ed" data-i="${i}">${e.cover_url ? `<img src="${esc(e.cover_url)}" loading="lazy" alt="">` : `<div class="ph">${ic("read")}</div>`}<b>${esc(e.title)}</b><span>${esc([e.subtitle, e.publisher, e.year].filter(Boolean).join(" · "))}</span></button>`).join("")}</div>` : ""}
      ${a.covers?.length ? `<div class="qa-h">Jaquette ${a.cover ? `<small>actuelle : ${a.cover.w}×${a.cover.h} px</small>` : ""}</div>
        <div class="qa-covs"><button type="button" class="qa-cov ${!st.cover ? "on" : ""}" data-u="">${it.cover_url || it.cover_local ? `<img src="${esc(it.cover_local ? `/media/covers/${it.cover_local}` : it.cover_url)}" alt="">` : `<div class="ph">∅</div>`}<span>Actuelle</span></button>
          ${a.covers.map((c) => `<button type="button" class="qa-cov ${st.cover === c.url ? "on" : ""}" data-u="${esc(c.url)}"><img src="${esc(c.url)}" loading="lazy" alt="" onerror="this.closest('button').remove()"><span>${esc(c.source)}</span></button>`).join("")}</div>` : ""}
      <div class="btns qa-btns"><button class="btn" id="qa-x">Fermer</button>
        <button class="btn" id="qa-lock" title="Tout est bon : plus de modification automatique">${ic("lock")} Verrouiller tel quel</button>
        <button class="btn" id="qa-apply" title="Applique la sélection sans verrouiller la fiche">Appliquer</button>
        <button class="btn primary" id="qa-ok">✓ Valider${changed.length ? " la sélection" : ""} & verrouiller</button></div>`;
    $$(".qa-row input[type=checkbox]", sh).forEach((cb) => (cb.onchange = () => (st.chk[cb.dataset.k] = cb.checked)));
    $$(".qa-in", sh).forEach((inp) => (inp.oninput = () => { st.vals[inp.dataset.v] = inp.value; st.chk[inp.dataset.v] = true; const cb = $(`input[data-k="${inp.dataset.v}"]`, sh); if (cb) cb.checked = true; }));
    $$(".qa-alt", sh).forEach((b) => (b.onclick = () => { const r = st.rows.find((x) => x.key === b.dataset.k); st.vals[r.key] = r.alternatives[+b.dataset.i].value; st.chk[r.key] = true; draw(); }));
    $$(".qa-ed", sh).forEach((b) => (b.onclick = () => {
      const e = a.editions[+b.dataset.i];
      const set = { title: e.title, subtitle: e.subtitle, publisher: e.publisher, year: e.year, barcode: e.barcode };
      for (const [k, v] of Object.entries(set)) {
        if (!v) continue;
        let r = st.rows.find((x) => x.key === k);
        if (!r) { r = { key: k, label: k === "barcode" ? "ISBN / code-barres" : k, current: "", status: "fill", sources: ["googlebooks"], agree: 1, of: 1, alternatives: [] }; st.rows.push(r); }
        if (r.status === "same") r.status = "change";
        st.vals[k] = v; st.chk[k] = true;
      }
      if (e.cover_url) st.cover = e.cover_url;
      toast("Édition sélectionnée : vérifie puis valide");
      draw();
    }));
    $$(".qa-cov", sh).forEach((b) => (b.onclick = () => { st.cover = b.dataset.u; $$(".qa-cov", sh).forEach((x) => x.classList.toggle("on", x === b)); }));
    $("#qa-x", sh).onclick = () => closeSheet();
    const apply = async (verify, onlyLock) => {
      const fields = {};
      if (!onlyLock) for (const r of st.rows) if (r.status !== "same" && st.chk[r.key] && String(st.vals[r.key] || "").trim()) fields[r.key] = st.vals[r.key];
      try {
        await api(`/api/items/${it.id}/apply`, { method: "POST", body: { fields, cover_url: onlyLock ? "" : st.cover, verify, ratings: a.ratings?.length ? a.ratings : undefined } });
        closeSheet(); toast(verify ? "Fiche validée et verrouillée" : "Modifications appliquées"); onDone && onDone();
      } catch (e) { toast(e.message); }
    };
    $("#qa-ok", sh).onclick = () => apply(true, false);
    $("#qa-apply", sh).onclick = () => apply(undefined, false);
    $("#qa-lock", sh).onclick = () => apply(true, true);
  };
  draw();
}

// ============================================================ page « Qualité des fiches »
const CODE_LABEL = { isbn_invalid: "ISBN invalide", no_cover: "Sans jaquette", no_author: "Sans auteur", no_publisher: "Sans éditeur", volume_mismatch: "Tome incohérent", language: "Édition étrangère", shared_cover: "Jaquette partagée", cover_small: "Jaquette trop petite", no_source: "Inconnu des bases" };
const qs = { tab: "check", filter: "", auto: true, poll: null };

export async function viewQuality() {
  const v = view();
  v.innerHTML = `<div class="page-head"><div><h1>Qualité des fiches</h1><div class="sub">Contrôle, réanalyse et validation de tes livres, mangas et BD</div></div></div><div id="q-body"><div class="spinner"></div></div>`;
  await load();
}

async function load() {
  const body = $("#q-body"); if (!body) return;
  const [q, rv] = await Promise.all([api("/api/quality"), api("/api/quality/review")]);
  const job = q.job || {};
  const pctDone = job.total ? Math.round((job.done / job.total) * 100) : 0;
  const codes = Object.entries(q.counts).sort((a, b) => b[1] - a[1]);
  const list = q.items.filter((i) => !qs.filter || i.flags.some((f) => f.code === qs.filter));
  body.innerHTML = `
    <div class="q-stats"><div><b>${q.total}</b><span>fiches</span></div><div class="g"><b>${q.verified}</b><span>${ic("check")} vérifiées</span></div><div class="o"><b>${q.to_check}</b><span>à contrôler</span></div><div><b>${rv.items.length}</b><span>propositions à valider</span></div></div>
    <div class="q-actions">
      <button class="btn primary" id="q-run" ${job.running ? "disabled" : ""}>${ic("refresh")} Réanalyser les fiches à contrôler</button>
      <button class="btn" id="q-all" ${job.running ? "disabled" : ""}>Tout réanalyser</button>
      <label class="q-auto"><input type="checkbox" id="q-auto" ${qs.auto ? "checked" : ""}> Compléter seul les champs vides confirmés <small>(ne change jamais une valeur existante)</small></label></div>
    ${job.running ? `<div class="q-job"><div class="bar"><i style="width:${pctDone}%"></i></div><span>${job.done}/${job.total} · ${esc(job.current || "")}${job.filled ? ` · ${job.filled} champ${job.filled > 1 ? "s" : ""} complété${job.filled > 1 ? "s" : ""}` : ""}</span></div>` : ""}
    <div class="sx-tabs" style="margin-top:14px"><button data-t="check" class="${qs.tab === "check" ? "on" : ""}">À contrôler<span>${q.to_check}</span></button><button data-t="review" class="${qs.tab === "review" ? "on" : ""}">À valider<span>${rv.items.length}</span></button></div>
    ${qs.tab === "check" ? `
      ${codes.length ? `<div class="chips" style="margin:12px 0"><span class="chip ${!qs.filter ? "on" : ""}" data-f="">Tout</span>${codes.map(([c, n]) => `<span class="chip ${qs.filter === c ? "on" : ""}" data-f="${c}">${esc(CODE_LABEL[c] || c)} <span class="n" style="opacity:.65">${n}</span></span>`).join("")}</div>` : ""}
      <div class="q-list">${list.map((i) => row(i, i.flags)).join("") || `<div class="sx-empty">✓ Aucune anomalie détectée.</div>`}</div>`
    : `<div class="q-list">${rv.items.map((i) => row(i, i.flags, i)).join("") || `<div class="sx-empty">Rien à valider pour l'instant. Lance une réanalyse pour obtenir des propositions.</div>`}</div>`}`;
  $$(".sx-tabs button", body).forEach((b) => (b.onclick = () => { qs.tab = b.dataset.t; load(); }));
  $$(".chip[data-f]", body).forEach((c) => (c.onclick = () => { qs.filter = c.dataset.f; load(); }));
  $("#q-auto", body).onchange = (e) => (qs.auto = e.target.checked);
  const run = async (scope) => { await api(`/api/quality/run?scope=${scope}&auto=${qs.auto ? 1 : 0}`, { method: "POST" }); toast("Réanalyse lancée en arrière-plan"); load(); };
  $("#q-run", body).onclick = () => run("flagged");
  $("#q-all", body).onclick = () => { if (confirm("Réanalyser toutes les fiches non vérifiées ? Cela peut prendre plusieurs minutes (1 fiche par seconde environ).")) run("all"); };
  $$(".q-an", body).forEach((b) => (b.onclick = async () => { const it = await api(`/api/items/${b.dataset.id}`); analyseSheet(it, load); }));
  $$(".q-lock", body).forEach((b) => (b.onclick = async () => { await api(`/api/items/${b.dataset.id}/verify`, { method: "POST", body: { verified: true } }); toast("Fiche verrouillée"); load(); }));
  $$(".q-quick", body).forEach((b) => (b.onclick = async () => {
    const d = JSON.parse(b.dataset.d || "{}");
    await api(`/api/items/${b.dataset.id}/apply`, { method: "POST", body: { fields: d, verify: true } }); toast("Validé"); load();
  }));
  clearTimeout(qs.poll);
  if (job.running && location.hash.startsWith("#/qualite")) qs.poll = setTimeout(load, 3000);
}

function row(i, flags, rev) {
  const lock = `<button class="btn sm q-lock" data-id="${i.id}" title="Marquer comme correcte">${ic("check")} Verrouiller</button>`;
  return `<div class="q-row"><a class="q-cv" href="#/item/${i.id}">${i.cover ? `<img src="${esc(i.cover)}" loading="lazy" alt="" onerror="this.remove()">` : ""}</a>
    <div class="q-main"><a class="q-t" href="#/item/${i.id}">${esc(i.title)}</a><div class="muted" style="font-size:12.5px">${esc(i.subtitle || "")}${i.confidence != null ? ` · confiance ${pc(i.confidence)} %` : ""}</div>
      <div class="q-fl">${flags.slice(0, 4).map((f) => `<span class="${LV[f.level][1]}" title="${esc(f.text)}">${LV[f.level][0]} ${esc(CODE_LABEL[f.code] || f.text.slice(0, 40))}</span>`).join("")}
        ${rev ? `${rev.changes ? `<span class="c">${rev.changes} à changer</span>` : ""}${rev.fills ? `<span class="f">${rev.fills} à compléter</span>` : ""}` : ""}</div></div>
    <div class="q-btns"><button class="btn sm primary q-an" data-id="${i.id}">${ic("refresh")} ${rev ? "Détails" : "Analyser"}</button>
      ${rev && Object.keys(rev.default || {}).length ? `<button class="btn sm q-quick" data-id="${i.id}" data-d='${esc(JSON.stringify(rev.default))}' title="Appliquer les propositions cochées par défaut et verrouiller">${ic("check")} Valider</button>` : lock}</div></div>`;
}
