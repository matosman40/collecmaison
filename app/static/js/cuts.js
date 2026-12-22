// Découpe d'une page en cases par « traits de coupe » : une droite (éventuellement en biais) qui suit une gouttière de n'importe
// quelle couleur — blanche, noire, papier jauni — ou, sur les pages sans gouttière, le trait commun à deux cases.
// Une bulle ou un personnage peut traverser la coupe : on demande qu'elle soit propre sur la plus grande partie de sa longueur.
// Résultat : des polygones dans l'ordre de lecture (les cases en biais gardent leur vraie forme).

const COV = 0.66;                       // part de la coupe qui doit être de la couleur de la gouttière

export function cutPage(px, w, h, rtl, pg) {
  const N = w * h, G = new Uint8Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) G[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
  const ref = Math.min(h, 1.45 * w), pageA = w * h;
  // couleurs de gouttière possibles : le pourtour de la page, blanc, noir
  const cols = papers(px, w, h);
  const M = new Uint8Array(N);           // bit k : le point a la couleur k ; bit 6 : trait foncé ; bit 7 : blanc (bulle)
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    let b = 0;
    for (let k = 0; k < cols.length; k++) { const c = cols[k]; if (Math.abs(px[j] - c[0]) < c[3] && Math.abs(px[j + 1] - c[1]) < c[3] && Math.abs(px[j + 2] - c[2]) < c[3]) b |= 1 << k; }
    if (G[i] < 88) b |= 64;
    if (G[i] < 165) b |= 16;
    if (G[i] > 238) b |= 128;
    M[i] = b;
  }
  // l'intérieur d'une bulle ne compte ni comme gouttière ni comme trait
  if (pg) for (let y = 0, i = 0; y < h; y++) { const o = Math.min(pg.h - 1, ((y + 0.5) * pg.h / h) | 0) * pg.w; for (let x = 0; x < w; x++, i++) if (pg.bmap[o + Math.min(pg.w - 1, ((x + 0.5) * pg.w / w) | 0)]) M[i] = 128 | 32; }
  const ctx = { M, G, w, h, ref, cols, pageA };
  const root = [[0, 0], [w, 0], [w, h], [0, h]];
  let leaves = [];
  const rec = (P, depth, lines, out) => {
    P = trim(ctx, P); if (!P) return;
    const c = depth < 9 ? bestCut(ctx, P, lines) : null;
    if (!c) { out.push(P); return; }
    const A = clip(P, c.nx, c.ny, c.o1, -1), B = clip(P, c.nx, c.ny, c.o2, 1);
    const seq = c.horiz || !rtl ? [A, B] : [B, A];
    for (const q of seq) if (q.length >= 3) rec(q, depth + 1, lines, out);
  };
  rec(root, 0, false, leaves);
  // pages sans gouttière : les cases ne sont séparées que par un trait
  if (leaves.length < 3 || leaves.some((P) => area(P) > pageA * 0.45)) {
    const more = [];
    for (const P of leaves) { if (leaves.length >= 3 && area(P) < pageA * 0.3) more.push(P); else rec(P, 1, true, more); }
    if (more.length > leaves.length + 1 || (leaves.length < 2 && more.length >= 2)) leaves = more;
  }
  return leaves.map((P) => { const b = bbox(P); const [ink, bub] = inkOf(ctx, P); return { ...b, poly: P, ink, bub }; });
}

