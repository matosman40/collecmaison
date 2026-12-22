// Détection intelligente des cases (vignettes) d'une page de manga / BD, directement dans le navigateur.
// 1. On repère les gouttières : le fond de la page (blanc ou noir) relié au bord de la page.
// 2. Tout ce qui n'est pas gouttière forme des « îlots » : chaque îlot assez grand est une case
//    (les bulles qui débordent restent rattachées à leur case, les cases à fond perdu aussi).
// 3. Ordre de lecture par découpage récursif des boîtes : de haut en bas, puis de droite à gauche
//    pour un manga (gauche à droite pour une BD) ; une grande case verticale passe avant les petites à côté.
// Si la page ne s'y prête pas (illustration pleine page), on renvoie [] : la page est montrée entière.

import { seamPage } from "./seams.js";

const mkCanvas = (w, h) => { if (typeof document === "undefined") return new OffscreenCanvas(w, h); const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
const cache = new Map();
let HR = 0;                                         // hauteur de référence (px d'analyse) : une longue bande se règle sur une page normale

export const hasPanels = (key, rtl) => cache.has(`${key}|${rtl ? 1 : 0}`);

export function detectPanels(img, rtl, key, pg = null) {
  const ck = `${key}|${rtl ? 1 : 0}`;
  if (key && cache.has(ck)) return cache.get(ck);
  const out = run(img, rtl, pg);
  if (key) cache.set(ck, out);
  return out;
}

function run(img, rtl, pg) {
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  if (!W0 || !H0) return [];
  // résolution suffisante pour garder les traits fins des bordures de cases
  const sc = Math.min(1, 720 / W0);
  const w = Math.max(8, Math.round(W0 * sc)), h = Math.max(8, Math.round(H0 * sc));
  HR = Math.min(h, 1.45 * w);
  const cv = mkCanvas(w, h);
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  let px;
  try { px = g.getImageData(0, 0, w, h).data; } catch (e) { return []; }
  const N = w * h, gray = new Uint8Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) gray[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;

  // fond de page : blanc (cas courant) ou noir, d'après le pourtour
  let white = 0, black = 0, tot = 0;
  const cnt = (v) => { tot++; if (v > 200) white++; else if (v < 55) black++; };
  for (let x = 0; x < w; x++) { cnt(gray[x]); cnt(gray[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { cnt(gray[y * w]); cnt(gray[y * w + w - 1]); }
  const dark = black > white && black > tot * 0.3;
  // « encre » = tout ce qui n'est pas le fond ; on l'épaissit pour boucher les petits trous des bordures,
  // sinon le fond blanc « coule » à l'intérieur des cases claires (ciel, fond blanc)
  const ink0 = new Uint8Array(N);
  for (let i = 0; i < N; i++) ink0[i] = dark ? (gray[i] > 60 ? 1 : 0) : (gray[i] < 215 ? 1 : 0);
  const r = Math.max(1, Math.round(w / 480));
  const ink = dilate(ink0, w, h, r);

  // gouttières : remplissage depuis le bord à travers ce qui n'est pas de l'encre
  const gut = new Uint8Array(N), stack = [];
  const push = (i) => { if (!gut[i] && !ink[i]) { gut[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0) push(i - 1); if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w); if (i < N - w) push(i + w);
  }
  let gutN = 0; for (let i = 0; i < N; i++) gutN += gut[i];
  // 1re méthode : traits de coupe (gouttières de toute couleur, droites ou en biais, cases collées) ; elle donne aussi l'ordre de lecture
  const cut = byCuts(img, W0, H0, rtl, pg);
  if (cut) return cut;
  // sinon : îlots séparés par le fond de page
  let boxes = framedCut(ink0, w, h, gut).map((b) => ({ ...b, x0: b.x0 - r, y0: b.y0 - r, x1: b.x1 + r, y1: b.y1 + r }));
  if (boxes.length < 2 && gutN > N * 0.03 && gutN < N * 0.85) boxes = islands(gut, w, h).flatMap((b) => refine(b, gut, w, h, 0));
  if (boxes.length < 2) boxes = xycut(gray, dark ? 10 : 245, w, h);
  boxes = clean(boxes, w, h);
  boxes = clean(boxes.flatMap((b) => splitBig(b, ink0, w, h, 0)), w, h);
  if (boxes.length >= 2) boxes = clean(clean(cover(boxes, ink0, w, h), w, h), w, h);
  const maxBoxes = Math.max(14, Math.round(14 * (H0 / (W0 * 1.5))));   // une longue bande contient plusieurs pages
  if (boxes.length < 2 || boxes.length > maxBoxes) return [];
  const ordered = order(boxes, rtl, w, h);
  const pad = 0.006;
  return ordered.map((b) => ({
    x: Math.max(0, (b.x0 + r - w * pad) / sc), y: Math.max(0, (b.y0 + r - HR * pad) / sc),
    w: Math.min(W0, (b.x1 - b.x0 - 2 * r + 2 * w * pad) / sc), h: Math.min(H0, (b.y1 - b.y0 - 2 * r + 2 * HR * pad) / sc),
  }));
}

function byCuts(img, W0, H0, rtl, pg) {
  const sc = Math.min(1, (W0 > H0 * 1.1 ? 1500 : 900) / W0, Math.sqrt(2.4e6 / (W0 * H0))), w = Math.max(8, Math.round(W0 * sc)), h = Math.max(8, Math.round(H0 * sc));
  const cv = mkCanvas(w, h);
  const g = cv.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0, w, h);
  let L;
  try { L = seamPage(g.getImageData(0, 0, w, h).data, w, h, rtl, pg && pg.bmap ? pg : null).leaves; } catch (e) { return null; }
  const ref = Math.min(h, 1.45 * w), P = [];
  const W = (b) => b.x1 - b.x0, H = (b) => b.y1 - b.y0;
  for (const b of L) if (b.ink + b.bub > 0.015 && W(b) * H(b) > w * ref * 0.0016) P.push(b);
  // numéro de page, liseré, légende : rattachés à la case voisine s'ils la touchent, sinon ignorés quand ils sont minuscules
  const tiny = (b) => W(b) < w * 0.09 || H(b) < ref * 0.05 || W(b) * H(b) < w * ref * 0.012;
  for (let i = 0; i < P.length; i++) {
    const a = P[i]; if (!tiny(a)) continue;
    let best = -1, bd = ref * 0.03;
    P.forEach((q, j) => { if (j === i) return; const dx = Math.max(q.x0 - a.x1, a.x0 - q.x1, 0), dy = Math.max(q.y0 - a.y1, a.y0 - q.y1, 0); const d = Math.hypot(dx, dy); if (d < bd && !tiny(q)) { bd = d; best = j; } });
    const q = P[best];
    if (q) { q.x0 = Math.min(q.x0, a.x0); q.y0 = Math.min(q.y0, a.y0); q.x1 = Math.max(q.x1, a.x1); q.y1 = Math.max(q.y1, a.y1); q.poly = null; }
    if (q || W(a) * H(a) < w * ref * 0.006) { P.splice(i, 1); i--; }
  }
  // une « case » qui ne contient qu'une bulle est le haut (ou le bas) d'une case voisine sans bord : on la lui rend
  for (let i = 0; i < P.length && P.length > 1; i++) {
    const a = P[i]; if (a.bub < 0.18 || a.ink > 0.1 || a.ink > a.bub * 0.45) continue;
    let best = -1, bd = ref * 0.08;
    P.forEach((q, j) => { if (j === i) return; const ov = Math.min(a.x1, q.x1) - Math.max(a.x0, q.x0); if (ov < 0.5 * Math.min(W(a), W(q))) return; const d = q.y0 >= a.y0 ? Math.max(0, q.y0 - a.y1) : Math.max(0, a.y0 - q.y1) + ref * 0.02; if (d < bd) { bd = d; best = j; } });
    if (best < 0) continue;
    const q = P[best]; q.x0 = Math.min(q.x0, a.x0); q.y0 = Math.min(q.y0, a.y0); q.x1 = Math.max(q.x1, a.x1); q.y1 = Math.max(q.y1, a.y1); q.poly = null; q.bub = 0;
    P.splice(i, 1); i--;
  }
  const max = Math.max(20, Math.round(20 * (H0 / (W0 * 1.5)))) * (W0 > H0 * 1.1 ? 2 : 1);
  if (P.length < 2 || P.length > max) return null;
  const m = 2;   // petite marge : le trait du cadre reste visible
  return P.map((b) => {
    const x = Math.max(0, (b.x0 - m) / sc), y = Math.max(0, (b.y0 - m) / sc);
    const slant = b.poly && b.poly.length >= 3 && polyArea(b.poly) < W(b) * H(b) * 0.955;
    return { x, y, w: Math.min(W0, (b.x1 + m) / sc) - x, h: Math.min(H0, (b.y1 + m) / sc) - y, poly: slant ? b.poly.map((p) => [p[0] / sc, p[1] / sc]) : null };
  });
}
const polyArea = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };

// Filet de sécurité : un contenu notable que les cases trouvées ne recouvrent pas (une rangée de petites cases,
// une légende, un titre) devient une case de plus : rien ne doit jamais être sauté à la lecture.
function cover(boxes, ink, w, h) {
  const m = Math.max(2, Math.round(w * 0.012));
  const cov = new Uint8Array(w * h);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x0 - m)), x1 = Math.min(w, Math.ceil(b.x1 + m));
    for (let y = Math.max(0, Math.floor(b.y0 - m)); y < Math.min(h, Math.ceil(b.y1 + m)); y++) cov.fill(1, y * w + x0, y * w + x1);
  }
  const cell = Math.max(4, Math.round(w / 80)), gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const cnt = new Uint16Array(gw * gh);
  for (let y = 0; y < h; y++) {
    const o = y * w, go = ((y / cell) | 0) * gw;
    for (let x = 0; x < w; x++) if (ink[o + x] && !cov[o + x]) cnt[go + ((x / cell) | 0)]++;
  }
  const lim = cell * cell * 0.05, on = new Uint8Array(gw * gh);
  let any = 0;
  for (let i = 0; i < on.length; i++) if (cnt[i] >= lim) { on[i] = 1; any++; }
  if (!any) return boxes;
  // cellules voisines (à une cellule près) regroupées en morceaux
  const near = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) if (on[gy * gw + gx])
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x = gx + dx, y = gy + dy; if (x >= 0 && y >= 0 && x < gw && y < gh) near[y * gw + x] = 1; }
  const lab = new Int32Array(gw * gh), out = [];
  for (let s0 = 0; s0 < lab.length; s0++) {
    if (!near[s0] || lab[s0]) continue;
    const st = [s0]; lab[s0] = 1;
    let gx0 = gw, gy0 = gh, gx1 = -1, gy1 = -1;
    while (st.length) {
      const i = st.pop(), gx = i % gw, gy = (i / gw) | 0;
      if (on[i]) { if (gx < gx0) gx0 = gx; if (gx > gx1) gx1 = gx; if (gy < gy0) gy0 = gy; if (gy > gy1) gy1 = gy; }
      if (gx > 0 && near[i - 1] && !lab[i - 1]) { lab[i - 1] = 1; st.push(i - 1); }
      if (gx < gw - 1 && near[i + 1] && !lab[i + 1]) { lab[i + 1] = 1; st.push(i + 1); }
      if (gy > 0 && near[i - gw] && !lab[i - gw]) { lab[i - gw] = 1; st.push(i - gw); }
      if (gy < gh - 1 && near[i + gw] && !lab[i + gw]) { lab[i + gw] = 1; st.push(i + gw); }
    }
    if (gx1 < 0) continue;
    // emprise exacte de l'encre non couverte dans ce morceau
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    for (let y = gy0 * cell; y < Math.min(h, (gy1 + 1) * cell); y++) for (let x = gx0 * cell; x < Math.min(w, (gx1 + 1) * cell); x++) {
      if (ink[y * w + x] && !cov[y * w + x]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    // une case étroite (colonne entre deux cases) compte aussi, si elle est bien remplie
    const big = n > w * HR * 0.004 && bw > w * 0.06 && bh > HR * 0.04 && bw * bh > w * HR * 0.012;
    const sliver = bh > HR * 0.1 && bw > w * 0.025 && n > w * HR * 0.003 && n / (bw * bh) > 0.22;
    if (big || sliver) out.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, n, keep: true });
  }
  return out.length ? boxes.concat(out) : boxes;
}

