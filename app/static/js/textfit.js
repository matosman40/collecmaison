// Lisibilité en lecture vignette par vignette.
// 1. analysePage() MESURE le texte réel de la page (lignes de caractères, claires ou foncées, horizontales ou verticales) :
//    la taille du texte n'est jamais supposée, elle vient de l'image.
// 2. planViews() décide, case par case : si le texte reste lisible quand la case tient à l'écran, on la montre entière ;
//    sinon on la lit en « parties » dont les coupes tombent d'abord dans les gouttières, sinon à l'endroit le moins chargé,
//    et jamais au milieu d'une ligne ou d'une bulle quand on peut l'éviter.

import { findBubbles } from "./bubbles.js";

const mkCanvas = (w, h) => { if (typeof document === "undefined") return new OffscreenCanvas(w, h); const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
const cache = new Map();                      // clé de page -> analyse (quelques pages seulement)
export const ZOOM_MAX = 4;
export const TEXT_PRIOR = 0.0088;             // taille de texte d'une BD courante / hauteur de référence, si rien n'a pu être mesuré
const TONE_N = 9;   // taches minuscules par carré de 16 px à partir de laquelle on parle de trame
const WIN = 300, CUT_TEXT = 1000, CUT_INK = 100, IMB = 150;   // coûts du découpage (voir slice1D)

export const refOf = (W0, H0) => Math.min(H0, W0 * 1.45);     // une longue bande (webtoon) ne sert pas de référence

export const DBG = { on: false, rej: [] };
export const hasPage = (key) => cache.has(key);
export function analysePage(img, key) {
  if (key && cache.has(key)) return cache.get(key);
  let pg = null;
  try { pg = analyse(img); } catch (e) { pg = null; }
  if (!pg) {
    const W0 = img.naturalWidth || img.width || 1, H0 = img.naturalHeight || img.height || 1;
    pg = { W0, H0, ref: refOf(W0, H0), sc: 1, lines: [], blocks: [], cap: 0, glyphs: 0, failed: true, bubbles: [], bmap: null, profile: () => null };
  }
  if (key) { cache.set(key, pg); if (cache.size > 5) cache.delete(cache.keys().next().value); }
  return pg;
}

// une analyse revenue du fil d'arrière-plan retrouve sa fonction de coût
export const attachProfile = (pg) => { pg.profile = pg.failed ? () => null : (axis, a, b, c0, c1) => profile(pg, axis, a, b, c0, c1); return pg; };

// ------------------------------------------------------------------------------------------------ mesure du texte
function analyse(img) {
  const T0 = performance.now(), tm = {}; const mark = (k) => { tm[k] = performance.now() - T0; };
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  if (!W0 || !H0) return null;
  const sc = Math.min(1, 1100 / W0, Math.sqrt(2.6e6 / (W0 * H0)));
  const w = Math.max(16, Math.round(W0 * sc)), h = Math.max(16, Math.round(H0 * sc));
  const cv = mkCanvas(w, h);
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, w, h);
  mark("draw");
  const px = g.getImageData(0, 0, w, h).data;           // peut lever une exception (image « teintée ») : gérée par l'appelant
  const N = w * h, gray = new Uint8Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) gray[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
  const ref = refOf(w, h);

  mark("gray");
  // fond de la page : médiane du pourtour (blanc, noir, ou une teinte) ; « encre » = tout ce qui s'en écarte nettement
  const rim = [];
  for (let x = 0; x < w; x += 2) { rim.push(gray[x], gray[(h - 1) * w + x], gray[w + x], gray[(h - 2) * w + x]); }
  for (let y = 0; y < h; y += 2) { rim.push(gray[y * w], gray[y * w + w - 1], gray[y * w + 1], gray[y * w + w - 2]); }
  rim.sort((a, b) => a - b);
  const bg = rim[rim.length >> 1];
  const ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) ink[i] = Math.abs(gray[i] - bg) > 38 ? 1 : 0;

  // seuil local (moyenne glissante par image intégrale) : texte foncé sur clair, et clair sur foncé
  const r = Math.max(7, Math.min(16, Math.round(ref * 0.011)));
  const W1 = w + 1, S = new Int32Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0; const o = (y + 1) * W1, p = y * W1, gy = y * w;
    for (let x = 0; x < w; x++) { row += gray[gy + x]; S[o + x + 1] = S[p + x + 1] + row; }
  }
  mark("integral");
  const D = new Uint8Array(N), L = new Uint8Array(N), full = 1 / ((2 * r + 1) * (2 * r + 1));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), a0 = y0 * W1, a1 = y1 * W1, inY = y >= r && y < h - r;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = S[a1 + x1] - S[a0 + x1] - S[a1 + x0] + S[a0 + x0];
      const m = inY && x >= r && x < w - r ? sum * full : sum / ((x1 - x0) * (y1 - y0));
      const v = gray[y * w + x];
      if (v < m - 26) { if (v < 185 && m > 100) D[y * w + x] = 1; } else if (v > m + 26 && v > 110 && m < 170) L[y * w + x] = 1;
    }
  }

  mark("thresh");
  const minH = Math.max(4, ref * 0.0042), maxH = ref * 0.06;
  const polLines = [];
  for (const [mask, pol] of [[D, 0], [L, 1]]) {
    const comps = components(mask, w, h, minH, maxH); mark("comps" + pol);
    if (DBG.on) (DBG.comps = DBG.comps || []).push({ pol, comps });
    const ck = (ls) => ls.map((l) => (inTone(l, comps, w, h) ? null : checkLine(l, gray, w, h, pol))).filter(Boolean).filter((l) => l.cap >= minH);
    mark("lines" + pol);
    polLines.push({ pol, lh: ck(linesOf(comps, false)), lv: ck(linesOf(comps, true, minH)) });
  }
  // une page est lue dans un seul sens (horizontal, ou vertical pour le japonais) : on garde celui qui explique le plus de caractères
  const sum = (k) => polLines.reduce((t, q) => t + q[k].reduce((u, l) => u + l.n, 0), 0);
  const gh = sum("lh"), gv = sum("lv"), useV = gv > gh * 1.5 && gv >= 15;
  const cand = [];
  for (const q of polLines) for (const l of useV ? q.lv : q.lh) cand.push({ ...l, pol: q.pol, vert: useV });
  mark("checked");
  // doublons (même ligne vue en clair et en foncé, contours de lettres) : on garde la plus fournie
  cand.sort((a, b) => b.n - a.n);
  const lines = [];
  for (const c of cand) {
    if (lines.some((k) => overlapFrac(k, c) > 0.5)) continue;
    lines.push(c);
  }
  const out = lines.map((l) => ({ other: l.other, gf: l.gf, contrast: l.contrast, x: l.x0 / sc, y: l.y0 / sc, w: (l.x1 - l.x0) / sc, h: l.cap / sc, y1: l.y1 / sc, n: l.n, vert: l.vert, bw: (l.x1 - l.x0) / sc, bh: (l.y1 - l.y0) / sc }));
  // ligne : x,y = coin haut-gauche de la boîte ; h = taille (hauteur de majuscule) du caractère ; bw/bh = boîte
  const glyphs = out.reduce((s, l) => s + l.n, 0);
  const cap = wquant(out.map((l) => [l.h, l.n]), 0.5);
  const blocks = makeBlocks(out);

  const pg = { W0, H0, ref: refOf(W0, H0), sc, w, h, lines: out, blocks, cap, glyphs, ink, failed: false };
  const B = findBubbles(pg, gray); pg.bubbles = B.list; pg.bmap = B.map;
  // une coupe ne doit pas traverser une bulle : son contour réel remplace la marge estimée
  for (const k of blocks) if (k.b && k.b.closed) { k.x0 = Math.min(k.x0, k.b.x0); k.y0 = Math.min(k.y0, k.b.y0); k.x1 = Math.max(k.x1, k.b.x1); k.y1 = Math.max(k.y1, k.b.y1); }
  mark("bubbles");
  pg.profile = (axis, a, b, c0, c1) => profile(pg, axis, a, b, c0, c1);
  mark("end"); if (DBG.on) DBG.t = tm;
  return pg;
}