function papers(px, w, h) {
  const R = [], add = (x, y) => { const j = (y * w + x) * 4; R.push([px[j], px[j + 1], px[j + 2]]); };
  for (let x = 0; x < w; x += 3) { add(x, 1); add(x, h - 2); } for (let y = 0; y < h; y += 3) { add(1, y); add(w - 2, y); }
  const med = [0, 1, 2].map((k) => R.map((r) => r[k]).sort((a, b) => a - b)[R.length >> 1]);
  const near = R.filter((r) => Math.abs(r[0] - med[0]) < 26 && Math.abs(r[1] - med[1]) < 26 && Math.abs(r[2] - med[2]) < 26).length / R.length;
  const cols = [[255, 255, 255, 24]];
  // gouttières noires : seulement si le pourtour de la page est noir (sinon c'est l'aplat noir d'une case)
  const blk = R.filter((r) => r[0] < 34 && r[1] < 34 && r[2] < 34).length / R.length;
  cols.push([0, 0, 0, blk > 0.3 ? 34 : -1]);
  if (near > 0.45 && !(med[0] > 238 && med[1] > 238 && med[2] > 238) && !(med[0] < 24 && med[1] < 24 && med[2] < 24)) cols.push([...med, 27]);
  return cols;
}

const bbox = (P) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of P) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; };
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % P.length]; a += x0 * y1 - x1 * y0; } return Math.abs(a) / 2; };
// garde le côté s de la droite nx·x + ny·y = o
function clip(P, nx, ny, o, s) {
  const out = [], d = ([x, y]) => s * (nx * x + ny * y - o);
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], da = d(a), db = d(b);
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) { const t = da / (da - db); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
  }
  return out;
}
// intersection de la droite (n, o) avec le polygone convexe : [t0, t1] le long de la direction (-ny, nx)
function span(P, nx, ny, o) {
  let t0 = 1e9, t1 = -1e9;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], da = nx * a[0] + ny * a[1] - o, db = nx * b[0] + ny * b[1] - o;
    if ((da <= 0 && db >= 0) || (da >= 0 && db <= 0)) {
      const u = da === db ? 0 : da / (da - db), x = a[0] + u * (b[0] - a[0]), y = a[1] + u * (b[1] - a[1]), t = -ny * x + nx * y;
      if (t < t0) t0 = t; if (t > t1) t1 = t;
    }
  }
  return t1 > t0 ? [t0, t1] : null;
}
// décompte le long d'une droite : [n, couleur0, couleur1, couleur2, foncé, blanc, bout0Foncé, bout1Foncé, bulle]
const S = new Float64Array(9);
function scan(c, P, nx, ny, o, st) {
  S.fill(0);
  const r = span(P, nx, ny, o); if (!r) return false;
  const { M, w, h } = c, dx = -ny, dy = nx, len = r[1] - r[0], e = Math.max(3, len * 0.025);
  // bouts de la droite : un trait de cadre (ou une bulle posée dessus) y ferme la bande
  for (let q = 0; q < 2; q++) for (let u = 0.5; u < e; u++) {
    const t = q ? r[1] - u : r[0] + u, x = (nx * o + dx * t) | 0, y = (ny * o + dy * t) | 0;
    if (x >= 0 && y >= 0 && x < w && y < h && M[y * w + x] & 48) { S[6 + q]++; break; }
  }
  for (let t = r[0] + 0.5; t < r[1]; t += st) {
    const x = (nx * o + dx * t) | 0, y = (ny * o + dy * t) | 0;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const b = M[y * w + x]; S[0]++;
    if (b & 1) S[1]++; if (b & 2) S[2]++; if (b & 4) S[3]++; if (b & 64) S[4]++; if (b & 128) S[5]++; if (b & 32) S[8]++;
  }
  return S[0] >= 6;
}

// rogne les bords vides (marge de la page, reste de gouttière)
function trim(c, P) {
  const { ref } = c;
  for (const [nx, ny] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    let lo = 1e9, hi = -1e9; for (const [x, y] of P) { const d = nx * x + ny * y; if (d < lo) lo = d; if (d > hi) hi = d; }
    let o = lo + 0.5, col = -1;
    for (; o < hi - 3; o++) {
      if (!scan(c, P, nx, ny, o, 1)) continue;
      const q = [S[1], S[2], S[3]].map((v) => (v ? v + S[8] : 0) / S[0]);   // une bulle qui sort de la case n'élargit pas la case
      if (col < 0) col = q[2] > 0.96 ? 2 : q[0] > 0.96 ? 0 : q[1] > 0.96 ? 1 : -1;
      if (col < 0 || q[col] <= 0.965) break;
      // un fond noir de case n'est pas une marge : seulement si la page a des gouttières noires
      if (col === 1 && o - lo > ref * 0.08) { o = lo + 0.5; break; }
    }
    if (o > lo + 1) P = clip(P, nx, ny, o, 1);
    if (P.length < 3 || area(P) < c.pageA * 0.002) return null;
  }
  const b = bbox(P);
  return b.x1 - b.x0 < c.w * 0.025 || b.y1 - b.y0 < ref * 0.025 ? null : P;
}

