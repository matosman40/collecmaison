import { shelve } from "./motion.js";
import { drawShelf } from "./shelf.js";
// Scanner : code-barres, recherche par titre, cartes à collectionner — prix, revente, ajout
import { openPhoneSheet, $, $$, S, api, esc, eur, toast, sheet, closeSheet, ic, cat, condsFor, condLabel, coefFor, pickerHTML, bindPicker, linksHTML, quickLinks,
  searchQueryFor, verdictHTML, trioHTML, resale, nowStamp, round2, statusLabel, view } from "./core.js";
import { openItemSheet } from "./item.js";
import { Scanner, decodeImage, validCode } from "./barcode.js";

const st = { tab: "code", mode: "check", batch: false, last: "", lastAt: 0, cond: "bon", game: "pokemon", cq: "", cards: [] };
let qr = null;
export async function stopCamera() { if (qr) { qr.stop(); qr = null; } }
const svg = (n) => ic(n, 'style="width:17px;height:17px;stroke:currentColor;fill:none;stroke-width:1.9"');

export async function viewScan() {
  const v = view();
  v.innerHTML = `
    <div class="page-head"><div><h1>Scanner</h1><div class="sub">Vérifie un prix en brocante ou range un objet dans ta bibliothèque.</div></div><a class="btn sm" href="#/historique">${ic("clock")} Historique</a></div>
    <div class="seg full" id="tabs" style="margin-bottom:16px">
      <button data-t="code" class="${st.tab === "code" ? "on" : ""}">${svg("scan")} Code-barres</button>
      <button data-t="text" class="${st.tab === "text" ? "on" : ""}">${svg("type")} Titre</button>
      <button data-t="cards" class="${st.tab === "cards" ? "on" : ""}">${svg("cards")} Cartes</button>
      <button data-t="shelf" class="${st.tab === "shelf" ? "on" : ""}">${svg("shelves")} Étagère</button></div>
    <div id="tab-body"></div>`;
  $("#tabs").onclick = async (e) => { const b = e.target.closest("button"); if (!b) return; st.tab = b.dataset.t; await stopCamera(); viewScan(); };
  if (st.tab === "cards") return drawCards();
  if (st.tab === "shelf") return drawShelf($("#tab-body"));
  if (st.tab === "text") return drawText();
  drawCode();
}

function modeHTML() {
  return `<div class="seg full" id="smode" style="margin-bottom:12px"><button data-m="check" class="${st.mode === "check" ? "on" : ""}">${ic("euro")} Vérifier un prix</button><button data-m="add" class="${st.mode === "add" ? "on" : ""}">${ic("plus")} Ajouter à ma biblio</button></div>
    <div class="switch-line ${st.mode === "add" ? "" : "hidden"}" id="batch"><span class="switch ${st.batch ? "on" : ""}"></span><span>Ajout en série : chaque scan est rangé directement (état « ${esc(condLabel(st.cond))} »)</span></div>`;
}
function bindMode(box) {
  $("#smode", box).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.mode = b.dataset.m; $$("#smode button", box).forEach((x) => x.classList.toggle("on", x === b)); $("#batch", box).classList.toggle("hidden", st.mode !== "add"); };
  $("#batch", box).onclick = () => { st.batch = !st.batch; $("#batch .switch", box).classList.toggle("on", st.batch); };
}