// composantes connexes (8 voisins) d'un masque binaire ; on ne garde que celles qui ont une taille de caractère
function components(m, w, h, minH, maxH) {
  const N = w * h, lab = new Int32Array(N);
  let cap = 1 << 14, parent = new Int32Array(cap), n = 1;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (!m[i]) continue;
      const a = x > 0 ? lab[i - 1] : 0, b = y > 0 && x > 0 ? lab[i - w - 1] : 0, c = y > 0 ? lab[i - w] : 0, d = y > 0 && x < w - 1 ? lab[i - w + 1] : 0;
      let l = a || b || c || d;
      if (!l) {
        if (n >= cap) { cap *= 2; const np = new Int32Array(cap); np.set(parent); parent = np; }
        l = n; parent[n] = n; n++;
      } else {
        // fusionne les étiquettes voisines (8 voisins) sous la plus petite
        let ra = find(l);
        if (a) { const q = find(a); if (q < ra) ra = q; }
        if (b) { const q = find(b); if (q < ra) ra = q; }
        if (c) { const q = find(c); if (q < ra) ra = q; }
        if (d) { const q = find(d); if (q < ra) ra = q; }
        if (a) { const q = find(a); if (q !== ra) parent[q] = ra; }
        if (b) { const q = find(b); if (q !== ra) parent[q] = ra; }
        if (c) { const q = find(c); if (q !== ra) parent[q] = ra; }
        if (d) { const q = find(d); if (q !== ra) parent[q] = ra; }
        l = ra;
      }
      lab[i] = l;
    }
  }
  const x0 = new Int32Array(n).fill(1e9), y0 = new Int32Array(n).fill(1e9), x1 = new Int32Array(n).fill(-1), y1 = new Int32Array(n).fill(-1), ar = new Int32Array(n);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const l = lab[i]; if (!l) continue;
      const r = find(l);
      if (x < x0[r]) x0[r] = x; if (x > x1[r]) x1[r] = x; if (y < y0[r]) y0[r] = y; if (y > y1[r]) y1[r] = y; ar[r]++;
    }
  }
  const out = [], gw = Math.ceil(w / 16), dens = new Uint8Array(gw * Math.ceil(h / 16));
  for (let r = 1; r < n; r++) {
    if (parent[r] !== r || !ar[r]) continue;
    const cw = x1[r] - x0[r] + 1, ch = y1[r] - y0[r] + 1, fill = ar[r] / (cw * ch);
    if (ar[r] <= 36 && cw <= 7 && ch <= 7) { const k = ((y0[r] + y1[r]) >> 5) * gw + ((x0[r] + x1[r]) >> 5); if (dens[k] < 255) dens[k]++; }
    if (ch < minH || ch > maxH || cw > ch * 3.6 || cw < ch * 0.08) continue;
    if (cw > maxH * 3.6 || fill < 0.1 || (fill > 0.96 && cw > ch * 0.4)) continue;
    out.push({ x0: x0[r], y0: y0[r], x1: x1[r] + 1, y1: y1[r] + 1, a: ar[r] });
  }
  out.dens = dens; out.gw = gw;
  return out;
}