function bestCut(c, P, lines) {
  const b = bbox(P), bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  let best = null;
  const tryAng = (horiz, list) => {
    if ((horiz ? bh : bw) < (horiz ? c.ref : c.w) * 0.14) return;
    for (const deg of list) { const r = lines ? lineCut(c, P, horiz, deg) : gutterCut(c, P, horiz, deg); if (r && (!best || r.score > best.score)) best = r; }
  };
  tryAng(true, [0, -1, 1]); tryAng(false, [0, -1, 1]);
  if (best && best.score > 1.45) return best;
  // rien de droit : on essaie les coupes en biais, sur les zones assez grandes pour contenir deux cases
  if (area(P) > c.pageA * 0.06) {
    const A = []; for (let d = 2.5; d <= 26; d += 1.5) A.push(d, -d);
    tryAng(false, A); tryAng(true, A.filter((d) => Math.abs(d) <= 18));
  }
  return best;
}

// une gouttière : bande de droites parallèles, presque toutes de la même couleur de fond, longée par des cases
function gutterCut(c, P, horiz, deg) {
  const a = (deg * Math.PI) / 180, nx = horiz ? Math.sin(a) : Math.cos(a), ny = horiz ? Math.cos(a) : Math.sin(a);
  let lo = 1e9, hi = -1e9; for (const [x, y] of P) { const d = nx * x + ny * y; if (d < lo) lo = d; if (d > hi) hi = d; }
  const L = Math.ceil(hi - lo), unit = horiz ? c.ref : c.w, minPart = unit * 0.055, minGap = Math.max(1.5, unit * 0.0035), big = unit * 0.02;
  const K = c.cols.length, cov = [], closed = new Uint8Array(L), neu = new Float32Array(L);
  for (let k = 0; k < K; k++) cov.push(new Float32Array(L));
  const st = 2;
  for (let i = 0; i < L; i++) {
    if (!scan(c, P, nx, ny, lo + i + 0.5, st)) continue;
    const n = S[0];
    for (let k = 0; k < K; k++) {
      // une bulle blanche posée sur une gouttière noire ou teintée ne compte ni pour ni contre (dans une certaine limite)
      const neutral = Math.min(k === 0 ? S[8] : Math.max(S[8], S[5]), n * 0.55);
      cov[k][i] = S[k + 1] / (n - neutral);
    }
    neu[i] = S[8] / n;
    if (S[6] && S[7]) closed[i] = 1;
  }
  let best = null;
  for (let k = 0; k < K; k++) {
    const v = cov[k];
    for (let i = 0, s = -1; i <= L; i++) {
      const on = i < L && v[i] >= COV;
      if (on) { if (s < 0) s = i; continue; }
      if (s < 0) continue;
      const e = i, wd = e - s; const s0 = s; s = -1;
      if (wd < minGap || s0 < minPart || L - e < minPart || wd > unit * 0.16) continue;
      let m = 0, mx = 0, cl = 0; for (let q = s0; q < e; q++) { m += v[q]; if (v[q] > mx) mx = v[q]; cl += closed[q]; } m /= wd;
      if (k !== 1 && cl > wd * 0.6) continue;                         // blanc enfermé dans le cadre d'une case (ciel, fond)
      // de part et d'autre : le bord des cases, donc une chute nette
      const F = Math.max(4, Math.round(unit * 0.012)); let f0 = 1, f1 = 1;
      for (let q = 1; q <= F; q++) { if (s0 - q >= 0) f0 = Math.min(f0, v[s0 - q]); if (e - 1 + q < L) f1 = Math.min(f1, v[e - 1 + q]); }
      let nb = 0; for (let q = s0; q < e; q++) nb += neu[q]; nb /= wd;
      if (nb > 0.56 || nb > 0.18 && (Math.min(f0, f1) > 0.2 || Math.max(f0, f1) > 0.52)) continue;             // passe surtout dans une bulle : il faut de vrais cadres des deux côtés
      const framed = f0 < 0.45 || f1 < 0.45;
      if (!framed && k !== 1 && (wd < unit * 0.03 || s0 < unit * 0.16 || L - e < unit * 0.16)) continue;   // cases sans bord : il faut un vrai blanc entre deux vrais morceaux
      const sharp = Math.min(f0, f1), other = Math.max(f0, f1);
      if (k === 1 ? sharp > 0.42 || other > 0.6 : sharp > 0.45 && !(wd >= big && sharp < 0.8 && mx > 0.985)) continue;
      const score = m + (1 - f0) * 0.4 + (1 - f1) * 0.4 + (horiz ? 0.06 : 0) - Math.abs(deg) * 0.006 + Math.min(0.12, (wd / unit) * 4) - (k === 1 ? 0.12 : 0);
      if (score > 1.18 && (!best || score > best.score)) best = { nx, ny, o1: lo + s0, o2: lo + e, horiz, score };
    }
  }
  return best;
}