function drawCode() {
  const box = $("#tab-body");
  box.innerHTML = `<div class="scan-grid"><div class="sticky">
      ${modeHTML()}
      <div class="camera" id="cam"><video id="vid" playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
        <div class="idle" id="idle"><div><div class="ill">${ic("camera")}</div><b>Scanne un code-barres</b>Livre, manga, BD, CD, vinyle, DVD, jeu, LEGO, jouet…<br><br>
          <div class="row" style="justify-content:center"><button class="btn primary" id="cam-go">Activer la caméra</button>
          <label class="btn">${ic("camera")} Photo du code<input type="file" accept="image/*" capture="environment" hidden id="snap"></label></div></div></div>
        <div class="frame hidden" id="frame"><i></i><i></i><i></i><i></i></div>
        <div class="cam-bar hidden" id="cam-bar"><span class="pill" id="cam-stop">■ Arrêter</span>
          <span class="row" style="gap:6px"><span class="pill hidden" id="cam-switch">${ic("refresh")} Objectif</span><span class="pill hidden" id="cam-zoom">${ic("search")} ×2</span><span class="pill hidden" id="cam-torch">${ic("torch")}</span>
          <label class="pill" style="margin:0">${ic("camera")}<input type="file" accept="image/*" capture="environment" hidden id="snap2"></label></span></div></div>
      <div class="muted hidden" id="cam-diag" style="font-size:11.5px;margin:-4px 2px 8px;font-family:ui-monospace,monospace"></div>
      <p class="muted" id="cam-tip" style="font-size:12.5px;margin:0 2px 12px">Astuce : tiens le code à <b>20-30 cm</b> (trop près, l'image est floue), bien éclairé, dans le cadre. Image floue ? Touche ${ic("refresh")} pour changer d'objectif. Sinon ${ic("camera")} : une photo nette se lit presque toujours.</p>
      <form class="row" id="manual" style="margin-bottom:6px"><input class="input grow" id="mcode" placeholder="Ou tape le code / l'ISBN" inputmode="numeric" autocomplete="off" style="flex:1;min-width:0"><button class="btn primary">OK</button></form>
    </div><div><div id="result"></div>
      <div class="panel" id="recent-p"><div class="row" style="margin-bottom:10px"><div class="h3 grow" style="margin:0">Derniers scans</div><a class="btn sm" href="#/historique">Tout l'historique</a></div><div class="list" id="recent"></div></div>
    </div></div>`;
  bindMode(box);
  $("#cam-go").onclick = () => startCamera();
  $("#cam-stop").onclick = async () => { await stopCamera(); $("#idle").classList.remove("hidden"); $("#frame").classList.add("hidden"); $("#cam-bar").classList.add("hidden"); };
  const onSnap = async (e) => {
    const f = e.target.files[0]; if (!f) return; e.target.value = "";
    toast("Lecture de la photo…");
    const code = await decodeImage(f).catch(() => null);
    if (code) onCode(code); else toast("Code-barres illisible sur la photo : rapproche-toi ou tape-le à la main");
  };
  $("#snap").onchange = onSnap; $("#snap2").onchange = onSnap;
  $("#manual").onsubmit = (e) => { e.preventDefault(); const c = $("#mcode").value.replace(/[\s-]/g, ""); if (c) onCode(c); $("#mcode").blur(); };
  loadRecent();
}

async function loadRecent() {
  const el = $("#recent"); if (!el) return;
  try {
    const rows = await api("/api/scans?limit=15");
    el.innerHTML = rows.length ? rows.map((r) => `<div class="li" data-sid="${r.id}">${r.cover_url ? `<img src="${esc(r.cover_url)}" loading="lazy" onerror="this.style.visibility='hidden'">` : `<div class="ph">${cat(r.category).icon}</div>`}
      <div class="tx"><b>${esc(r.title || r.query)}</b><span>${new Date(r.created_at.replace(" ", "T") + "Z").toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}${r.asked_price ? ` · demandé ${eur(r.asked_price)}` : ""}</span></div>
      <span class="val ${r.market_value ? "" : "none"}">${r.market_value ? eur(r.market_value) : "—"}</span></div>`).join("") : `<div class="loading">Aucun scan pour l'instant.</div>`;
    el.onclick = async (e) => {
      const li = e.target.closest(".li"); if (!li) return;
      const box = $("#result"); box.innerHTML = `<div class="panel"><div class="spinner"></div></div>`;
      try { renderResult(box, await api(`/api/scans/${li.dataset.sid}`)); } catch (err) { box.innerHTML = ""; toast(err.message); }
    };
  } catch (e) {}
}