// regroupe des composantes en lignes (u = sens de la ligne, v = sens perpendiculaire)
function linesOf(cs, vert, minSide) {
  if (vert) cs = cs.filter((c) => { const cw = c.x1 - c.x0, ch = c.y1 - c.y0; return cw >= minSide * 0.75 && cw / ch >= 0.45 && cw / ch <= 2.2; });   // des caractères carrés, pas des traits
  const it = cs.map((c) => (vert ? { u0: c.y0, u1: c.y1, v0: c.x0, v1: c.x1, a: c.a } : { u0: c.x0, u1: c.x1, v0: c.y0, v1: c.y1, a: c.a }));
  it.sort((p, q) => p.u0 - q.u0);
  const done = []; let open = [];
  for (const c of it) {
    const hc = c.v1 - c.v0, cv = (c.v0 + c.v1) / 2;
    let best = null, bd = 1e9;
    const keep = [];
    for (const L of open) {
      const ha = L.sh / L.n;
      if (c.u0 - L.u1 > 2.4 * ha + 3) { done.push(L); continue; }
      keep.push(L);
      const gap = c.u0 - L.u1, dv = Math.abs(cv - L.sv / L.n), rr = hc / ha;
      if (dv <= 0.45 * Math.max(ha, hc) && rr >= 0.5 && rr <= 2 && gap >= -0.45 * ha && gap <= 1.8 * ha) {
        const d = Math.abs(gap) + dv; if (d < bd) { bd = d; best = L; }
      }
    }
    open = keep;
    if (best) { best.m.push(c); best.n++; best.sh += hc; best.sv += cv; if (c.u1 > best.u1) best.u1 = c.u1; if (c.v0 < best.v0) best.v0 = c.v0; if (c.v1 > best.v1) best.v1 = c.v1; }
    else open.push({ m: [c], n: 1, sh: hc, sv: cv, u0: c.u0, u1: c.u1, v0: c.v0, v1: c.v1 });
  }
  for (const L of open) done.push(L);
  const res = [];
  for (const L of done) {
    if (L.n < 3) continue;
    const hs = L.m.map((c) => c.v1 - c.v0).sort((p, q) => p - q);
    const cap = hs[Math.floor((hs.length - 1) * 0.85)];   // les grands caractères (capitales, hampes) donnent la taille du texte
    const span = L.u1 - L.u0, bh = L.v1 - L.v0;
    const rej = (why) => { if (DBG.on) DBG.rej.push({ why, n: L.n, cap, x0: vert ? L.v0 : L.u0, y0: vert ? L.u0 : L.v0, x1: vert ? L.v1 : L.u1, y1: vert ? L.u1 : L.v1, vert }); };
    if (span < 1.7 * cap) { rej("span"); continue; }
    const okH = hs.filter((v) => v >= 0.55 * cap && v <= 1.5 * cap).length;
    if (okH < 0.7 * L.n) { rej("hetero"); continue; }
    const dens = L.m.reduce((s, c) => s + c.a, 0) / (span * bh);
    if (dens > 0.66 || dens < 0.05) { rej("dens" + dens.toFixed(2)); continue; }
    const ws = L.m.map((c) => c.u1 - c.u0), mu = ws.reduce((s, v) => s + v, 0) / ws.length;
    const sd = Math.sqrt(ws.reduce((s, v) => s + (v - mu) * (v - mu), 0) / ws.length);
    const hm = hs.reduce((s, v) => s + v, 0) / hs.length, hsd = Math.sqrt(hs.reduce((s, v) => s + (v - hm) * (v - hm), 0) / hs.length);
    if (L.n >= 5 && sd / mu < 0.05 && hsd / hm < 0.05) { rej("trame"); continue; }  // trame / hachures : des points tous identiques
    res.push(vert ? { x0: L.v0, x1: L.v1, y0: L.u0, y1: L.u1, cap, n: L.n } : { x0: L.u0, x1: L.u1, y0: L.v0, y1: L.v1, cap, n: L.n });
  }
  return res;
}

