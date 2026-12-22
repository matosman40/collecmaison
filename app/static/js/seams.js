// Découpe d'une page en cases en SUIVANT les gouttières, comme un chemin qui traverse la page.
// Une droite parfaite n'est jamais exigée : la gouttière peut être fine, courbe, en biais, de n'importe quelle couleur de papier,
// et interrompue par une bulle ou un personnage. Ce qui la trahit : une bande étroite, d'épaisseur régulière, ouverte aux deux bouts.
// Sans gouttière (cases collées), le même suivi cherche le trait noir, droit, partagé par deux cases.
// Résultat : des zones dans l'ordre de lecture, avec leur vrai contour. En cas de doute, on ne coupe pas.

const DBG = { on: false, log: [] };
export { DBG as SEAM_DBG };

export function seamPage(px, w, h, rtl, pg) {
  const N = w * h, ref = Math.min(h, 1.45 * w), c = { w, h, ref, pageA: w * ref };
  const G = new Uint8Array(N); for (let i = 0, j = 0; i < N; i++, j += 4) G[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
  c.G = G; c.bub = new Uint8Array(N);
  if (pg) for (let y = 0, i = 0; y < h; y++) { const o = Math.min(pg.h - 1, ((y + 0.5) * pg.h / h) | 0) * pg.w; for (let x = 0; x < w; x++, i++) if (pg.bmap[o + Math.min(pg.w - 1, ((x + 0.5) * pg.w / w) | 0)]) c.bub[i] = 1; }
  c.inks = papers(px, w, h, c).map((k) => ink(c, px, k));
  c.paper = c.inks.find((k) => k.rim > 0.45) || null;
  const root = { x0: 0, y0: 0, x1: w, y1: h, top: new Int16Array(w), bot: new Int16Array(w).fill(h), lef: new Int16Array(h), rig: new Int16Array(h).fill(w) };
  const leaves = [], cuts = [];
  const rec = (R, depth) => {
    R = trim(c, R); if (!R) return;
    const s = depth < 12 ? best(c, R) : null;
    if (!s) { leaves.push(R); return; }
    cuts.push(s); if (!c.ref0 && !s.wide) c.ref0 = { k: s.k, med: s.med };   // la première gouttière sûre donne le modèle de la page
    const [A, B] = split(R, s);
    for (const q of s.horiz || !rtl ? [A, B] : [B, A]) rec(q, depth + 1);
  };
  rec(root, 0);
  return { leaves: leaves.map((R) => ({ x0: R.x0, y0: R.y0, x1: R.x1, y1: R.y1, ...fill(c, R), poly: outline(R) })), cuts, paper: c.paper };
}

// ------------------------------------------------------------------------------------------------ couleurs de gouttière
function papers(px, w, h, c) {
  const R = [], add = (x, y) => { const j = (y * w + x) * 4; R.push([px[j], px[j + 1], px[j + 2]]); };
  const d = Math.max(1, Math.round(w * 0.004));
  for (let x = 0; x < w; x += 4) { add(x, d); add(x, h - 1 - d); } for (let y = 0; y < h; y += 4) { add(d, y); add(w - 1 - d, y); }
  const share = (k, t) => R.filter((r) => Math.abs(r[0] - k[0]) < t && Math.abs(r[1] - k[1]) < t && Math.abs(r[2] - k[2]) < t).length / R.length;
  const med = [0, 1, 2].map((k) => R.map((r) => r[k]).sort((a, b) => a - b)[R.length >> 1]), m = share(med, 24);
  const out = [];
  if (m > 0.45 && Math.min(...med) > 40) out.push({ rgb: med, tol: 42, rim: m });
  if (!out.length || Math.min(...med) < 234) out.push({ rgb: [255, 255, 255], tol: 44, rim: share([255, 255, 255], 30) });
  out.push({ dark: true, tol: 46, rim: share([0, 0, 0], 40) });
  return out;
}
// carte d'une couleur : appartenance, et épaisseur de la bande dans les deux sens
function ink(c, px, k) {
  const { w, h, G, bub } = c, N = w * h, on = new Uint8Array(N);
  if (k.dark) { const lim = k.rim > 0.4 ? 40 : 88; for (let i = 0; i < N; i++) on[i] = G[i] < lim && !bub[i] ? 1 : 0; }
  else for (let i = 0, j = 0; i < N; i++, j += 4) on[i] = !bub[i] && Math.abs(px[j] - k.rgb[0]) < k.tol && Math.abs(px[j + 1] - k.rgb[1]) < k.tol && Math.abs(px[j + 2] - k.rgb[2]) < k.tol ? 1 : 0;
  const V = new Uint8Array(N), H = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w;) { if (!on[o + x]) { x++; continue; } let e = x; while (e < w && on[o + e]) e++; H.fill(Math.min(255, e - x), o + x, o + e); x = e; }
  for (let x = 0; x < w; x++) for (let y = 0; y < h;) { if (!on[y * w + x]) { y++; continue; } let e = y; while (e < h && on[e * w + x]) e++; const v = Math.min(255, e - y); for (let q = y; q < e; q++) V[q * w + x] = v; y = e; }
  return { ...k, on, V, H };
}