let diagT = null;
async function startCamera(deviceId) {
  if (!window.isSecureContext) { toast("La caméra demande une adresse https : ouvre l'appli avec ce lien"); return openPhoneSheet(); }
  if (!navigator.mediaDevices?.getUserMedia) return toast("Ce navigateur ne donne pas accès à la caméra : utilise Photo du code");
  try {
    await stopCamera();
    qr = await new Scanner($("#vid"), (c) => onCode(c)).start(typeof deviceId === "string" ? deviceId : undefined);
    $("#idle").classList.add("hidden"); $("#frame").classList.remove("hidden"); $("#cam-bar").classList.remove("hidden");
    if (qr.hasTorch) { const t = $("#cam-torch"); t.classList.remove("hidden"); let on = false; t.onclick = async () => { on = !on; await qr.torch(on); t.style.background = on ? "var(--gold)" : ""; }; }
    if (qr.hasZoom) { const z = $("#cam-zoom"); z.classList.remove("hidden"); let zz = 1; z.onclick = async () => { zz = zz === 1 ? 2 : 1; await qr.zoom(zz); z.textContent = zz === 1 ? "×2" : "×1"; }; }
    const cams = await Scanner.cameras();
    if (cams.length > 1) {
      const sw = $("#cam-switch"); sw.classList.remove("hidden");
      sw.onclick = async () => {
        const i = cams.findIndex((c) => c.deviceId === qr.deviceId), next = cams[(i + 1) % cams.length];
        try { localStorage.setItem("cm.cam", next.deviceId); } catch (e) {}
        toast(next.label || "Objectif suivant");
        startCamera(next.deviceId);
      };
    }
    const d = $("#cam-diag"); d.classList.remove("hidden");
    clearInterval(diagT);
    diagT = setInterval(() => {
      if (!qr) return clearInterval(diagT);
      const v = $("#vid"), s = qr.stats;
      d.textContent = `v${S.meta.version} · lecteur ${qr.engine} · ${v.videoWidth}×${v.videoHeight} · ${s.frames} images · serveur ${s.serverOk}/${s.server}${s.last ? ` (${s.last})` : ""} · ${(qr.label || "caméra").slice(0, 40)}${cams.length > 1 ? ` · ${cams.length} objectifs` : ""}`;
    }, 700);
  } catch (e) {
    qr = null; $("#idle").classList.remove("hidden");
    if (typeof deviceId === "string") { try { localStorage.removeItem("cm.cam"); } catch (er) {} }
    toast(e.name === "NotAllowedError" ? "Autorise la caméra dans les réglages du navigateur" : "Caméra indisponible : " + (e.message || e));
  }
}
function resume() { if (qr) qr.resume(); st.last = ""; }

async function onCode(code) {
  const now = Date.now();
  if (code === st.last && now - st.lastAt < 4000) return;
  st.last = code; st.lastAt = now;
  navigator.vibrate && navigator.vibrate(50);
  const cam = $("#cam"); if (cam) { cam.classList.add("hit"); setTimeout(() => cam.classList.remove("hit"), 700); }
  const box = $("#result"); if (!box) return;
  const batch = st.mode === "add" && st.batch;
  if (qr && !batch) qr.pause();
  box.innerHTML = `<div class="panel"><div class="spinner"></div><div class="loading">Recherche de ${esc(code)}…</div></div>`;
  if (innerWidth < 900) box.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const res = await api(`/api/lookup/barcode/${encodeURIComponent(code)}`);
    if (batch && res.found) {
      const it = res.item, m = res.estimate?.market;
      await api("/api/items", { method: "POST", body: { ...it, condition: st.cond, market_value: m?.median ?? null,
        estimated_value: m?.median ? round2(m.median * coefFor(it.category, st.cond, "")) : null, value_source: m?.source || "", value_updated_at: m ? nowStamp() : "" } });
      window.dispatchEvent(new Event("cm:changed"));
      box.innerHTML = `<div class="panel result"><div class="li" style="border:0;background:none;padding:0"><img src="${esc(it.cover_url || "")}" onerror="this.style.visibility='hidden'"><div class="tx"><b>✓ ${esc(it.title)}</b><span>Rangé · ${m?.median ? eur(m.median) : "valeur à venir"}</span></div></div></div>`;
      toast(`Ajouté : ${it.title}`); shelve(it.cover_url);
    } else renderResult(box, res);
    loadRecent();
  } catch (e) { box.innerHTML = `<div class="panel"><p class="muted">Erreur : ${esc(e.message)}</p></div>`; resume(); }
}