// une trame (points serrés) ou des hachures : beaucoup de minuscules taches par carré de 16 px ; un texte en a très peu
function inTone(l, comps, w, h) {
  const { dens, gw } = comps, pad = Math.max(4, l.cap * 0.6);
  const gx0 = Math.max(0, (l.x0 - pad) >> 4), gx1 = Math.min(gw - 1, (l.x1 + pad) >> 4), gy0 = Math.max(0, (l.y0 - pad) >> 4), gy1 = Math.min(Math.ceil(h / 16) - 1, (l.y1 + pad) >> 4);
  let tot = 0, hi = 0;
  for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) { tot++; if (dens[gy * gw + gx] >= TONE_N) hi++; }
  if (DBG.on && tot && hi / tot >= 0.3) DBG.rej.push({ why: "tone", n: l.n, cap: l.cap, x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 });
  return tot > 0 && hi / tot >= 0.3;
}

// une vraie ligne de texte est posée sur un fond plat, avec un fort contraste : on rejette le reste (dessin, trame)
function checkLine(l, gray, w, h, pol) {
  const pad = Math.max(2, Math.round(l.cap * 0.35));
  const x0 = Math.max(0, l.x0 - pad), x1 = Math.min(w, l.x1 + pad), y0 = Math.max(0, l.y0 - pad), y1 = Math.min(h, l.y1 + pad);
  const hist = new Uint32Array(256); let tot = 0;
  for (let y = y0; y < y1; y++) { const o = y * w; for (let x = x0; x < x1; x++) { hist[gray[o + x]]++; tot++; } }
  const rj = (why) => { if (DBG.on) DBG.rej.push({ why, n: l.n, cap: l.cap, x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 }); return null; };
  if (tot < 30) return rj("tot");
  let acc = 0, med = 0;
  for (; med < 255; med++) { acc += hist[med]; if (acc >= tot / 2) break; }
  let near = 0, gl = 0, gs = 0;
  for (let v = 0; v < 256; v++) {
    const c = hist[v]; if (!c) continue;
    if (Math.abs(v - med) <= 40) near += c;
    else if (pol === 0 ? v < med - 40 : v > med + 40) { gl += c; gs += c * v; }
  }
  if (!gl) return rj("noglyph");
  const other = (tot - near - gl) / tot, gf = gl / tot, gm = gs / gl;
  if (other > 0.1 || gf < 0.08 || gf > 0.62) return rj("flat other" + other.toFixed(2) + " gf" + gf.toFixed(2));
  if (Math.abs(med - gm) < 95) return rj("contrast");
  l.other = other; l.gf = gf; l.contrast = Math.abs(med - gm);
  return l;
}

function overlapFrac(a, b) {
  const ix = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), iy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (ix <= 0 || iy <= 0) return 0;
  return (ix * iy) / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
}

// quantile pondéré de paires [valeur, poids]
function wquant(pairs, q) {
  if (!pairs.length) return 0;
  const s = pairs.slice().sort((a, b) => a[0] - b[0]), tot = s.reduce((t, p) => t + p[1], 0);
  let acc = 0;
  for (const [v, wt] of s) { acc += wt; if (acc >= tot * q) return v; }
  return s[s.length - 1][0];
}