// Découpe récursive le long des vraies gouttières : une bande (presque) vide, qu'une bulle peut traverser en partie,
// et bordée d'au moins un côté par le trait d'un cadre de case (ou assez large pour ne pas être un simple ciel blanc).
function framedCut(ink, w, h, gut) {
  const out = [];
  const lineInk = (r, horiz, i) => {
    let c = 0;
    if (horiz) { const o = (r.y0 + i) * w; for (let x = r.x0; x < r.x1; x++) c += ink[o + x]; }
    else { for (let y = r.y0; y < r.y1; y++) c += ink[y * w + r.x0 + i]; }
    return c;
  };
  const trim = (r) => {
    const t = { ...r };
    const tol = (n) => Math.max(1, n * 0.01);
    while (t.y1 - t.y0 > 4 && lineInk(t, true, 0) <= tol(t.x1 - t.x0)) t.y0++;
    while (t.y1 - t.y0 > 4 && lineInk(t, true, t.y1 - t.y0 - 1) <= tol(t.x1 - t.x0)) t.y1--;
    while (t.x1 - t.x0 > 4 && lineInk(t, false, 0) <= tol(t.y1 - t.y0)) t.x0++;
    while (t.x1 - t.x0 > 4 && lineInk(t, false, t.x1 - t.x0 - 1) <= tol(t.y1 - t.y0)) t.x1--;
    return t;
  };
  const rec = (r0, horizFirst, depth) => {
    const r = trim(r0);
    const rw = r.x1 - r.x0, rh = r.y1 - r.y0;
    if (rw < w * 0.1 || rh < HR * 0.06) return;
    // on cherche les gouttières dans les deux sens et on garde le sens le plus « propre » :
    // une vraie gouttière est longée par les cadres des cases (au-dessus/au-dessous ou à gauche/à droite)
    let pick = null;
    if (depth < 8) for (const horiz of [horizFirst, !horizFirst]) {
      const len = horiz ? rh : rw, span = horiz ? rw : rh;
      const prof = new Float32Array(len);
      for (let i = 0; i < len; i++) prof[i] = lineInk(r, horiz, i) / span;
      const minGap = Math.max(2, Math.round((horiz ? HR : w) * 0.004));
      const wide = (horiz ? HR : w) * 0.016;
      const minPart = (horiz ? HR : w) * 0.07;
      const at = (i2, j) => horiz ? (r.y0 + i2) * w + r.x0 + j : (r.y0 + j) * w + r.x0 + i2;
      const cuts = [];
      for (let i = 0, st = -1; i <= len; i++) {
        const empty = i < len && prof[i] <= 0.2;              // au moins 80 % de blanc : une bulle peut déborder
        if (empty && st < 0) st = i;
        if (!empty && st >= 0) {
          const en = i;
          if (en - st >= minGap && st >= minPart && len - en >= minPart) {
            // la bande communique-t-elle avec le fond de page ? (un blanc dans une case est fermé par son cadre)
            let open = 0, tot = 0;
            for (let i2 = st; i2 < en; i2++) for (let j = 0; j < span; j += 2) { const idx = at(i2, j); if (!ink[idx]) { tot++; open += gut[idx]; } }
            // part de la longueur longée par un cadre juste avant ou juste après la bande
            let bord = 0;
            const k0 = Math.max(4, Math.round((horiz ? HR : w) * 0.008));
            for (let j = 0; j < span; j += 2) {
              let hit = false;
              for (let k = 1; k <= k0 && !hit; k++) { if (st - k >= 0 && ink[at(st - k, j)]) hit = true; if (en - 1 + k < len && ink[at(en - 1 + k, j)]) hit = true; }
              if (hit) bord++;
            }
            bord /= Math.ceil(span / 2);
            if (tot > 0 && open / tot >= 0.35 && (bord >= 0.6 || (en - st >= wide && bord >= 0.25))) cuts.push([st, en, bord]);
          }
          st = -1;
        }
      }
      if (cuts.length) {
        const sc = Math.min(...cuts.map((c) => c[2]));
        if (!pick || sc > pick.sc + 0.05) pick = { horiz, cuts, sc };
      }
    }
    if (pick) {
      const { horiz, cuts } = pick, len = horiz ? rh : rw;
      let prev = 0;
      const parts = [];
      for (const [a, b] of cuts) { parts.push([prev, a]); prev = b; }
      parts.push([prev, len]);
      for (const [a, b] of parts) rec(horiz ? { x0: r.x0, x1: r.x1, y0: r.y0 + a, y1: r.y0 + b } : { y0: r.y0, y1: r.y1, x0: r.x0 + a, x1: r.x0 + b }, !horiz, depth + 1);
      return;
    }
    // cases en biais : pas de bande droite, mais la gouttière oblique communique avec le fond de page
    const sub = slanted(r, gut, w, h);
    if (sub.length >= 2) { out.push(...sub); return; }
    let n = 0; for (let y = r.y0; y < r.y1; y += 2) for (let x = r.x0; x < r.x1; x += 2) n += ink[y * w + x];
    out.push({ ...r, n: n * 4 });
  };
  rec({ x0: 0, y0: 0, x1: w, y1: h }, true, 0);
  return out;
}