// ------------------------------------------------------------------------------------------------ zones
const inside = (R, x, y) => y >= R.top[x] && y < R.bot[x] && x >= R.lef[y] && x < R.rig[y];
function tight(R) {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let y = R.y0; y < R.y1; y++) { let a = Math.max(R.x0, R.lef[y]), b = Math.min(R.x1, R.rig[y]) - 1; while (a <= b && !(y >= R.top[a] && y < R.bot[a])) a++; while (b >= a && !(y >= R.top[b] && y < R.bot[b])) b--; if (a > b) continue; if (a < x0) x0 = a; if (b > x1) x1 = b; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { ...R, x0, y0, x1: x1 + 1, y1: y1 + 1 };
}
function split(R, s) {
  const A = { ...R }, B = { ...R };
  if (s.horiz) { A.bot = R.bot.slice(); B.top = R.top.slice(); for (let i = 0; i < s.path.length; i++) { const x = s.a0 + i; A.bot[x] = Math.min(A.bot[x], s.path[i]); B.top[x] = Math.max(B.top[x], s.path[i]); } }
  else { A.rig = R.rig.slice(); B.lef = R.lef.slice(); for (let i = 0; i < s.path.length; i++) { const y = s.a0 + i; A.rig[y] = Math.min(A.rig[y], s.path[i]); B.lef[y] = Math.max(B.lef[y], s.path[i]); } }
  return [A, B];
}
// rogne les bords vides. Un personnage ou une bulle qui dépasse du cadre ne garde pas toute la marge avec lui :
// une bande presque vide, suivie d'un vrai bord de case, est rognée aussi.
function trim(c, R) {
  R = tight(R); if (!R) return null;
  for (let turn = 0; turn < 2; turn++) for (const k of c.inks) {
    if (k.dark && k.rim <= 0.4) continue;
    for (const [horiz, dir] of [[1, 1], [1, -1], [0, 1], [0, -1]]) {
      const len = horiz ? R.y1 - R.y0 : R.x1 - R.x0, lim = Math.min(len - 4, Math.round((horiz ? c.ref : c.w) * (k.rim > 0.45 ? 0.6 : 0.1)));
      const empty = (i) => {
        const p = dir > 0 ? (horiz ? R.y0 : R.x0) + i : (horiz ? R.y1 : R.x1) - 1 - i; let n = 0, q = 0, b = 0;
        if (horiz) for (let x = R.x0; x < R.x1; x++) { if (!inside(R, x, p)) continue; n++; const j = p * c.w + x; if (k.on[j]) q++; else if (c.bub[j]) b++; }
        else for (let y = R.y0; y < R.y1; y++) { if (!inside(R, p, y)) continue; n++; const j = y * c.w + p; if (k.on[j]) q++; else if (c.bub[j]) b++; }
        return n ? [q / n, b / n] : [1, 0];
      };
      let cut = 0;
      for (let i = 0, soft = 0; i < lim; i++) {
        const [q, b] = empty(i), e = q + b;
        if (q > 0.965 || (e > 0.97 && q > 0.3)) { cut = i + 1; continue; }
        // bande presque vide : à rogner si un bord net arrive ensuite
        if (e > 0.72 && q > 0.35) { soft = i + 1; continue; }
        if (soft > cut && q < 0.35 && !(k.dark)) { const [p2] = empty(Math.max(0, i - Math.round(c.ref * 0.008))); if (p2 > 0.5) cut = soft; }
        break;
      }
      if (!cut) continue;
      if (horiz) dir > 0 ? (R.y0 += cut) : (R.y1 -= cut); else dir > 0 ? (R.x0 += cut) : (R.x1 -= cut);
      R = tight(R); if (!R || R.x1 - R.x0 < c.w * 0.02 || R.y1 - R.y0 < c.ref * 0.015) return null;
    }
  }
  return R;
}