// blocs de texte = lignes voisines (une bulle) ; on y ajoute une marge : une coupe ne doit pas passer dans la bulle
function makeBlocks(ls) {
  const n = ls.length, par = ls.map((_, i) => i);
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = ls[i], b = ls[j], cp = Math.max(a.h, b.h);
      const ox = Math.min(a.x + a.bw, b.x + b.bw) - Math.max(a.x, b.x), oy = Math.min(a.y + a.bh, b.y + b.bh) - Math.max(a.y, b.y);
      const gy = Math.max(a.y, b.y) - Math.min(a.y + a.bh, b.y + b.bh), gx = Math.max(a.x, b.x) - Math.min(a.x + a.bw, b.x + b.bw);
      const near = (ox > 0.3 * Math.min(a.bw, b.bw) && gy < 1.7 * cp) || (oy > 0.4 * Math.min(a.bh, b.bh) && gx < 1.4 * cp);
      if (near) par[find(i)] = find(j);
    }
  }
  const map = new Map();
  ls.forEach((l, i) => {
    const r = find(i), k = map.get(r);
    if (!k) map.set(r, { x0: l.x, y0: l.y, x1: l.x + l.bw, y1: l.y + l.bh, c: l.h, n: l.n });
    else { k.x0 = Math.min(k.x0, l.x); k.y0 = Math.min(k.y0, l.y); k.x1 = Math.max(k.x1, l.x + l.bw); k.y1 = Math.max(k.y1, l.y + l.bh); k.c = Math.max(k.c, l.h); k.n += l.n; }
  });
  return [...map.values()].map((k) => ({ x0: k.x0 - 0.8 * k.c, x1: k.x1 + 0.8 * k.c, y0: k.y0 - 1.1 * k.c, y1: k.y1 + 1.1 * k.c, n: k.n, c: k.c, rx0: k.x0, ry0: k.y0, rx1: k.x1, ry1: k.y1 }));
}

// ------------------------------------------------------------------------------------------------ coût d'une coupe
// pour une coupe perpendiculaire à l'axe (axe "y" = coupe horizontale) dans [a, b], la zone de travers étant [c0, c1] :
// coût de chaque position = quantité d'encre sur la ligne de coupe + une forte pénalité si elle traverse un bloc de texte
function profile(pg, axis, a, b, c0, c1) {
  const horiz = axis === "y", { sc, w, h, ink } = pg;
  const A0 = Math.max(0, Math.floor(a * sc)), A1 = Math.min(horiz ? h : w, Math.ceil(b * sc));
  const C0 = Math.max(0, Math.floor(c0 * sc)), C1 = Math.min(horiz ? w : h, Math.ceil(c1 * sc));
  const len = A1 - A0, span = C1 - C0;
  if (len < 4 || span < 4) return null;
  const cost = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let c = 0;
    if (horiz) { const o = (A0 + i) * w; for (let x = C0; x < C1; x++) c += ink[o + x]; }
    else for (let y = C0; y < C1; y++) c += ink[y * w + A0 + i];
    cost[i] = (CUT_INK * c) / span;
  }
  for (const bk of pg.blocks) {
    const p0 = horiz ? bk.y0 : bk.x0, p1 = horiz ? bk.y1 : bk.x1, q0 = horiz ? bk.x0 : bk.y0, q1 = horiz ? bk.x1 : bk.y1;
    const ov = Math.min(q1, c1) - Math.max(q0, c0);
    if (ov < Math.min(q1 - q0, c1 - c0) * 0.3) continue;
    const i0 = Math.max(0, Math.floor(p0 * sc) - A0), i1 = Math.min(len - 1, Math.ceil(p1 * sc) - A0);
    for (let i = i0; i <= i1; i++) cost[i] += CUT_TEXT;
  }
  return { o: A0 / sc, step: 1 / sc, cost };
}

