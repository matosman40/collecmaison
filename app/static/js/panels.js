// Détection intelligente des cases (vignettes) d'une page de manga / BD, directement dans le navigateur.
// 1. On repère les gouttières : le fond de la page (blanc ou noir) relié au bord de la page.
// 2. Tout ce qui n'est pas gouttière forme des « îlots » : chaque îlot assez grand est une case
//    (les bulles qui débordent restent rattachées à leur case, les cases à fond perdu aussi).
// 3. Ordre de lecture par découpage récursif des boîtes : de haut en bas, puis de droite à gauche
//    pour un manga (gauche à droite pour une BD) ; une grande case verticale passe avant les petites à côté.
// Si la page ne s'y prête pas (illustration pleine page), on renvoie [] : la page est montrée entière.

const cache = new Map();

export function detectPanels(img, rtl, key) {
  const ck = `${key}|${rtl ? 1 : 0}`;
  if (key && cache.has(ck)) return cache.get(ck);
  const out = run(img, rtl);
  if (key) cache.set(ck, out);
  return out;
}

function run(img, rtl) {
  const W0 = img.naturalWidth || img.width, H0 = img.naturalHeight || img.height;
  if (!W0 || !H0) return [];
  const sc = Math.min(1, 360 / W0);
  const w = Math.max(8, Math.round(W0 * sc)), h = Math.max(8, Math.round(H0 * sc));
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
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
  const bg = dark ? 10 : 245;
  const isBg = dark ? (i) => gray[i] < 48 : (i) => gray[i] > 207;

  // gouttières : remplissage depuis le bord à travers les pixels de fond
  const gut = new Uint8Array(N), stack = [];
  const push = (i) => { if (!gut[i] && isBg(i)) { gut[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0) push(i - 1); if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w); if (i < N - w) push(i + w);
  }
  // les gouttières doivent couvrir une part raisonnable de la page, sinon méthode de secours
  let gutN = 0; for (let i = 0; i < N; i++) gutN += gut[i];
  let boxes = [];
  if (gutN > N * 0.04 && gutN < N * 0.85) boxes = islands(gut, w, h).flatMap((b) => refine(b, gut, w, h, 0));
  if (boxes.length < 2) boxes = xycut(gray, bg, w, h);
  boxes = clean(boxes, w, h);
  if (boxes.length < 2 || boxes.length > 16) return [];
  const ordered = order(boxes, rtl, w, h);
  const pad = 0.01;
  return ordered.map((b) => ({
    x: Math.max(0, (b.x0 - w * pad) / sc), y: Math.max(0, (b.y0 - h * pad) / sc),
    w: Math.min(W0, (b.x1 - b.x0 + 2 * w * pad) / sc), h: Math.min(H0, (b.y1 - b.y0 + 2 * h * pad) / sc),
  }));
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
  if (depth > 3 || bw < w * 0.15 || bh < h * 0.1) return [b];
  for (const horiz of [true, false]) {
    const len = horiz ? bh : bw, span = horiz ? bw : bh;
    const ratio = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let c = 0;
      for (let j = 0; j < span; j++) c += horiz ? gut[(b.y0 + i) * w + b.x0 + j] : gut[(b.y0 + j) * w + b.x0 + i];
      ratio[i] = c / span;
    }
    const cuts = []; let st = -1;
    for (let i = 0; i <= len; i++) {
      const g = i < len && ratio[i] > 0.72;
      if (g && st < 0) st = i;
      if (!g && st >= 0) { if (i - st >= 2 && st > len * 0.08 && i < len * 0.92) cuts.push([st, i]); st = -1; }
    }
    if (cuts.length) {
      const parts = []; let prev = 0;
      for (const [a, c] of cuts) { parts.push([prev, a]); prev = c; }
      parts.push([prev, len]);
      return parts.filter(([a, c]) => c - a > len * 0.06).flatMap(([a, c]) => refine(horiz
        ? { x0: b.x0, x1: b.x1, y0: b.y0 + a, y1: b.y0 + c, n: b.n * (c - a) / len }
        : { y0: b.y0, y1: b.y1, x0: b.x0 + a, x1: b.x0 + c, n: b.n * (c - a) / len }, gut, w, h, depth + 1));
    }
  }
  return [b];
}

// secours : découpe le long des lignes / colonnes vides
function xycut(gray, bg, w, h) {
  const ink = (x, y) => Math.abs(gray[y * w + x] - bg) > 60;
  const res = [];
  const rec = (x0, y0, x1, y1, horiz, depth) => {
    if (x1 - x0 < w * 0.08 || y1 - y0 < h * 0.05) return;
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
  const A = w * h;
  // ni poussières (numéro de page, onomatopée isolée), ni îlot qui couvre toute la page
  let bs = boxes.filter((b) => (b.x1 - b.x0) * (b.y1 - b.y0) > A * 0.012 && b.n > A * 0.004 && (b.x1 - b.x0) > w * 0.06 && (b.y1 - b.y0) > h * 0.04);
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
        bs[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), n: a.n + b.n };
        bs.splice(j, 1); changed = true; break outer;
      }
    }
  }
  // bandeaux trop fins (titre coupé en deux, légende) : rattachés à la boîte voisine au-dessus / en dessous
  changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < bs.length && !changed; i++) {
      const a = bs[i];
      if (a.y1 - a.y0 > h * 0.09) continue;
      for (let j = 0; j < bs.length; j++) {
        if (i === j) continue;
        const b = bs[j];
        const ov = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) / Math.min(a.x1 - a.x0, b.x1 - b.x0);
        const gap = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
        if (ov > 0.6 && gap < h * 0.03) {
          bs[j] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), n: a.n + b.n };
          bs.splice(i, 1); changed = true; break;
        }
      }
    }
  }
  return bs;
}

// ordre de lecture : découpage récursif de l'ensemble des boîtes
function order(boxes, rtl, w, h) {
  const tolY = h * 0.02, tolX = w * 0.02;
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
    return [...bs].sort((a, b) => (Math.abs(a.y0 - b.y0) > h * 0.05 ? a.y0 - b.y0 : rtl ? b.x1 - a.x1 : a.x0 - b.x0));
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