// composantes « hors gouttière » d'une zone : sépare les cases aux bords obliques
function slanted(r, gut, w, h) {
  const rw = r.x1 - r.x0, rh = r.y1 - r.y0, A = rw * rh;
  if (rw < w * 0.25 && rh < HR * 0.2) return [];
  let g = 0;
  for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) g += gut[y * w + x];
  if (g < A * 0.01) return [];                    // rien ne pénètre dans la zone : une seule case
  const lab = new Int32Array(A), res = [], st = [];
  let id = 0;
  for (let y0 = 0; y0 < rh; y0++) for (let x0 = 0; x0 < rw; x0++) {
    const i0 = y0 * rw + x0;
    if (lab[i0] || gut[(r.y0 + y0) * w + r.x0 + x0]) continue;
    id++; lab[i0] = id; st.push(i0);
    let n = 0, bx0 = x0, bx1 = x0, by0 = y0, by1 = y0;
    while (st.length) {
      const i = st.pop(), x = i % rw, y = (i / rw) | 0; n++;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
      const nb = [x > 0 ? i - 1 : -1, x < rw - 1 ? i + 1 : -1, y > 0 ? i - rw : -1, y < rh - 1 ? i + rw : -1];
      for (const j of nb) if (j >= 0 && !lab[j] && !gut[(r.y0 + ((j / rw) | 0)) * w + r.x0 + (j % rw)]) { lab[j] = id; st.push(j); }
    }
    if (n > A * 0.08 && bx1 - bx0 > w * 0.08 && by1 - by0 > HR * 0.06)
      res.push({ x0: r.x0 + bx0, y0: r.y0 + by0, x1: r.x0 + bx1 + 1, y1: r.y0 + by1 + 1, n, slant: 1 });
  }
  return res.length >= 2 ? res : [];
}