// ------------------------------------------------------------------------------------------------ découpage d'un intervalle
// Découpe [a, b] en fenêtres d'au plus vmax, par programmation dynamique : le moins de fenêtres possible, des fenêtres
// équilibrées, et des coupes à coût minimal (gouttière vide > un peu d'encre > jamais à travers du texte tant qu'une autre coupe existe).
function slice1D(pg, axis, a, b, c0, c1, vmax) {
  if (b - a <= vmax * 1.001) return { wins: [[a, b]], cost: WIN, cuts: [] };
  const ov = 0.05 * vmax, vm = vmax - ov;
  const prof = pg && pg.profile ? pg.profile(axis, a, b, c0, c1) : null;
  const cand = [];
  const at = (i) => prof.o + (i + 0.5) * prof.step;
  if (prof) {
    const { cost, step } = prof, n = cost.length, edge = Math.max(2, Math.round((0.06 * vm) / step));
    // creux : plages presque vides, représentées par leur centre
    for (let i = edge, st = -1; i <= n - edge; i++) {
      const free = i < n - edge && cost[i] <= 15;
      if (free) { if (st < 0) st = i; continue; }
      if (st >= 0) { cand.push({ p: at((st + i - 1) / 2), c: cost[Math.round((st + i - 1) / 2)], w: (i - st) * step }); st = -1; }
    }
    // et, par tranches, le meilleur endroit (même chargé) : garantit qu'une coupe existe toujours à portée
    const bin = Math.max(edge, Math.round((0.22 * vm) / step));
    for (let s0 = edge; s0 < n - edge; s0 += bin) {
      let bi = -1, bc = 1e18;
      for (let i = s0; i < Math.min(n - edge, s0 + bin); i++) {
        const c = cost[i] + Math.abs(i - (s0 + bin / 2)) * 0.02;
        if (c < bc) { bc = c; bi = i; }
      }
      if (bi >= 0) cand.push({ p: at(bi), c: cost[bi], w: 0 });
    }
  } else {
    // aucune information sur l'image : coupes régulières
    for (let p = a + 0.2 * vm; p < b - 0.1 * vm; p += 0.2 * vm) cand.push({ p, c: 0, w: 0 });
  }
  cand.sort((x, y) => x.p - y.p);
  const nodes = [{ p: a, c: 0 }];
  for (const c of cand) { if (c.p - nodes[nodes.length - 1].p > 1.5 && b - c.p > 1.5) nodes.push(c); }
  nodes.push({ p: b, c: 0 });
  const K = nodes.length, best = new Array(K).fill(1e18), prev = new Array(K).fill(-1);
  best[0] = 0;
  for (let j = 1; j < K; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const len = nodes[j].p - nodes[i].p;
      if (len > vm) break;
      if (best[i] >= 1e17) continue;
      const t = best[i] + WIN + IMB * (1 - len / vm) * (1 - len / vm) + nodes[j].c;
      if (t < best[j]) { best[j] = t; prev[j] = i; }
    }
  }
  if (prev[K - 1] < 0) {
    // (ne devrait pas arriver) parts égales
    const nn = Math.ceil((b - a) / vm), st = (b - a) / nn, wins = [];
    for (let i = 0; i < nn; i++) wins.push([a + i * st, a + (i + 1) * st]);
    return { wins, cost: nn * WIN, cuts: [] };
  }
  const path = []; for (let j = K - 1; j >= 0; j = prev[j]) { path.push(j); if (j === 0) break; }
  path.reverse();
  const wins = [], cuts = [];
  for (let k = 1; k < path.length; k++) {
    const s = nodes[path[k - 1]], e = nodes[path[k]];
    wins.push([s.p, e.p]);
    if (k < path.length - 1) cuts.push({ p: e.p, c: e.c });
  }
  // une coupe qui traverse du dessin (pas une gouttière) : léger recouvrement pour ne pas perdre le contexte
  cuts.forEach((c, i) => { if (c.c > 20) { wins[i][1] = Math.min(b, wins[i][1] + ov / 2); wins[i + 1][0] = Math.max(a, wins[i + 1][0] - ov / 2); } });
  return { wins, cost: best[K - 1], cuts };
}

// ------------------------------------------------------------------------------------------------ plan de lecture
// taille de texte (px de l'image) à retenir pour une case : le 30e centile des lignes qu'elle contient, pour que le plus petit
// texte courant reste lisible ; null = pas de texte dans cette case
export function capIn(pg, r) {
  if (!pg || !pg.lines || !pg.lines.length) return null;
  const mx = r.w * 0.015, my = r.h * 0.015;
  // sur une page bien fournie en texte, une ligne dont la taille s'écarte beaucoup de la taille courante est un cri, une note ou une
  // fausse détection : elle ne décide pas de la lisibilité
  const ok = pg.glyphs >= 40 && pg.cap ? (l) => l.h >= pg.cap * 0.55 && l.h <= pg.cap * 1.9 : () => true;
  const pairs = [];
  for (const l of pg.lines) {
    if (!ok(l)) continue;
    const cx = l.x + l.bw / 2, cy = l.y + l.bh / 2;
    if (cx >= r.x - mx && cx <= r.x + r.w + mx && cy >= r.y - my && cy <= r.y + r.h + my) pairs.push([l.h, l.n]);
  }
  const glyphs = pairs.reduce((s, p) => s + p[1], 0);
  return glyphs >= 5 ? wquant(pairs, 0.3) : null;
}

// ------------------------------------------------------------------------------------------------ bulles et cases
const inter = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
// À quelles cases appartient chaque bulle ? Une bulle à cheval est rendue entière dans chacune des cases qu'elle touche vraiment ;
// une bulle ou une légende hors de toute case va à la case la plus proche. Aucun texte ne reste orphelin.
function assign(cores, pg) {
  const own = cores.map(() => []);
  for (const b of pg.bubbles || []) {
    const A = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0)), T = Math.max(1, (b.t.x1 - b.t.x0) * (b.t.y1 - b.t.y0));
    let best = -1, bs = 0; const sc = cores.map((c, i) => { const s = Math.max(inter(b, c) / A, inter(b.t, c) / T); if (s > bs + 0.02) { bs = s; best = i; } return s; });
    if (best >= 0) { cores.forEach((c, i) => { if (i === best || (sc[i] > 0.12 && inter(b.t, c) / T > 0.04)) own[i].push(b); }); continue; }
    let bd = 1e9;
    cores.forEach((c, i) => { const d = Math.hypot(Math.max(c.x0 - b.x1, b.x0 - c.x1, 0), Math.max(c.y0 - b.y1, b.y0 - c.y1, 0)); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) own[best].push(b);
  }
  return own;
}