// ------------------------------------------------------------------------------------------------ meilleur chemin
function best(c, R) {
  const bw = R.x1 - R.x0, bh = R.y1 - R.y0; let r = null;
  for (const horiz of [true, false]) {
    if ((horiz ? bh / c.ref : bw / c.w) < 0.1) continue;
    for (const k of c.inks) for (const s of paths(c, R, k, horiz)) { judge(c, R, k, s); if (s.score > 0 && (!r || s.score > r.score)) r = s; }
  }
  return r;
}
// programmation dynamique : chemins les moins chers d'un bord à l'autre de la zone
function paths(c, R, k, horiz) {
  const { w, bub } = c, a0 = horiz ? R.x0 : R.y0, a1 = horiz ? R.x1 : R.y1, b0 = horiz ? R.y0 : R.x0, b1 = horiz ? R.y1 : R.x1;
  const unit = horiz ? c.ref : w, m = Math.max(3, Math.round(unit * 0.035)), lo = b0 + m, hi = b1 - m, L = hi - lo, n = a1 - a0; if (L < 4 || n < 12) return [];
  const thin = Math.max(4, unit * (k.dark && k.rim <= 0.4 ? 0.009 : 0.034)), T = horiz ? k.V : k.H, on = k.on, line = k.dark && k.rim <= 0.4;
  const DR = line ? 1.3 : 0.16;                                   // prix d'un pas de côté
  let cur = new Float32Array(L), nxt = new Float32Array(L); const back = new Int8Array(L * n);
  for (let i = 0; i < n; i++) {
    const a = a0 + i, bk = i * L;
    for (let j = 0; j < L; j++) {
      const b = lo + j, x = horiz ? a : b, y = horiz ? b : a; let v;
      if (!inside(R, x, y)) v = 0.02;
      else { const p = y * w + x; v = on[p] ? (T[p] <= thin ? 0 : line ? 0.9 : 0.22) : bub[p] ? 0.34 : 1; }
      if (i === 0) { nxt[j] = v; continue; }
      let q = cur[j], d = 0; if (j > 0 && cur[j - 1] + DR < q) { q = cur[j - 1] + DR; d = -1; } if (j < L - 1 && cur[j + 1] + DR < q) { q = cur[j + 1] + DR; d = 1; }
      nxt[j] = q + v; back[bk + j] = d;
    }
    const t = cur; cur = nxt; nxt = t;
  }
  // plusieurs arrivées : le chemin le moins cher n'est pas toujours une gouttière (ciel blanc, aplat noir)
  const out = [], gap = Math.max(5, unit * 0.03), id = [...cur.keys()].sort((p, q) => cur[p] - cur[q]);
  const ends = [];
  for (const j of id) { if (cur[j] > n * 0.5 || ends.length >= 9) break; if (ends.some((e) => Math.abs(e - j) < gap)) continue; ends.push(j); }
  for (const e of ends) { const path = new Int16Array(n); let j = e; for (let i = n - 1; i >= 0; i--) { path[i] = lo + j; if (i) j += back[i * L + j]; } out.push({ horiz, a0, path, cost: cur[e] / n }); }
  // et les droites franches : utiles quand la moitié de la gouttière est cachée sous des bulles
  const sc = new Float32Array(L);
  for (let j = 0; j < L; j++) { const b = lo + j; let t = 0, m2 = 0; for (let i = 0; i < n; i++) { const a = a0 + i, x = horiz ? a : b, y = horiz ? b : a; if (!inside(R, x, y)) continue; m2++; const p = y * w + x; if (on[p] && T[p] <= thin) t++; else if (bub[p]) t += 0.55; } sc[j] = m2 ? t / m2 : 0; }
  const top = [...sc.keys()].filter((j) => sc[j] > 0.45 && sc[j] >= (sc[j - 1] || 0) && sc[j] >= (sc[j + 1] || 0)).sort((p, q) => sc[q] - sc[p]), got = [];
  for (const j of top) { if (got.length >= 6) break; if (got.some((e) => Math.abs(e - j) < 3)) continue; got.push(j); out.push({ horiz, a0, path: new Int16Array(n).fill(lo + j), cost: 1 - sc[j] }); }
  return out;
}
// ce chemin est-il une vraie gouttière ?
function judge(c, R, k, s) {
  const { w, h, bub, G } = c, { horiz, a0, path } = s, n = path.length, unit = horiz ? c.ref : w, T = horiz ? k.V : k.H, line = k.dark && k.rim <= 0.4, black = k.dark && !line;
  s.score = -1; s.k = k; const runs = []; let len = 0, on = 0, neu = 0, i0 = -1, i1 = -1;
  const at = (i, d = 0) => { const a = a0 + i, b = path[i] + d; return horiz ? [a, b] : [b, a]; };
  for (let i = 0; i < n; i++) { const [x, y] = at(i); if (!inside(R, x, y)) continue; if (i0 < 0) i0 = i; i1 = i; len++; const p = y * w + x; if (k.on[p]) { on++; runs.push(T[p]); } else if (bub[p]) neu++; }
  if (len < unit * 0.06 || !runs.length) return;
  const straight = path[i0] === path[i1] && path[(i0 + i1) >> 1] === path[i0]; const srt = runs.slice().sort((a, b) => a - b), med = srt[srt.length >> 1], cov = on / Math.max(1, len - Math.min(neu, len * 0.5)), raw = on / len, free = on / Math.max(1, len - Math.min(neu, len * 0.72));
  const reg = runs.filter((r) => r >= med * 0.55 - 1 && r <= med * 1.7 + 1).length / len, wide = med > unit * 0.034;
  // bouts : la gouttière débouche-t-elle hors de la zone ? (un ciel blanc est fermé par le cadre de sa case)
  const E = Math.max(4, Math.round(Math.min(w, h) * 0.012)); const open = [i0, i1].map((e, q) => { let ok = 0, bb = 0; for (let u = 0; u < E; u++) { const i = q ? e - u : e + u; if (i < 0 || i >= n) continue; const [x, y] = at(i); if (x < 0 || y < 0 || x >= w || y >= h) continue; const p = y * w + x; if (k.on[p]) ok++; else if (bub[p]) bb++; } return ok >= E * 0.75 ? 1 : ok + bb >= E * 0.75 ? 0.6 : 0; });
  const ends = open[0] + open[1];
  // de part et d'autre : du dessin, pas la même couleur
  const F = Math.max(3, Math.round(unit * 0.006)); let fa = 0, fb = 0, nf = 0;
  for (let i = i0; i <= i1; i += 2) { const [x, y] = at(i), p = y * w + x; if (!inside(R, x, y) || !k.on[p]) continue; nf++; const side = (d) => { let q = 0; for (; q < Math.round(unit * 0.05); q++) { const [X, Y] = at(i, d * q); if (X < 0 || Y < 0 || X >= w || Y >= h) return 1; if (!k.on[Y * w + X]) break; }
    if (!line) for (let u = 0; u < 3; u++) { const [X, Y] = at(i, d * (q + u)); if (X >= 0 && Y >= 0 && X < w && Y < h && G[Y * w + X] < 130 && !black) return 1; }   // le trait du cadre suffit, même si la case est claire
    const [X, Y] = at(i, d * (q + F)); if (X < 0 || Y < 0 || X >= w || Y >= h) return 1; return k.on[Y * w + X] ? 0 : 1; }; fa += side(-1); fb += side(1); }
  fa /= nf || 1; fb /= nf || 1; const flank = Math.min(fa, fb);
  // droiture (écart à la droite qui joint les deux bouts)
  let dev = 0; const p0 = path[i0], p1 = path[i1]; for (let i = i0; i <= i1; i++) dev = Math.max(dev, Math.abs(path[i] - (p0 + ((p1 - p0) * (i - i0)) / Math.max(1, i1 - i0))));
  dev /= unit; s.med = med; s.wide = wide;
  // régularité : une gouttière est droite, en biais ou doucement courbe ; un chemin qui se faufile dans un dessin zigzague
  const res = wobble(i0, i1, (i) => { const [x, y] = at(i); return inside(R, x, y) && k.on[y * w + x] ? path[i] : null; }) / unit;
  const slope = Math.abs(p1 - p0) / Math.max(1, i1 - i0);
  const why = (t) => { if (DBG.on) DBG.log.push({ t, horiz, k: k.dark ? "noir" : k.rgb.join(), a: [R.x0, R.y0, R.x1, R.y1], mid: path[n >> 1], cov: +cov.toFixed(2), raw: +raw.toFixed(2), reg: +reg.toFixed(2), med, ends, flank: +flank.toFixed(2), dev: +dev.toFixed(3), res: +res.toFixed(4), slope: +slope.toFixed(2) }); };
  // toutes les gouttières d'une page se ressemblent : même couleur, même épaisseur
  const g0 = c.ref0; if (g0 && !(wide && !k.dark) && (g0.k !== k || med > g0.med * 1.9 + 1.5 || med < g0.med * 0.45 - 1)) return why("modele");
  if (res > (wide ? 0.03 : line ? 0.0022 : 0.0045)) return why("zigzag");
  // une droite nette, ouverte aux deux bouts, dont tout ce qui est visible hors des bulles est de la bonne couleur
  const thr = runs.filter((r) => r <= unit * 0.02 + 2).length / runs.length;
  if (straight && !wide && dev === 0 && raw >= 0.2 && ends >= (line ? 1.2 : 1.6) && thr > 0.7 && free > (k.dark ? 0.86 : 0.74) && flank > (line ? 0.6 : 0.5) && med >= 1) { s.score = free + raw * 0.3 + ends * 0.12 + flank * 0.25 + (horiz ? 0.12 : 0) - (k.dark ? 0.25 : 0); if (line) s.score *= 0.45;   // un trait ne compte que s'il n'y a pas de vraie gouttière
    return why("OUI"); }
  if (line) {
    if (med < 2 || cov < 0.86 || raw < 0.32 || reg < raw * 0.6 || flank < 0.62 || dev > 0.006 || slope > 0.03) return why("trait");
    s.score = 0.55 + cov * 0.3 + reg * 0.1 + (horiz ? 0.03 : 0); return why("OUI");
  }
  if (black) {
    if (cov < 0.72 || raw < 0.32 || reg < raw * 0.7 || wide || ends < 1 || flank < 0.5 || (dev > 0.03 && slope < 0.05)) return why("noir");
  } else if (wide) {
    if (cov < 0.95 || ends < 1.6 || raw < 0.6) return why("large");
  } else if (cov < 0.62 || raw < 0.32 || reg < raw * 0.6 || ends < 1 || flank < 0.42 || (ends < 1.6 && cov < 0.78)) return why("fine");
  s.score = cov + (reg / raw) * 0.35 + raw * 0.1 + ends * 0.12 + flank * 0.25 + (horiz ? 0.12 : 0) - dev * 2 - slope * 0.15 - (wide ? 0.12 : 0); why("OUI");
}