// Filet de sécurité : une « case » qui en contient en fait plusieurs est recoupée le long d'une bande blanche
// qui la traverse de part en part, sans toucher de cadre aux deux bouts (le blanc d'un ciel, lui, est fermé
// à gauche et à droite par le trait de la case).
function splitBig(b, ink, w, h, depth) {
  const bw = Math.round(b.x1 - b.x0), bh = Math.round(b.y1 - b.y0);
  if (depth > 4 || bw * bh < w * HR * 0.12 || bw < 20 || bh < 20) return [b];
  const x0 = Math.max(0, Math.round(b.x0)), y0 = Math.max(0, Math.round(b.y0));
  const x1 = Math.min(w, Math.round(b.x1)), y1 = Math.min(h, Math.round(b.y1));
  for (const horiz of [true, false]) {
    const len = horiz ? y1 - y0 : x1 - x0, span = horiz ? x1 - x0 : y1 - y0;
    const at = (i, j) => (horiz ? ink[(y0 + i) * w + x0 + j] : ink[(y0 + j) * w + x0 + i]);
    const edge = Math.max(3, Math.round(span * 0.03));
    const empty = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      let c = 0, ends = 0;
      for (let j = 0; j < span; j++) { const v = at(i, j); c += v; if (v && (j < edge || j >= span - edge)) ends++; }
      empty[i] = c / span < 0.025 && ends === 0 ? 1 : 0;
    }
    const minGap = Math.max(2, Math.round((horiz ? HR : w) * 0.004)), minPart = (horiz ? HR : w) * 0.1;
    let best = null;
    for (let i = 0, st = -1; i <= len; i++) {
      if (i < len && empty[i]) { if (st < 0) st = i; continue; }
      if (st >= 0 && i - st >= minGap && st >= minPart && len - i >= minPart) {
        const mid = Math.abs((st + i) / 2 - len / 2);
        if (!best || mid < best[2]) best = [st, i, mid];
      }
      st = -1;
    }
    if (best) {
      const [a, c] = best;
      const A = horiz ? { ...b, y1: y0 + a } : { ...b, x1: x0 + a }, B = horiz ? { ...b, y0: y0 + c } : { ...b, x0: x0 + c };
      A.n = b.n / 2; B.n = b.n / 2;
      return [...splitBig(A, ink, w, h, depth + 1), ...splitBig(B, ink, w, h, depth + 1)];
    }
  }
  return [b];
}