// rects : cases dans l'ordre de lecture ; pg : analyse de la page ; W,H : place disponible ; T : taille de texte visée (px CSS), 0 = case entière.
// Chaque étape : x,y,w,h = ce qui doit tenir à l'écran (case + bulles qui débordent) ; core / poly = la case ; holes = bulles à laisser visibles.
export function planViews(rects, pg, W, H, T, rtl, zoomMax = ZOOM_MAX, tol = 0.9, only = -1) {
  const pad = Math.min(W, H) * 0.02, AW = W - 2 * pad, AH = H - 2 * pad;
  const steps = [], W0 = pg ? pg.W0 : 1e9, H0 = pg ? pg.H0 : 1e9;
  const cores = rects.map((r) => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }));
  const own = pg ? assign(cores, pg) : cores.map(() => []);
  const union = (c, bs) => { const u = { ...c }; for (const b of bs) { u.x0 = Math.min(u.x0, b.x0); u.y0 = Math.min(u.y0, b.y0); u.x1 = Math.max(u.x1, b.x1); u.y1 = Math.max(u.y1, b.y1); } return { x: Math.max(0, u.x0), y: Math.max(0, u.y0), w: Math.min(W0, u.x1) - Math.max(0, u.x0), h: Math.min(H0, u.y1) - Math.max(0, u.y0) }; };
  rects.forEach((r0, root) => {
    if (only >= 0 && root !== only) return;
    const core = cores[root], bs = own[root], r = union(core, bs), R = { x: r0.x, y: r0.y, w: r0.w, h: r0.h };
    const base = { R, root, core, poly: r0.poly || null, asc: pg ? pg.sc : 1 };
    const single = () => steps.push({ ...r, ...base, holes: bs, part: 0, parts: 1 });
    if (!T || !pg) return single();
    let cap = capIn(pg, r);
    if (cap === null && pg.fb && pg.glyphs < 12) cap = pg.fb;           // aucun texte mesuré sur la page : repli (voir le lecteur)
    if (!cap) return single();
    const need = Math.min(3, T / cap), fit = Math.min(AW / r.w, AH / r.h, zoomMax);
    if (fit >= need * tol) return single();
    let s = need * 0.9, res = null;
    for (let k = 0; k < 5; k++) {
      res = splitCase(pg, r, AW, AH, s, rtl);
      if (res.length <= (tol < 0.8 ? 3 : 6) || (tol >= 0.8 && s * 0.82 * cap < 7.4 && res.length <= 16)) break;
      s *= 0.82;                                                         // jamais des dizaines de parties : on accepte un texte un peu plus petit
    }
    if (res.length < 2) return single();
    // chaque bulle est entière dans la partie qui contient son milieu
    const mine = res.map(() => []);
    for (const b of bs) {
      const cx = (b.t.x0 + b.t.x1) / 2, cy = (b.t.y0 + b.t.y1) / 2;
      let j = res.findIndex((o) => cx >= o.x && cx <= o.x + o.w && cy >= o.y && cy <= o.y + o.h);
      if (j < 0) { let bd = 1e9; res.forEach((o, i) => { const d = Math.hypot(Math.max(o.x - cx, cx - o.x - o.w, 0), Math.max(o.y - cy, cy - o.y - o.h, 0)); if (d < bd) { bd = d; j = i; } }); }
      mine[j].push(b);
    }
    res.forEach((o, i) => {
      const u = union({ x0: o.x, y0: o.y, x1: o.x + o.w, y1: o.y + o.h }, mine[i]);
      steps.push({ ...u, ...base, win: { x0: o.x, y0: o.y, x1: o.x + o.w, y1: o.y + o.h }, holes: mine[i], part: i, parts: res.length });
    });
  });
  return steps;
}