let askT;
const patchScan = (id, body) => id && api(`/api/scans/${id}`, { method: "PATCH", body }).catch(() => {});
export function renderResult(box, res, { onDone } = {}) {
  const it = res.item || {}, est = res.estimate;
  const sid = res.scan_id;
  const saved = (item) => { patchScan(sid, { added_item_id: item.id }); };
  const done = () => { box.innerHTML = ""; resume(); onDone && onDone(); if (innerWidth < 900) scrollTo({ top: 0, behavior: "smooth" }); };
  if (!res.found) {
    box.innerHTML = `<div class="panel result"><h3>Code ${esc(it.barcode)}</h3>${res.diag && Object.values(res.diag).filter((v) => v.startsWith("erreur")).length >= Object.values(res.diag).filter((v) => v !== "pas de clé").length - 1
        ? `<p style="margin-top:0;color:var(--orange);font-weight:600">Ton serveur n'arrive pas à joindre les bases de données. Vérifie sa connexion à Internet : ${ic("gear")} Réglages → « Tester les sources ».</p>`
        : /^97[89]/.test(it.barcode || "") ? `<p class="muted" style="margin-top:0">C'est bien un ISBN de livre${it.publisher ? ` (éditeur probable : <b style="color:var(--text)">${esc(it.publisher)}</b>)` : ""}, mais aucune base gratuite ne le connaît encore. Cherche-le par son titre dans l'onglet « Titre », ou ajoute-le à la main.</p>`
        : `<p class="muted" style="margin-top:0">Aucune base gratuite ne connaît ce code (fréquent pour les jouets et vieux jeux). Regarde les annonces, puis ajoute l'objet à la main.</p>`}
      ${res.diag ? `<p class="muted" style="font-size:12.5px">Sources interrogées : ${Object.entries(res.diag).map(([k, v]) => `${esc(k)} — <b style="color:${v === "rien" ? "var(--muted)" : "var(--orange)"}">${esc(v)}</b>`).join(" · ")}</p>` : ""}
      ${linksHTML(quickLinks(it.barcode, ""))}
      <div class="value-card" style="margin-top:14px"><div class="lbl">Calcul de revente</div><div class="form" style="margin-top:10px;position:relative;z-index:1">
        <div class="field"><label>Prix demandé (€)</label><input class="input" id="ask" inputmode="decimal" placeholder="ex : 2"></div>
        <div class="field"><label>Prix vu en vente (€)</label><input class="input" id="seen" inputmode="decimal" placeholder="ex : 15"></div></div><div id="vd"></div></div>
      <div class="btns"><button class="btn" id="r-next">${ic("camera")} Suivant</button><button class="btn primary" id="r-add">Ajouter à la main</button></div></div>`;
    const upd = () => ($("#vd", box).innerHTML = verdictHTML(+$("#seen", box).value.replace(",", "."), +$("#ask", box).value.replace(",", ".")));
    $("#ask", box).oninput = upd; $("#seen", box).oninput = upd;
    $("#r-next", box).onclick = done;
    $("#r-add", box).onclick = () => openItemSheet({ barcode: it.barcode, category: it.category || "autre", publisher: it.publisher || "" }, { onSaved: (i) => { saved(i); done(); } });
    return;
  }
  const c = it.category || "autre";
  let cond = it.condition || (c === "carte" ? "NM" : st.cond || "bon"), asked = res.scan?.asked_price ? String(res.scan.asked_price) : "", compl = it.completeness || "";
  const hasCompl = ["jeu_video", "console", "jouet", "lego", "jeu_societe"].includes(c);
  const x = it.extra || {};
  const draw = () => {
    const m = est?.market, value = m?.median ? m.median * coefFor(c, cond, compl) : null;
    const range = m ? [m.low && `bas ${eur(m.low)}`, m.high && `haut ${eur(m.high)}`, m.count && `${m.count} annonce${m.count > 1 ? "s" : ""}`].filter(Boolean).join(" · ") : "";
    box.innerHTML = `<div class="panel result">
      <div class="result-head"><div class="rc">${it.cover_url ? `<img src="${esc(it.cover_url)}" onerror="this.replaceWith(document.createTextNode('${cat(c).icon}'))">` : cat(c).icon}</div>
        <div><h2>${esc(it.title)}${it.volume && !String(it.title).includes(it.volume) ? ` <span class="muted">T.${esc(it.volume)}</span>` : ""}</h2>
          <div class="meta">${[`${cat(c).icon} ${cat(c).label}`, it.subtitle, it.publisher, it.year, it.barcode && `Code ${it.barcode}`].filter(Boolean).map(esc).join("<br>")}</div></div></div>
      ${res.owned?.length ? `<div class="owned">✓ Déjà dans ta bibliothèque : ${res.owned.map((o) => `<a href="#/item/${o.id}">${o.quantity > 1 ? `${o.quantity}× ` : ""}${esc(condLabel(o.condition) || statusLabel(o.status))}</a>`).join(", ")}</div>` : ""}
      ${x.summary ? `<p class="resume clamp" style="margin:14px 0 0;-webkit-line-clamp:3" onclick="this.classList.toggle('clamp')">${esc(x.summary)}</p>` : ""}
      <div class="h3" style="margin-top:16px">État de cet exemplaire</div>${pickerHTML(condsFor(c), cond, "cond")}
      ${hasCompl ? `<div class="h3" style="margin-top:14px">Complétude</div>${pickerHTML(S.meta.completeness, compl, "compl")}` : ""}
      <div class="value-card" style="margin-top:14px">
        <div class="lbl">Valeur · ${esc(condLabel(cond))}</div><div class="big">${eur(value)}</div>
        ${m ? `<div class="line">Marché ${eur(m.median)}${range ? ` · ${range}` : ""}</div><div class="src">${esc(m.source)}${m.kind === "asking" ? " — prix demandés : les ventes réelles sont souvent un peu plus basses" : ""}</div>`
            : `<div class="line">Pas de prix automatique${S.meta.services.ebay ? "" : " (ajoute ta clé eBay gratuite dans les Réglages pour couvrir presque tout)"}. Regarde les ventes réelles ci-dessous.</div>`}
        ${x.retail_price ? `<div class="line" style="margin-top:6px">Prix neuf constaté : <b style="color:var(--text)">${eur(x.retail_price)}</b>${x.retail_source ? ` (${esc(x.retail_source)})` : ""}</div>` : ""}
        ${value ? trioHTML(value) : ""}
        <div class="form" style="margin-top:12px;position:relative;z-index:1"><div class="field"><label>Prix demandé (€)</label><input class="input" id="ask" inputmode="decimal" placeholder="ex : 2" value="${esc(asked)}"></div>
          ${value ? `<div class="field" style="align-self:end"><div class="muted" style="font-size:12.5px;padding-bottom:10px">Achète si c'est en dessous de <b class="val">${eur(resale(value).maxBuy)}</b></div></div>`
                  : `<div class="field"><label>Prix vu en vente (€)</label><input class="input" id="seen" inputmode="decimal" placeholder="ex : 15"></div>`}</div>
        <div id="vd"></div></div>
      <div class="h3">Ventes réelles</div>${linksHTML(quickLinks(searchQueryFor(it), c, it.game))}
      ${it.barcode ? `<details style="margin-top:10px;color:var(--muted);font-size:13px"><summary style="cursor:pointer">Chercher par code-barres</summary><div style="margin-top:8px">${linksHTML(quickLinks(it.barcode, c))}</div></details>` : ""}
      <div class="btns" style="margin-top:16px"><button class="btn" id="r-next">${ic("camera")} Suivant</button><button class="btn" id="r-wish">${ic("star")} Envie</button><button class="btn primary" id="r-add">${ic("plus")} Ajouter</button></div></div>`;
    const upd = () => {
      asked = $("#ask", box).value; const seen = $("#seen", box);
      $("#vd", box).innerHTML = verdictHTML(seen ? +seen.value.replace(",", ".") : value, +asked.replace(",", "."));
      clearTimeout(askT); askT = setTimeout(() => patchScan(sid, { asked_price: parseFloat(asked.replace(",", ".")) || null }), 800);
    };
    $("#ask", box).oninput = upd; const sn = $("#seen", box); if (sn) sn.oninput = upd; upd();
    bindPicker($(".picker.cond", box), (val) => { cond = val; if (c !== "carte") st.cond = val; draw(); });
    bindPicker($(".picker.compl", box), (val) => { compl = compl === val ? "" : val; draw(); });
    $("#r-next", box).onclick = done;
    const pre = (status) => ({ ...it, condition: cond, completeness: compl, status, purchase_price: status === "owned" && parseFloat(asked) ? parseFloat(asked.replace(",", ".")) : null,
      market_value: m?.median ?? null, estimated_value: value ? round2(value) : null, value_source: m?.source || "", value_updated_at: m ? nowStamp() : "", auto_estimate: !m });
    $("#r-add", box).onclick = () => openItemSheet(pre("owned"), { onSaved: (i) => { saved(i); done(); } });
    $("#r-wish", box).onclick = () => openItemSheet(pre("wishlist"), { title: "Ajouter à mes envies", onSaved: (i) => { saved(i); done(); } });
  };
  draw();
}

// ------------------------------------------------------------ recherche par titre
function drawText() {
  const box = $("#tab-body");
  box.innerHTML = `<div class="scan-grid"><div class="sticky">${modeHTML()}
    <form class="row" id="tf"><div class="search" style="flex:1">${ic("search")}<input class="input" id="tq" placeholder="Titre, auteur, artiste, film…" autocomplete="off"></div><button class="btn primary">Chercher</button></form>
    <div class="chips" id="tcat" style="margin-top:12px">${[["", "Tout"], ["livre", "Livres"], ["manga", "Mangas"], ["livre_enfant", "Enfants"], ["cd", "Musique"], ["film", "Films"]].map(([k, l], i) => `<span class="chip ${i ? "" : "on"}" data-v="${k}">${l}</span>`).join("")}</div>
    <p class="muted" style="font-size:13px">Pour un jeu, un jouet, un LEGO ou un jeu de société sans code-barres : tape son nom, puis « Estimer tel quel ».</p></div>
    <div id="result"></div></div>`;
  bindMode(box);
  let tc = "";
  $("#tcat").onclick = (e) => { const ch = e.target.closest(".chip"); if (!ch) return; tc = ch.dataset.v; $$("#tcat .chip").forEach((x) => x.classList.toggle("on", x === ch)); };
  $("#tf").onsubmit = async (e) => {
    e.preventDefault();
    const q = $("#tq").value.trim(); if (!q) return; $("#tq").blur();
    const res = $("#result");
    res.innerHTML = `<div class="panel"><div class="spinner"></div></div>`;
    try {
      const { results } = await api(`/api/lookup/text?${new URLSearchParams({ q, category: tc })}`);
      res.innerHTML = `<div class="panel result"><h3>${results.length} résultat${results.length > 1 ? "s" : ""}</h3><div class="list">${results.map((r, i) => `
        <div class="li" data-i="${i}">${r.cover_url ? `<img src="${esc(r.cover_url)}" loading="lazy" onerror="this.style.visibility='hidden'">` : `<div class="ph">${cat(r.category).icon}</div>`}
        <div class="tx"><b>${esc(r.title)}</b><span>${cat(r.category).icon} ${esc([r.subtitle, r.year, r.publisher].filter(Boolean).join(" · "))}</span></div></div>`).join("")}</div>
        <div class="row" style="margin-top:12px"><span class="muted grow" style="font-size:13px">Pas dans la liste ?</span><select class="input" id="rawcat" style="width:auto">${S.meta.categories.map((x) => `<option value="${x.id}" ${x.id === (tc || "autre") ? "selected" : ""}>${x.emoji} ${esc(x.label)}</option>`).join("")}</select><button class="btn sm" id="raw">Estimer tel quel</button></div></div>`;
      const pickIt = async (it) => {
        res.innerHTML = `<div class="panel"><div class="spinner"></div><div class="loading">Estimation…</div></div>`;
        const est = await api("/api/estimate?log=1", { method: "POST", body: it }).catch(() => null);
        renderResult(res, { item: it, found: true, owned: [], estimate: est, scan_id: est?.scan_id });
      };
      $(".list", res).onclick = (ev) => { const li = ev.target.closest(".li"); if (li) pickIt(results[+li.dataset.i]); };
      $("#raw", res).onclick = () => pickIt({ title: q, category: $("#rawcat", res).value });
    } catch (err) { res.innerHTML = `<div class="panel"><p class="muted">Erreur : ${esc(err.message)}</p></div>`; }
  };
  setTimeout(() => $("#tq")?.focus(), 50);
}

// ------------------------------------------------------------ cartes
function cardMarket(prices, finish) {
  if (!prices) return null;
  const foil = ["holo", "reverse", "foil"].includes(finish);
  let p = (foil ? prices.foil : prices.normal) || {};
  if (!Object.values(p).some(Boolean)) p = prices.normal || {};
  const t = p.trend || p.avg30 || p.avg || p.low;
  return t ? { median: t, low: p.low, high: p.avg30 > t ? p.avg30 : null, source: prices.source, kind: "trend" } : null;
}
function drawCards() {
  const box = $("#tab-body");
  const ph = { pokemon: "Ex : Dracaufeu 4/102", magic: "Ex : Lightning Bolt", yugioh: "Ex : Magicien Sombre" }[st.game];
  box.innerHTML = `<div class="chips" id="games">${S.meta.card_games.filter((g) => g.id !== "autre").map((g) => `<span class="chip ${st.game === g.id ? "on" : ""}" data-v="${g.id}">${esc(g.label)}</span>`).join("")}</div>
    <form class="row" id="cf"><div class="search" style="flex:1">${ic("search")}<input class="input" id="cq" type="search" value="${esc(st.cq)}" placeholder="${ph}"></div><button class="btn primary">Chercher</button></form>
    <div class="row" style="margin:10px 0 16px"><span class="muted grow" style="font-size:13px">${st.game === "pokemon" ? "Nom en français + numéro de la carte. " : ""}Prix Cardmarket, ajusté selon l'état et la finition.</span><button class="btn sm ghost" id="cman">${ic("edit")} Autre jeu / lot</button></div>
    <div id="cres"></div>`;
  $("#games").onclick = (e) => { const ch = e.target.closest(".chip"); if (!ch) return; st.game = ch.dataset.v; st.cards = []; drawCards(); };
  $("#cman").onclick = () => openItemSheet({ category: "carte", game: "autre", condition: "NM", language: "FR" });
  $("#cf").onsubmit = async (e) => {
    e.preventDefault(); st.cq = $("#cq").value.trim(); if (!st.cq) return; $("#cq").blur();
    $("#cres").innerHTML = `<div class="spinner"></div>`;
    try { st.cards = (await api(`/api/cards/search?${new URLSearchParams({ game: st.game, q: st.cq })}`)).results; grid(); }
    catch (err) { $("#cres").innerHTML = `<p class="muted">Erreur : ${esc(err.message)}</p>`; }
  };
  const grid = () => {
    const r = st.cards, el = $("#cres");
    if (!r.length) { el.innerHTML = `<div class="empty"><div class="e">${ic("cards")}</div><h3>Aucune carte</h3>Vérifie l'orthographe ou retire le numéro.</div>`; return; }
    el.innerHTML = `<div class="card-grid">${r.map((c, i) => `<div class="ctile" data-i="${i}" style="animation-delay:${Math.min(i, 20) * 18}ms"><div class="img">${c.image ? `<img src="${esc(c.image)}" loading="lazy">` : ""}</div>
      <div class="cap"><b>${esc(c.title)}</b>${esc([c.set_name, c.number].filter(Boolean).join(" · "))}${c.prices?.normal?.trend ? ` · <span class="val" style="font-size:13px">${eur(c.prices.normal.trend)}</span>` : ""}</div></div>`).join("")}</div>`;
    el.onclick = (e) => { const t = e.target.closest(".ctile"); if (t) openCard(r[+t.dataset.i]); };
  };
  if (st.cards.length) grid();
}
async function openCard(c) {
  const sh = sheet(`<div class="spinner"></div>`);
  let d;
  try { d = await api(`/api/cards/${c.game}/${encodeURIComponent(c.id)}?log=1`); } catch (e) { sh.innerHTML = `<div class="grip"></div><p class="muted">Erreur : ${esc(e.message)}</p>`; return; }
  let finish = "", cond = "NM", asked = "";
  const draw = () => {
    const m = cardMarket(d.prices, finish), value = m ? m.median * coefFor("carte", cond) : null;
    sh.innerHTML = `<div class="grip"></div>${d.image ? `<div class="card-big"><img src="${esc(d.image)}"></div>` : ""}
      <h2 style="text-align:center;margin-bottom:4px">${esc(d.title)}</h2><p class="muted" style="text-align:center;margin-top:0">${esc([d.set_name, d.number && `n° ${d.number}`, d.rarity, d.language].filter(Boolean).join(" · "))}</p>
      ${d.owned?.length ? `<div class="owned" style="margin-bottom:12px">✓ Déjà dans ta collection (${d.owned.map((o) => `${o.quantity}× ${esc(o.condition)}`).join(", ")})</div>` : ""}
      <div class="form"><div class="field"><label>Finition</label><select class="input" id="cfin">${[["", "Normale"], ["holo", "Holo"], ["reverse", "Reverse"], ["foil", "Foil"]].map(([k, l]) => `<option value="${k}" ${finish === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="field"><label>Quantité</label><input class="input" id="cqty" type="number" min="1" value="1"></div>
        <div class="field full"><label>État</label>${pickerHTML(S.meta.conditions_cards, cond, "cond")}</div></div>
      <div class="value-card" style="margin-top:14px"><div class="lbl">Valeur · ${esc(condLabel(cond))}</div><div class="big">${eur(value)}</div>
        ${m ? `<div class="line">Tendance ${eur(m.median)}${m.low ? ` · bas ${eur(m.low)}` : ""}</div><div class="src">${esc(m.source)}</div>${trioHTML(value)}` : `<div class="line">Pas de prix pour cette carte.</div>`}
        <div class="field" style="margin-top:12px;position:relative;z-index:1"><label>Prix demandé (€)</label><input class="input" id="cask" inputmode="decimal" value="${esc(asked)}"></div><div id="cvd"></div></div>
      <div class="h3">Ventes réelles</div>${linksHTML(quickLinks(`${d.title} ${String(d.number || "").split("/")[0]}`.trim(), "carte", d.game))}
      <div class="btns" style="margin-top:16px"><button class="btn" id="cw">${ic("star")} Envie</button><button class="btn primary" id="ca">${ic("plus")} Ajouter</button></div>`;
    $("#cfin", sh).onchange = (e) => { finish = e.target.value; draw(); };
    bindPicker($(".picker.cond", sh), (val) => { cond = val; draw(); });
    const upd = () => { asked = $("#cask", sh).value; $("#cvd", sh).innerHTML = verdictHTML(value, +asked.replace(",", ".")); };
    $("#cask", sh).oninput = upd; upd();
    const save = async (status) => {
      const body = { category: "carte", game: d.game, ref_external: d.id, title: d.title, subtitle: d.subtitle || "", set_name: d.set_name, number: d.number, rarity: d.rarity,
        language: d.language || "FR", finish, condition: cond, quantity: +$("#cqty", sh).value || 1, status, cover_url: d.image, year: d.year || "",
        market_value: m?.median ?? null, estimated_value: value ? round2(value) : null, value_source: m?.source || "", value_updated_at: m ? nowStamp() : "",
        purchase_price: status === "owned" && parseFloat(asked) ? parseFloat(asked.replace(",", ".")) : null, auto_estimate: false };
      try { const sv = await api("/api/items", { method: "POST", body }); patchScan(d.scan_id, { added_item_id: sv.id, asked_price: parseFloat(asked) || null }); closeSheet(); toast(status === "wishlist" ? "Ajoutée à tes envies " : "Carte rangée ✓"); if (status !== "wishlist") shelve(sv.cover_url); window.dispatchEvent(new Event("cm:changed")); } catch (e) { toast(e.message); }
    };
    $("#ca", sh).onclick = () => save("owned"); $("#cw", sh).onclick = () => save("wishlist");
  };
  draw();
}
