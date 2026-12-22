// Lecture hors connexion : tomes gardés sur l'appareil, progression et statistiques envoyées au retour du réseau
import { collapse } from "./motion.js";
import { $, $$, api, esc, ic, S, toast, sheet, view, openPhoneSheet, closeSheet } from "./core.js";

const BOX = "cm-offline", IDX = "/offline/index";
const J = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
export const canOff = () => "caches" in window && window.isSecureContext && "serviceWorker" in navigator;
export const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace(".", ",")} Go` : `${Math.max(1, Math.round(n / 1e6))} Mo`);

let list = [];
const box = () => caches.open(BOX);
export const ready = (async () => { if (!canOff()) return; try { const r = await (await box()).match(IDX); if (r) list = await r.json(); } catch (e) {} })();
const keep = async () => (await box()).put(IDX, new Response(JSON.stringify(list), { headers: { "Content-Type": "application/json" } }));
export const saved = () => list.filter((x) => x.ok);
export const has = (id) => list.some((x) => x.id === id && x.ok);

// ------------------------------------------------------------ téléchargement, un tome après l'autre
let queue = [], cur = null;
export const waiting = (id) => cur?.id === id || queue.includes(id);
function needHttps() {
  const sh = sheet(`<h2>Ouvre l'adresse sécurisée</h2><p class="muted">Le navigateur ne garde des tomes que sur une adresse en https. Ouvre CollecMaison avec son adresse Cloudflare, puis relance le téléchargement.</p><div class="btns"><button class="btn primary" id="oh">${ic("phone")} Voir l'adresse</button></div>`);
  $("#oh", sh).onclick = () => openPhoneSheet();
}
export async function download(ids) {
  if (!canOff()) return needHttps();
  await ready; try { navigator.storage?.persist?.(); } catch (e) {}
  const add = ids.filter((id) => !has(id) && !waiting(id));
  if (!add.length) return toast(ids.some(waiting) ? "Téléchargement déjà en cours" : "Déjà sur cet appareil");
  queue.push(...add); bar(); if (!cur) pump();
}
async function pump() {
  while (queue.length) {
    const id = queue.shift(); cur = { id, stop: false, done: 0, total: 0, name: "" }; bar();
    try { await one(cur); if (!cur.stop) toast(`${cur.name} est sur cet appareil`); }
    catch (e) { queue = []; toast(e.name === "QuotaExceededError" ? "Plus assez de place sur l'appareil : supprime des tomes déjà lus" : `Téléchargement interrompu${navigator.onLine ? "" : " : pas de réseau"}. Reprends-le dans « Sur cet appareil »`); }
  }
  cur = null; bar(); dispatchEvent(new Event("cm:saved"));
}
async function one(c) {
  const c0 = await box(), base = `/api/komga/books/${c.id}`, b = await api(base);
  const pages = b.pages_info.map((p) => p.n); c.total = pages.length; c.name = `${b.series_title || b.title}, tome ${b.number || "?"}`;
  let e = list.find((x) => x.id === c.id);
  if (!e) { e = { id: c.id, at: Date.now() }; list.push(e); }
  Object.assign(e, { series_id: b.series_id, series: b.series_title || b.title, number: b.number, pages: pages.length, ok: false }); await keep(); bar();
  const grab = async (u) => {
    const hit = await c0.match(u, { ignoreVary: true }); if (hit) return (await hit.blob()).size;
    for (let k = 0; ; k++) {
      try { const r = await fetch(u); if (!r.ok || r.redirected) throw new Error(`page ${r.status}`); const bl = await r.blob(); await c0.put(u, new Response(bl, { headers: { "Content-Type": r.headers.get("Content-Type") || "image/jpeg" } })); return bl.size; }
      catch (er) { if (k >= 2 || er.name === "QuotaExceededError" || c.stop) throw er; await new Promise((r) => setTimeout(r, 900 * (k + 1))); }
    }
  };
  await c0.put(base, new Response(JSON.stringify(b), { headers: { "Content-Type": "application/json" } }));
  await grab(`/api/komga/thumb/books/${c.id}`).catch(() => {});
  let bytes = 0; const todo = pages.slice();
  await Promise.all([1, 2, 3].map(async () => { while (todo.length && !c.stop) { bytes += await grab(`${base}/pages/${todo.shift()}`); c.done++; bar(); } }));
  if (c.stop) return remove(c.id);
  Object.assign(e, { ok: true, bytes }); await keep();
}
export async function remove(id) {
  const c = await box(), base = `/api/komga/books/${id}`;
  for (const k of await c.keys()) { const p = new URL(k.url).pathname; if (p === base || p.startsWith(`${base}/`) || p === `/api/komga/thumb/books/${id}`) await c.delete(k, { ignoreVary: true }); }
  list = list.filter((x) => x.id !== id); await keep(); dispatchEvent(new Event("cm:saved"));
}
function bar() {
  let el = $("#dlbar");
  if (!cur) return el && el.remove();
  if (!el) { el = Object.assign(document.createElement("div"), { id: "dlbar" }); el.setAttribute("role", "status"); document.body.append(el); el.innerHTML = `${ic("download")}<span><b></b><small></small><i><u></u></i></span><button aria-label="Annuler le téléchargement">${ic("close")}</button>`; $("button", el).onclick = () => { queue = []; if (cur) cur.stop = true; }; }
  $("b", el).textContent = cur.name || "Préparation…"; $("small", el).textContent = `${cur.total ? `${cur.done} pages sur ${cur.total}` : ""}${queue.length ? `${cur.total ? ", " : ""}puis ${queue.length} autre${queue.length > 1 ? "s" : ""}` : ""}`; $("u", el).style.width = `${cur.total ? (cur.done / cur.total) * 100 : 0}%`;
}

// ------------------------------------------------------------ progression et journal gardés tant que le serveur ne répond pas
export const pending = (id) => J("cm.pending", {})[id];
export const holdProgress = (id, body) => { const p = J("cm.pending", {}); p[id] = body; put("cm.pending", p); };
export const dropProgress = (id) => { const p = J("cm.pending", {}); if (p[id]) { delete p[id]; put("cm.pending", p); } };
export function logReading(body) {
  fetch("/api/reading-log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).then((r) => { if (r.status >= 500) throw 0; }).catch(() => put("cm.plog", [...J("cm.plog", []), body].slice(-400)));
}
let syncing = false;
export async function sync() {
  if (syncing || !navigator.onLine) return; syncing = true; let n = 0;
  const post = (u, b) => fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
  try {
    for (const [id, p] of Object.entries(J("cm.pending", {}))) {
      const r = await fetch(`/api/komga/books/${id}`, { headers: { "X-Direct": "1" } });
      if (r.status === 404) { dropProgress(id); continue; }
      if (!r.ok || r.redirected) throw 0;
      const b = await r.json();                                    // un autre appareil est allé plus loin entre-temps : on garde sa position
      if (!b.completed && (p.completed || p.page > (b.page || 0))) { const w = await post(`/api/komga/books/${id}/progress`, p); if (!w.ok) throw 0; n++; }
      const now = pending(id); if (now && now.page === p.page) dropProgress(id);
    }
    const L = J("cm.plog", []);
    while (L.length) { const r = await post("/api/reading-log", L[0]); if (r.status >= 500 || r.status === 401) throw 0; L.shift(); put("cm.plog", L); }
    if (n) toast(n > 1 ? `${n} lectures envoyées à Komga` : "Ta progression est envoyée à Komga");
  } catch (e) {}
  syncing = false;
}
addEventListener("online", () => setTimeout(sync, 800)); document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); }); setTimeout(sync, 3500);

// ------------------------------------------------------------ page « Sur cet appareil »
export async function viewSaved(off = false) {
  await ready; const v = view();
  const est = canOff() && navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => ({})) : {};
  const draw = () => {
    const L = list.slice().sort((a, b) => a.series.localeCompare(b.series, "fr") || (parseFloat(a.number) || 0) - (parseFloat(b.number) || 0)), tot = L.reduce((n, x) => n + (x.bytes || 0), 0);
    v.innerHTML = `<div class="page-head"><div><h1>Sur cet appareil</h1><div class="sub">${L.length ? `${L.length} tome${L.length > 1 ? "s" : ""}, ${size(tot)}${est.quota ? ` sur ${size(est.quota)} disponibles` : ""}` : "Des tomes à lire sans réseau"}</div></div></div>
      ${off ? `<div class="off-note">${ic("cloud")}<span><b>Pas de connexion au serveur.</b> Tu peux lire les tomes ci-dessous. Ta progression partira vers Komga au retour du réseau.</span><button class="btn sm" id="of-re">Réessayer</button></div>` : ""}
      ${L.length ? `<div class="sv-list">${L.map((x) => { const p = pending(x.id); return `<div class="sv" data-id="${esc(x.id)}"><a class="sv-cv" href="#/lire/${esc(x.id)}"><img src="/api/komga/thumb/books/${esc(x.id)}" alt="" onerror="this.remove()"></a><div class="sv-t"><b>${esc(x.series)}</b><span>Tome ${esc(x.number || "?")}, ${x.pages} pages${x.bytes ? `, ${size(x.bytes)}` : ""}</span>${p ? `<em>${p.completed ? "Terminé" : `Page ${p.page}`}, à envoyer</em>` : ""}${x.ok ? "" : `<em>${waiting(x.id) ? "Téléchargement en cours" : "Téléchargement incomplet"}</em>`}</div>
        <div class="sv-a">${x.ok ? `<a class="btn primary" href="#/lire/${esc(x.id)}">${ic("play")} Lire</a>` : waiting(x.id) ? "" : `<button class="btn" data-go>${ic("download")} Reprendre</button>`}<button class="btn sq" data-del aria-label="Supprimer de cet appareil" title="Supprimer de cet appareil">${ic("trash")}</button></div></div>`; }).join("")}</div>
        <label class="switch-line" id="sv-auto"><span class="switch ${J("cm.offauto", false) ? "on" : ""}"></span><span>Supprimer un tome de l'appareil quand je l'ai fini</span></label>
        <p class="muted sv-note">Ces tomes appartiennent à ce navigateur et à l'adresse <b>${esc(location.host)}</b>. Si l'adresse Cloudflare change, il faudra les télécharger de nouveau.</p>`
      : `<div class="empty"><div class="e">${ic("download")}</div><h3>Aucun tome téléchargé</h3>Ouvre un tome, puis choisis « Télécharger sur cet appareil » dans le menu ⋯.${off ? "" : `<br><br><a class="btn primary" href="#/lecture">Choisir un tome</a>`}</div>`}`;
    const re = $("#of-re", v); if (re) re.onclick = () => location.reload();
    const au = $("#sv-auto", v); if (au) au.onclick = () => { put("cm.offauto", !J("cm.offauto", false)); $(".switch", au).classList.toggle("on"); };
    $$(".sv", v).forEach((el) => { const id = el.dataset.id; $("[data-del]", el).onclick = async () => { if (waiting(id)) { if (cur?.id === id) cur.stop = true; queue = queue.filter((x) => x !== id); } else { await collapse(el); await remove(id); } draw(); }; const g = $("[data-go]", el); if (g) g.onclick = async () => { await download([id]); draw(); }; });
  };
  draw();
  const re = () => (v.isConnected && $(".page-head h1", v)?.textContent === "Sur cet appareil" ? draw() : removeEventListener("cm:saved", re)); addEventListener("cm:saved", re);
}
export const autoClean = (id) => { if (J("cm.offauto", false) && has(id)) setTimeout(() => remove(id), 1500); };
S.off = { has, download, remove, waiting };
