// Correction des cases au doigt : choisir, déplacer, dessiner, couper, fusionner, remettre dans l'ordre
import { $, $$, api, ic, toast } from "./core.js";

const TOOLS = [["pick", "hand", "Choisir", "Touche une case pour la choisir. Glisse-la, ou tire un coin."], ["draw", "drawbox", "Dessiner", "Trace une nouvelle case en diagonale."], ["cut", "cut", "Couper", "Trace un trait à travers la case à séparer."], ["order", "order", "Ordre", "Touche les cases dans l'ordre de lecture."]];
const box = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

// src, W, H : la page ; rects : cases actuelles (pixels de la page) ; onDone(cases | null) après enregistrement
export function editPanels({ bookId, page, src, W, H, rects, rtl, onDone }) {
  $(".pe")?.remove();
  let L = rects.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, poly: r.poly || null })), sel = new Set(), tool = "pick", ord = [], hist = [], g = null, s = 1;
  const el = Object.assign(document.createElement("div"), { className: "pe" });
  el.innerHTML = `<div class="pe-top"><button class="ibtn" data-x="close" aria-label="Fermer sans enregistrer">${ic("close")}</button><b>Cases de la page ${page}</b><button class="ibtn" data-x="undo" aria-label="Annuler la dernière action" title="Annuler la dernière action">${ic("undo")}</button><button class="btn primary" data-x="ok">Enregistrer</button></div>
    <div class="pe-mid"><div class="pe-page"><img src="${src}" alt="" draggable="false"><div class="pe-l"></div></div></div>
    <div class="pe-bot"><p class="pe-tip" aria-live="polite"></p><div class="pe-ctx"></div><div class="pe-tools">${TOOLS.map(([k, i, l]) => `<button data-t="${k}">${ic(i)}<span>${l}</span></button>`).join("")}</div></div>`;
  document.body.append(el);
  const pg = $(".pe-page", el), lay = $(".pe-l", el), mid = $(".pe-mid", el);
  const snap = () => { hist.push(JSON.stringify(L)); if (hist.length > 40) hist.shift(); };
  const fit = () => { s = Math.min((mid.clientWidth - 24) / W, (mid.clientHeight - 16) / H); pg.style.width = `${W * s}px`; pg.style.height = `${H * s}px`; draw(); };
  const st = (r) => `left:${r.x * s}px;top:${r.y * s}px;width:${r.w * s}px;height:${r.h * s}px`;
  function draw() {
    lay.innerHTML = L.map((r, i) => { const o = ord.indexOf(i), n = tool === "order" ? (o >= 0 ? o + 1 : "") : i + 1; return `<div class="pe-b ${sel.has(i) ? "on" : ""} ${tool === "order" && o < 0 ? "todo" : ""}" style="${st(r)}"><span>${n}</span>${tool === "pick" && sel.has(i) && sel.size === 1 ? ["nw", "ne", "sw", "se"].map((c) => `<i class="${c}" data-c="${c}"></i>`).join("") : ""}</div>`; }).join("") + `<div class="pe-g" hidden></div>`;
    $$("[data-t]", el).forEach((b) => { b.classList.toggle("on", b.dataset.t === tool); b.setAttribute("aria-pressed", b.dataset.t === tool); });
    $(".pe-tip", el).textContent = !L.length && tool === "pick" ? "Aucune case : dessine la première." : TOOLS.find((t) => t[0] === tool)[3];
    $('[data-x="undo"]', el).disabled = !hist.length;
    $(".pe-ctx", el).innerHTML = sel.size ? `${sel.size > 1 ? `<button class="btn" data-x="merge">${ic("merge")} Fusionner</button>` : ""}<button class="btn" data-x="del">${ic("trash")} Supprimer</button>` : tool === "pick" ? `<button class="btn" data-x="whole">Page entière</button><button class="btn" data-x="auto">Détection automatique</button>` : "";
  }
  const at = (e) => { const r = pg.getBoundingClientRect(); return { x: Math.max(0, Math.min(W, (e.clientX - r.left) / s)), y: Math.max(0, Math.min(H, (e.clientY - r.top) / s)) }; };
  // case touchée : la plus petite sous le doigt
  const hit = (p) => { let b = -1; L.forEach((r, i) => { if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h && (b < 0 || r.w * r.h < L[b].w * L[b].h)) b = i; }); return b; };
  // place d'une nouvelle case dans l'ordre de lecture : rangée par rangée, dans le sens du livre
  const place = (n) => { const i = L.findIndex((r) => { const ov = Math.min(r.y + r.h, n.y + n.h) - Math.max(r.y, n.y); return ov > 0.4 * Math.min(r.h, n.h) ? (rtl ? n.x + n.w / 2 > r.x + r.w / 2 : n.x + n.w / 2 < r.x + r.w / 2) : n.y < r.y; }); L.splice(i < 0 ? L.length : i, 0, n); return i < 0 ? L.length - 1 : i; };
  function cut(a, b) {
    const hor = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y), c = hor ? (a.y + b.y) / 2 : (a.x + b.x) / 2, lo = hor ? Math.min(a.x, b.x) : Math.min(a.y, b.y), hi = hor ? Math.max(a.x, b.x) : Math.max(a.y, b.y), out = []; let n = 0;
    for (const r of L) {
      const p0 = hor ? r.y : r.x, len = hor ? r.h : r.w, q0 = hor ? r.x : r.y, ql = hor ? r.w : r.h, ov = Math.min(hi, q0 + ql) - Math.max(lo, q0);
      if (c > p0 + len * 0.04 && c < p0 + len * 0.96 && ov > ql * 0.4) {
        n++; const A = hor ? { x: r.x, y: r.y, w: r.w, h: c - r.y } : { x: r.x, y: r.y, w: c - r.x, h: r.h }, B = hor ? { x: r.x, y: c, w: r.w, h: r.y + r.h - c } : { x: c, y: r.y, w: r.x + r.w - c, h: r.h };
        out.push(...(!hor && rtl ? [B, A] : [A, B]));
      } else out.push(r);
    }
    if (!n) return toast("Le trait doit traverser une case d'un bord à l'autre");
    snap(); L = out;
  }
  pg.addEventListener("pointerdown", (e) => {
    if (g) return; e.preventDefault(); pg.setPointerCapture(e.pointerId);
    const p = at(e), i = hit(p), c = e.target.dataset?.c;
    g = { id: e.pointerId, a: p, i, c, moved: false };
    if (tool === "pick") { if (c) { g.i = [...sel][0]; g.r = { ...L[g.i] }; } else if (sel.has(i)) g.r = { ...L[i] }; }
  });
  pg.addEventListener("pointermove", (e) => {
    if (!g || g.id !== e.pointerId) return;
    const p = at(e), dx = p.x - g.a.x, dy = p.y - g.a.y; if (!g.moved && Math.hypot(dx, dy) * s < 6) return;
    const gh = $(".pe-g", lay); g.p = p;
    if (tool === "draw") { g.moved = true; gh.hidden = false; gh.className = "pe-g"; gh.style.cssText = st(box(g.a, p)); }
    else if (tool === "cut") { g.moved = true; const hor = Math.abs(dx) >= Math.abs(dy); gh.hidden = false; gh.className = "pe-g line"; gh.style.cssText = st(hor ? { x: Math.min(g.a.x, p.x), y: (g.a.y + p.y) / 2, w: Math.abs(dx), h: 0 } : { x: (g.a.x + p.x) / 2, y: Math.min(g.a.y, p.y), w: 0, h: Math.abs(dy) }); }
    else if (tool === "pick" && g.r) {
      if (!g.moved) { snap(); g.moved = true; }
      const r = g.r, m = Math.min(W, H) * 0.02; let n;
      if (g.c) { const x0 = g.c.includes("w") ? Math.min(r.x + dx, r.x + r.w - m) : r.x, x1 = g.c.includes("e") ? Math.max(r.x + r.w + dx, r.x + m) : r.x + r.w, y0 = g.c.includes("n") ? Math.min(r.y + dy, r.y + r.h - m) : r.y, y1 = g.c.includes("s") ? Math.max(r.y + r.h + dy, r.y + m) : r.y + r.h; n = { x: Math.max(0, x0), y: Math.max(0, y0) }; n.w = Math.min(W, x1) - n.x; n.h = Math.min(H, y1) - n.y; }
      else n = { x: Math.max(0, Math.min(W - r.w, r.x + dx)), y: Math.max(0, Math.min(H - r.h, r.y + dy)), w: r.w, h: r.h };
      L[g.i] = { ...n, poly: null }; const bx = $$(".pe-b", lay)[g.i]; if (bx) bx.style.cssText = st(n);
    }
  });
  const end = (e) => {
    if (!g || g.id !== e.pointerId) return; const q = g; g = null;
    if (e.type === "pointercancel") return draw();
    if (tool === "draw" && q.moved) { const n = { ...box(q.a, q.p), poly: null }; if (n.w > W * 0.03 && n.h > H * 0.015) { snap(); sel = new Set([place(n)]); tool = "pick"; } }
    else if (tool === "cut" && q.moved) cut(q.a, q.p);
    else if (tool === "order" && q.i >= 0 && !ord.includes(q.i)) { ord.push(q.i); if (ord.length === L.length) { applyOrder(); tool = "pick"; toast("Nouvel ordre appliqué"); } }
    else if (tool === "pick" && !q.moved) { if (q.i < 0) sel.clear(); else sel.has(q.i) ? sel.delete(q.i) : sel.add(q.i); }
    draw();
  };
  pg.addEventListener("pointerup", end); pg.addEventListener("pointercancel", end);
  function applyOrder() { if (!ord.length) return; snap(); L = [...ord, ...L.map((_, i) => i).filter((i) => !ord.includes(i))].map((i) => L[i]); ord = []; }
  const close = () => { removeEventListener("resize", fit); removeEventListener("keydown", key, true); el.remove(); };
  const save = async (rs) => {
    const f = rs && rs.map((r) => [r.x / W, r.y / H, r.w / W, r.h / H, ...(r.poly ? [r.poly.map(([x, y]) => [x / W, y / H])] : [])]);
    try { const r = await api(`/api/panel-fixes/${bookId}/${page}`, { method: "PUT", body: { rects: f } }); close(); toast(rs ? "Cases enregistrées pour cette page" : "Détection automatique rétablie"); onDone(r.rects); } catch (e) { toast(`Cases non enregistrées : ${e.message}`); }
  };
  const act = (x) => {
    if (x === "close") return close();
    if (x === "undo") { if (hist.length) { L = JSON.parse(hist.pop()); sel.clear(); ord = []; } }
    if (x === "ok") { applyOrder(); return save(L.length ? L : [{ x: 0, y: 0, w: W, h: H }]); }
    if (x === "auto") return save(null);
    if (x === "whole") { snap(); L = [{ x: 0, y: 0, w: W, h: H, poly: null }]; sel.clear(); }
    if (x === "del") { snap(); L = L.filter((_, i) => !sel.has(i)); sel.clear(); }
    if (x === "merge") { snap(); const ix = [...sel].sort((a, b) => a - b), R = ix.map((i) => L[i]), x0 = Math.min(...R.map((r) => r.x)), y0 = Math.min(...R.map((r) => r.y)), u = { x: x0, y: y0, w: Math.max(...R.map((r) => r.x + r.w)) - x0, h: Math.max(...R.map((r) => r.y + r.h)) - y0, poly: null }; L[ix[0]] = u; L = L.filter((_, i) => i === ix[0] || !sel.has(i)); sel = new Set([ix[0]]); }
    draw();
  };
  el.addEventListener("click", (e) => { const x = e.target.closest("[data-x]")?.dataset.x, t = e.target.closest("[data-t]")?.dataset.t; if (x) act(x); else if (t) { if (tool === "order") applyOrder(); tool = t; sel.clear(); draw(); } });
  // le lecteur ne reçoit pas les touches tant que l'éditeur est ouvert
  const key = (e) => { e.stopPropagation(); if (e.key === "Escape") close(); if ((e.key === "Delete" || e.key === "Backspace") && sel.size) { e.preventDefault(); act("del"); } if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); act("undo"); } };
  addEventListener("keydown", key, true); addEventListener("resize", fit); fit();
}