// écart moyen à une courbe douce (parabole ajustée en deux passes, la seconde sans les points aberrants)
function wobble(i0, i1, f) {
  let P = []; for (let i = i0; i <= i1; i++) { const v = f(i); if (v !== null) P.push([(2 * (i - i0)) / Math.max(1, i1 - i0) - 1, v]); }
  if (P.length < 8) return 1e9; let q = null, err = 0; const all = P;
  for (let t = 0; t < 2; t++) {
    const S = [0, 0, 0, 0, 0], B = [0, 0, 0]; for (const [x, y] of P) { let z = 1; for (let k = 0; k < 5; k++) { S[k] += z; if (k < 3) B[k] += z * y; z *= x; } }
    const M = [[S[0], S[1], S[2], B[0]], [S[1], S[2], S[3], B[1]], [S[2], S[3], S[4], B[2]]];
    for (let a = 0; a < 3; a++) { let m = a; for (let b = a + 1; b < 3; b++) if (Math.abs(M[b][a]) > Math.abs(M[m][a])) m = b; [M[a], M[m]] = [M[m], M[a]]; if (Math.abs(M[a][a]) < 1e-6) return 1e9; for (let b = 0; b < 3; b++) if (b !== a) { const z = M[b][a] / M[a][a]; for (let k = a; k < 4; k++) M[b][k] -= z * M[a][k]; } }
    q = [0, 1, 2].map((a) => M[a][3] / M[a][a]); const e = ([x, y]) => Math.abs(y - q[0] - q[1] * x - q[2] * x * x);
    err = all.reduce((u, p) => u + Math.min(e(p), 40), 0) / all.length; const lim = Math.max(3, err * 2.5); P = all.filter((p) => e(p) < lim); if (P.length < all.length * 0.6) break;
  }
  return err;
}