// dilatation carrée rapide (deux passes séparables)
function dilate(src, w, h, r) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let run = -1e9;
    for (let x = 0; x < w; x++) { if (src[y * w + x]) run = x; if (x - run <= r) tmp[y * w + x] = 1; }
    run = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (src[y * w + x]) run = x; if (run - x <= r) tmp[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let run = -1e9;
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) run = y; if (y - run <= r) out[y * w + x] = 1; }
    run = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) run = y; if (run - y <= r) out[y * w + x] = 1; }
  }
  return out;
}

// îlots (composantes connexes) hors gouttières
function islands(gut, w, h) {
  const N = w * h, lab = new Int32Array(N), boxes = [];
  let id = 0;
  const q = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (gut[s] || lab[s]) continue;
    id++;
    let qh = 0, qt = 0; q[qt++] = s; lab[s] = id;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    while (qh < qt) {
      const i = q[qh++], x = i % w, y = (i / w) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const k of nb) if (k >= 0 && !gut[k] && !lab[k]) { lab[k] = id; q[qt++] = k; }
    }
    boxes.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, n });
  }
  return boxes;
}

// une bulle ou un dessin qui chevauche une gouttière soude deux cases : on recoupe l'îlot là où
// une ligne ou une colonne est presque entièrement faite de gouttière
function refine(b, gut, w, h, depth) {
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  if (depth > 3 || bw < w * 0.2 || bh < HR * 0.12) return [b];
  for (const horiz of [true, false]) {
    const len = horiz ? bh : bw, span = horiz ? bw : bh;
    const ratio = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let c = 0;
      for (let j = 0; j < span; j++) c += horiz ? gut[(b.y0 + i) * w + b.x0 + j] : gut[(b.y0 + j) * w + b.x0 + i];
      ratio[i] = c / span;
    }
    // part minimale : 22 % de l'îlot et 12 % de la page dans ce sens
    const minPart = Math.max(len * 0.22, (horiz ? HR : w) * 0.12);
    let best = null;
    for (let i = 0, st = -1; i <= len; i++) {
      const g = i < len && ratio[i] > 0.9;
      if (g && st < 0) st = i;
      if (!g && st >= 0) {
        if (i - st >= 3 && st >= minPart && len - i >= minPart) { const sc = i - st; if (!best || sc > best[2]) best = [st, i, sc]; }
        st = -1;
      }
    }
    if (best) {
      const [a, c] = best;
      const A = horiz ? { ...b, y1: b.y0 + a } : { ...b, x1: b.x0 + a };
      const B = horiz ? { ...b, y0: b.y0 + c } : { ...b, x0: b.x0 + c };
      A.n = b.n / 2; B.n = b.n / 2;
      return [...refine(A, gut, w, h, depth + 1), ...refine(B, gut, w, h, depth + 1)];
    }
  }
  return [b];
}

