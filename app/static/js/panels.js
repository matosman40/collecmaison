// Détection des cases (vignettes) d'une page de manga / BD, sans serveur ni IA :
// découpe récursive le long des gouttières blanches ou noires (méthode « XY-cut »),
// puis ordre de lecture : de haut en bas, et de droite à gauche pour un manga.

const cache = new Map();

export function detectPanels(img, rtl, key) {
  const ck = `${key}|${rtl ? 1 : 0}`;
  if (key && cache.has(ck)) return cache.get(ck);
  const W0 = img.naturalWidth, H0 = img.naturalHeight;
  if (!W0 || !H0) return [];
  const sc = Math.min(1, 520 / W0);
  const w = Math.max(1, Math.round(W0 * sc)), h = Math.max(1, Math.round(H0 * sc));
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  let px;
  try { px = g.getImageData(0, 0, w, h).data; } catch (e) { return []; }
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
  // couleur de fond = médiane du pourtour de la page
  const border = [];
  for (let x = 0; x < w; x += 2) { border.push(gray[x], gray[(h - 1) * w + x]); }
  for (let y = 0; y < h; y += 2) { border.push(gray[y * w], gray[y * w + w - 1]); }
  border.sort((a, b) => a - b);
  const bg = border[border.length >> 1];
  const thr = 60;
  // image intégrale de l'« encre » (pixels qui s'éloignent du fond)
  const ii = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += Math.abs(gray[y * w + x] - bg) > thr ? 1 : 0;
      ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row;
    }
  }
  const sum = (x0, y0, x1, y1) => ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
  const minGapY = Math.max(3, Math.round(h * 0.008)), minGapX = Math.max(3, Math.round(w * 0.008));

  function trim(r) {
    let { x0, y0, x1, y1 } = r;
    const tolR = (n) => Math.max(1, n * 0.004);
    while (y0 < y1 && sum(x0, y0, x1, y0 + 1) <= tolR(x1 - x0)) y0++;
    while (y1 > y0 && sum(x0, y1 - 1, x1, y1) <= tolR(x1 - x0)) y1--;
    while (x0 < x1 && sum(x0, y0, x0 + 1, y1) <= tolR(y1 - y0)) x0++;
    while (x1 > x0 && sum(x1 - 1, y0, x1, y1) <= tolR(y1 - y0)) x1--;
    return { x0, y0, x1, y1 };
  }
  // cherche les gouttières sur un axe ; renvoie les segments de contenu
  function segments(r, horiz) {
    const len = horiz ? r.y1 - r.y0 : r.x1 - r.x0, span = horiz ? r.x1 - r.x0 : r.y1 - r.y0;
    const tol = Math.max(1, span * 0.012), minGap = horiz ? minGapY : minGapX;
    const segs = []; let start = -1, gap = 0;
    for (let i = 0; i < len; i++) {
      const ink = horiz ? sum(r.x0, r.y0 + i, r.x1, r.y0 + i + 1) : sum(r.x0 + i, r.y0, r.x0 + i + 1, r.y1);
      if (ink > tol) { if (start < 0) start = i; gap = 0; }
      else if (start >= 0) { gap++; if (gap >= minGap) { segs.push([start, i - gap + 1]); start = -1; gap = 0; } }
    }
    if (start >= 0) segs.push([start, len]);
    return segs.filter(([a, b]) => b - a > (horiz ? h : w) * 0.025)
      .map(([a, b]) => (horiz ? { x0: r.x0, x1: r.x1, y0: r.y0 + a, y1: r.y0 + b } : { y0: r.y0, y1: r.y1, x0: r.x0 + a, x1: r.x0 + b }));
  }
  function cut(r, horizFirst, depth) {
    r = trim(r);
    if (r.x1 - r.x0 < w * 0.08 || r.y1 - r.y0 < h * 0.05) return [];
    if (depth > 5) return [r];
    for (const horiz of [horizFirst, !horizFirst]) {
      const segs = segments(r, horiz);
      if (segs.length > 1) {
        const ordered = horiz ? segs : rtl ? segs.reverse() : segs;
        return ordered.flatMap((s) => cut(s, !horiz, depth + 1));
      }
    }
    return [r];
  }
  let rects = cut({ x0: 0, y0: 0, x1: w, y1: h }, true, 0);
  const area = w * h;
  rects = rects.filter((r) => (r.x1 - r.x0) * (r.y1 - r.y0) > area * 0.02);
  // une seule case qui couvre presque toute la page, ou un découpage absurde : on lit la page entière
  if (rects.length < 2 || rects.length > 18) rects = [];
  const pad = 0.012;
  const out = rects.map((r) => ({
    x: Math.max(0, (r.x0 - w * pad) / sc), y: Math.max(0, (r.y0 - h * pad) / sc),
    w: Math.min(W0, (r.x1 - r.x0 + 2 * w * pad) / sc), h: Math.min(H0, (r.y1 - r.y0 + 2 * h * pad) / sc),
  }));
  if (key) cache.set(ck, out);
  return out;
}