// ------------------------------------------------------------------------------------------------ contenu et contour
function fill(c, R) {
  let n = 0, ik = 0, bu = 0; const k = c.paper, H = new Uint32Array(16);
  for (let y = R.y0; y < R.y1; y += 2) for (let x = R.x0; x < R.x1; x += 2) { if (!inside(R, x, y)) continue; n++; const p = y * c.w + x; if (c.bub[p]) bu++; else if (!(k ? k.on[p] : c.G[p] > 238)) ik++; H[c.G[p] >> 4]++; }
  // part de la teinte la plus répandue : une zone presque unie n'est pas une case
  let top = 0; for (let i = 0; i < 16; i++) top = Math.max(top, H[i] + (H[i + 1] || 0)); return { ink: n ? ik / n : 0, bub: n ? bu / n : 0, flat: n ? top / n : 1, area: n * 4 };
}
function outline(R) {
  const L = [], Q = [], st = 2;
  for (let y = R.y0; ; y += st) {
    const yy = Math.min(y, R.y1 - 1); let a = Math.max(R.x0, R.lef[yy]), b = Math.min(R.x1, R.rig[yy]) - 1; while (a <= b && !(yy >= R.top[a] && yy < R.bot[a])) a++; while (b >= a && !(yy >= R.top[b] && yy < R.bot[b])) b--;
    if (a <= b) { const e = yy === R.y1 - 1 ? R.y1 : yy; L.push([a, e]); Q.push([b + 1, e]); } if (yy === R.y1 - 1) break;
  }
  return simplify(L.concat(Q.reverse()), 1.6);
}
function simplify(P, eps) {
  const f = (a, b) => { let m = 0, k = -1; const [x0, y0] = P[a], [x1, y1] = P[b], l = Math.hypot(x1 - x0, y1 - y0) || 1; for (let i = a + 1; i < b; i++) { const d = Math.abs((P[i][0] - x0) * (y1 - y0) - (P[i][1] - y0) * (x1 - x0)) / l; if (d > m) { m = d; k = i; } } return m > eps ? [...f(a, k), ...f(k, b).slice(1)] : [P[a], P[b]]; };
  return P.length < 3 ? P : f(0, P.length - 1);
}