// secours : découpe le long des lignes / colonnes vides
function xycut(gray, bg, w, h) {
  const ink = (x, y) => Math.abs(gray[y * w + x] - bg) > 60;
  const res = [];
  const rec = (x0, y0, x1, y1, horiz, depth) => {
    if (x1 - x0 < w * 0.08 || y1 - y0 < HR * 0.05) return;
    for (const hz of [horiz, !horiz]) {
      const len = hz ? y1 - y0 : x1 - x0, span = hz ? x1 - x0 : y1 - y0, tol = Math.max(1, span * 0.015);
      const segs = []; let st = -1, gap = 0;
      for (let i = 0; i < len; i++) {
        let c = 0;
        for (let j = 0; j < span; j += 1) c += hz ? ink(x0 + j, y0 + i) : ink(x0 + i, y0 + j);
        if (c > tol) { if (st < 0) st = i; gap = 0; } else if (st >= 0 && ++gap >= 3) { segs.push([st, i - gap + 1]); st = -1; gap = 0; }
      }
      if (st >= 0) segs.push([st, len]);
      if (segs.length > 1 && depth < 5) {
        for (const [a, b] of segs) hz ? rec(x0, y0 + a, x1, y0 + b, false, depth + 1) : rec(x0 + a, y0, x0 + b, y1, true, depth + 1);
        return;
      }
    }
    res.push({ x0, y0, x1, y1, n: (x1 - x0) * (y1 - y0) });
  };
  rec(0, 0, w, h, true, 0);
  return res;
}