// Lecture équilibrée : des morceaux de page aussi grands que possible, toujours faits de cases ENTIÈRES (une rangée, une demi-page, la page),
// tant que le texte reste confortable (minT, px d'écran). Une case trop petite pour ça est montrée seule ; aucune coupe dans un dessin.
export function planZones(rects, pg, W, H, minT, T, rtl, zoomMax, tol, tablet) {
  const n = rects.length, W0 = pg.W0, H0 = pg.H0, pad = Math.min(W, H) * 0.024, AW = W - pad, AH = H - pad;
  const cap = (pg.glyphs >= 12 && pg.cap) || pg.fb || 0, whole = { x: 0, y: 0, w: W0, h: H0 };
  if (n < 2) { if (tablet || !cap || cap * Math.min(AW / W0, AH / H0) >= minT) return [{ ...whole, clear: 1, root: 0, part: 0, parts: 1, R: whole, n: 1 }]; return planViews(rects.length ? rects : [whole], pg, W, H, T, rtl, zoomMax, tol).map((q) => ({ ...q, clear: 1 })); }
  const B = rects.map((r) => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h, poly: r.poly || null })), bs = pg.bubbles || [];
  const box = (i, j) => { const u = { x0: 1e9, y0: 1e9, x1: 0, y1: 0 }; for (let k = i; k <= j; k++) { u.x0 = Math.min(u.x0, B[k].x0); u.y0 = Math.min(u.y0, B[k].y0); u.x1 = Math.max(u.x1, B[k].x1); u.y1 = Math.max(u.y1, B[k].y1); } return u; };
  const own = (u) => bs.filter((b) => { const cx = (b.t.x0 + b.t.x1) / 2, cy = (b.t.y0 + b.t.y1) / 2; return cx > u.x0 && cx < u.x1 && cy > u.y0 && cy < u.y1; });
  const zone = (i, j) => {
    const u = box(i, j);
    for (let k = 0; k < n; k++) if ((k < i || k > j) && inter(u, B[k]) > 0.12 * (B[k].x1 - B[k].x0) * (B[k].y1 - B[k].y0)) return null;     // empiète sur une autre case
    const hs = own(u); for (const b of hs) { u.x0 = Math.min(u.x0, b.x0); u.y0 = Math.min(u.y0, b.y0); u.x1 = Math.max(u.x1, b.x1); u.y1 = Math.max(u.y1, b.y1); }
    const x = Math.max(0, u.x0), y = Math.max(0, u.y0), z = { x, y, w: Math.min(W0, u.x1) - x, h: Math.min(H0, u.y1) - y }; return { z, hs, s: Math.min(AW / z.w, AH / z.h, zoomMax) };
  };
  const best = new Array(n + 1).fill(null); best[0] = { c: 0 };
  for (let j = 1; j <= n; j++) for (let i = j - 1; i >= 0; i--) {
    if (!best[i]) continue; const q = zone(i, j - 1); if (!q && i !== j - 1) continue;
    const ok = !cap || (q && q.s * cap >= minT); if (!ok && i !== j - 1) continue;
    // équilibre : une étape de plus ne vaut le coup que si elle rapproche nettement le texte de la taille voulue
    const px = q ? q.s * (cap || W0 * 0.0075) : 0, small = q ? Math.max(0, (T || 9) / px - 1) * (j - i) * 1.1 : 0;
    const c = best[i].c + 1 + (q ? Math.min(2.5, small) : 0.3) + (q ? 0.02 * (T || 9) / px : 0); if (!best[j] || c < best[j].c) best[j] = { c, i, q };
  }
  const cut = []; for (let j = n; j > 0; j = best[j].i) cut.unshift([best[j].i, j - 1, best[j].q]);
  const out = [];
  for (const [i, j, q] of cut) {
    if (i === j) { for (const v of planViews(rects, pg, W, H, T, rtl, zoomMax, tol, i)) out.push({ ...v, n: 1 }); continue; }
    out.push({ ...q.z, lit: B.slice(i, j + 1), holes: q.hs, asc: pg.sc, clear: i === 0 && j === n - 1 ? 1 : 0, root: i, last: j, n: j - i + 1, R: rects[i], part: 0, parts: 1 });
  }
  return out;
}

function splitCase(pg, r, AW, AH, s, rtl) {
  const vW = AW / s, vH = AH / s, x1 = r.x + r.w, y1 = r.y + r.h;
  const rowsFirst = () => {
    const rows = slice1D(pg, "y", r.y, y1, r.x, x1, vH);
    let cost = rows.cost; const out = [];
    for (const [ya, yb] of rows.wins) {
      const cols = slice1D(pg, "x", r.x, x1, ya, yb, vW);
      cost += cols.cost;
      const ws = rtl ? cols.wins.slice().reverse() : cols.wins;
      for (const [xa, xb] of ws) out.push({ x: xa, y: ya, w: xb - xa, h: yb - ya });
    }
    return { out, cost };
  };
  const colsFirst = () => {
    const cols = slice1D(pg, "x", r.x, x1, r.y, y1, vW);
    let cost = cols.cost; const out = [];
    const ws = rtl ? cols.wins.slice().reverse() : cols.wins;
    for (const [xa, xb] of ws) {
      const rows = slice1D(pg, "y", r.y, y1, xa, xb, vH);
      cost += rows.cost;
      for (const [ya, yb] of rows.wins) out.push({ x: xa, y: ya, w: xb - xa, h: yb - ya });
    }
    return { out, cost };
  };
  const A = rowsFirst();
  if (r.w <= vW * 1.001 || r.h <= vH * 1.001) return A.out;     // un seul axe déborde : les deux stratégies sont identiques
  const B = colsFirst();
  return B.cost < A.cost ? B.out : A.out;
}

// profil d'encre du bord des fenêtres (utilisé par les tests)
export const _internals = { components, linesOf, slice1D, wquant };