// pages sans gouttière : un trait foncé, fin et droit, qui traverse la zone
function lineCut(c, P, horiz, deg) {
  if (Math.abs(deg) > 1.01 && Math.abs(deg) > 22) return null;
  const a = (deg * Math.PI) / 180, nx = horiz ? Math.sin(a) : Math.cos(a), ny = horiz ? Math.cos(a) : Math.sin(a);
  let lo = 1e9, hi = -1e9; for (const [x, y] of P) { const d = nx * x + ny * y; if (d < lo) lo = d; if (d > hi) hi = d; }
  const L = Math.ceil(hi - lo), unit = horiz ? c.ref : c.w, minPart = unit * 0.09;
  const dk = new Float32Array(L), ab = new Float32Array(L);
  for (let i = 0; i < L; i++) { if (!scan(c, P, nx, ny, lo + i + 0.5, 1)) continue; const n = S[0], ne = Math.min(Math.max(S[8], S[5]), n * 0.5); dk[i] = S[4] / (n - ne); ab[i] = S[4] / n; }
  let best = null;
  const T = Math.max(3, Math.round(unit * 0.012));
  for (let i = Math.ceil(minPart); i < L - minPart; i++) {
    if (dk[i] < 0.8 || ab[i] < 0.4 || dk[i] < dk[i - 1] || dk[i] < dk[i + 1]) continue;
    const s0 = dk[Math.max(0, i - T)], s1 = dk[Math.min(L - 1, i + T)];
    if (Math.max(s0, s1) > dk[i] - 0.35) continue;                    // aplat noir, pas un trait
    const score = 0.6 + dk[i] - 0.3 * (s0 + s1) + (horiz ? 0.08 : 0) - Math.abs(deg) * 0.008;
    if (!best || score > best.score) best = { nx, ny, o1: lo + i + 0.5, o2: lo + i + 0.5, horiz, score };
  }
  return best;
}

// part de dessin (hors bulles) et part de bulles dans la zone
function inkOf(c, P) {
  const b = bbox(P); let n = 0, t = 0, q = 0;
  for (let y = b.y0 + 1; y < b.y1; y += 2) for (let x = b.x0 + 1; x < b.x1; x += 2) { t++; const m = c.M[(y | 0) * c.w + (x | 0)]; if (m & 32) q++; else if (!(m & 5)) n++; }
  return t ? [n / t, q / t] : [0, 0];
}