function clean(boxes, w, h) {
  const A = w * h, Ar = w * HR;
  // ni poussières (numéro de page, onomatopée isolée), ni îlot qui couvre toute la page
  let bs = boxes.filter((b) => b.keep || ((b.x1 - b.x0) * (b.y1 - b.y0) > Ar * 0.012 && b.n > Ar * 0.004 && (b.x1 - b.x0) > w * 0.06 && (b.y1 - b.y0) > HR * 0.04));
  bs = bs.filter((b) => (b.x1 - b.x0) * (b.y1 - b.y0) < A * 0.92);
  // une boîte presque entièrement contenue dans une autre est fusionnée
  const inter = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const area = (b) => (b.x1 - b.x0) * (b.y1 - b.y0);
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < bs.length; i++) for (let j = 0; j < bs.length; j++) {
      if (i === j) continue;
      const a = bs[i], b = bs[j];
      if (inter(a, b) > 0.6 * Math.min(area(a), area(b))) {
        bs[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), n: a.n + b.n, keep: a.keep && b.keep };
        bs.splice(j, 1); changed = true; break outer;
      }
    }
  }
  // morceaux trop fins (bande d'une case, titre coupé, légende) : rattachés à la case voisine qui les touche
  const thin = (a) => (a.y1 - a.y0) < HR * 0.09 || (a.x1 - a.x0) < w * 0.14 || area(a) < Ar * 0.025;
  changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < bs.length && !changed; i++) {
      const a = bs[i];
      if (!thin(a) || bs.length < 2) continue;
      let bestJ = -1, bestScore = -1;
      const tall = (a.y1 - a.y0) > 1.4 * (a.x1 - a.x0);
      for (let j = 0; j < bs.length; j++) {
        if (i === j) continue;
        const b = bs[j];
        const ovx = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) / Math.min(a.x1 - a.x0, b.x1 - b.x0);
        const ovy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)) / Math.min(a.y1 - a.y0, b.y1 - b.y0);
        const gapY = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1), gapX = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
        // une colonne étroite se rattache à sa voisine de gauche / de droite, une bande basse à celle du dessus / du dessous
        const sv = ovx > 0.5 && gapY < HR * 0.04 ? ovx : -1, sh = ovy > 0.5 && gapX < w * 0.04 ? ovy : -1;
        const score = tall ? (sh > 0 ? 1 + sh : sv) : (sv > 0 ? 1 + sv : sh);
        if (score > bestScore) { bestScore = score; bestJ = j; }
      }
      if (bestJ < 0) { if (area(a) < Ar * 0.025 && !a.keep) { bs.splice(i, 1); changed = true; } continue; }
      const b = bs[bestJ];
      bs[bestJ] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), n: a.n + b.n, keep: a.keep && b.keep };
      bs.splice(i, 1); changed = true;
    }
  }
  return bs;
}

// ordre de lecture : découpage récursif de l'ensemble des boîtes
function order(boxes, rtl, w, h) {
  const tolY = HR * 0.02, tolX = w * 0.02;
  const rec = (bs, horizFirst) => {
    if (bs.length <= 1) return bs;
    for (const hz of [horizFirst, !horizFirst]) {
      const groups = split(bs, hz, hz ? tolY : tolX);
      if (groups.length > 1) {
        if (!hz && rtl) groups.reverse();
        return groups.flatMap((gp) => rec(gp, !hz));
      }
    }
    // chevauchements partout : du haut vers le bas, puis selon le sens de lecture
    return [...bs].sort((a, b) => (Math.abs(a.y0 - b.y0) > HR * 0.05 ? a.y0 - b.y0 : rtl ? b.x1 - a.x1 : a.x0 - b.x0));
  };
  return rec(boxes, true);
}
// regroupe les boîtes en bandes séparées par une ligne qu'aucune boîte ne traverse
function split(bs, horiz, tol) {
  const s = [...bs].sort((a, b) => (horiz ? a.y0 - b.y0 : a.x0 - b.x0));
  const groups = []; let cur = [], end = -Infinity;
  for (const b of s) {
    const a0 = horiz ? b.y0 : b.x0, a1 = horiz ? b.y1 : b.x1;
    if (cur.length && a0 >= end - tol) { groups.push(cur); cur = []; end = -Infinity; }
    cur.push(b); end = Math.max(end, a1);
  }
  if (cur.length) groups.push(cur);
  return groups;
}
