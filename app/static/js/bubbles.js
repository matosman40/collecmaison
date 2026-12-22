// Forme exacte des bulles : à partir de chaque bloc de texte mesuré, on remplit le fond clair (ou foncé) qui l'entoure jusqu'au contour.
// Sert à trois choses : ne pas confondre le blanc d'une bulle avec une gouttière, ne jamais couper une bulle, et laisser une bulle
// qui dépasse de sa case entièrement visible.
export function findBubbles(pg, gray) {
  const { w, h, sc, W0, H0 } = pg, map = new Int16Array(w * h), out = [];
  const blocks = [...pg.blocks].sort((a, b) => b.n - a.n);
  for (const k of blocks) {
    const c = Math.max(4, k.c * sc);
    const tx0 = Math.max(0, Math.floor(k.rx0 * sc)), ty0 = Math.max(0, Math.floor(k.ry0 * sc)), tx1 = Math.min(w, Math.ceil(k.rx1 * sc)), ty1 = Math.min(h, Math.ceil(k.ry1 * sc));
    const tw = tx1 - tx0, th = ty1 - ty0; if (tw < 2 || th < 2) continue;
    // ce bloc est déjà dans une bulle trouvée (deux paragraphes)
    const mid = map[((ty0 + ty1) >> 1) * w + ((tx0 + tx1) >> 1)];
    if (mid) { const b = out[mid - 1]; b.txt.push(k); grow(b, k); k.b = b; continue; }
    const gx = Math.round(tw * 0.75 + 5 * c), gy = Math.round(th * 0.75 + 5 * c);
    const X0 = Math.max(0, tx0 - gx), Y0 = Math.max(0, ty0 - gy), X1 = Math.min(w, tx1 + gx), Y1 = Math.min(h, ty1 + gy), bw = X1 - X0, bh = Y1 - Y0;
    // teinte du fond : la plus fréquente autour des lettres
    const hist = new Uint32Array(256);
    for (let y = Math.max(0, ty0 - 2); y < Math.min(h, ty1 + 2); y++) for (let x = Math.max(0, tx0 - 2); x < Math.min(w, tx1 + 2); x++) hist[gray[y * w + x]]++;
    let bg = 0, bn = 0; for (let v = 0; v < 256; v++) { const s = hist[v] + (hist[v - 1] || 0) + (hist[v + 1] || 0) + (hist[v - 2] || 0) + (hist[v + 2] || 0); if (s > bn) { bn = s; bg = v; } }
    const tol = 30, pass = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) { const o = (y + Y0) * w + X0; for (let x = 0; x < bw; x++) pass[y * bw + x] = Math.abs(gray[o + x] - bg) <= tol ? 1 : 0; }
    // un contour légèrement interrompu ne doit pas laisser fuir : on ne passe que là où tout le voisinage passe
    const ok = new Uint8Array(bw * bh);
    for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) { const i = y * bw + x; ok[i] = pass[i] && pass[i - 1] && pass[i + 1] && pass[i - bw] && pass[i + bw] ? 1 : 0; }
    for (let x = 0; x < bw; x++) { ok[x] = pass[x]; ok[(bh - 1) * bw + x] = pass[(bh - 1) * bw + x]; } for (let y = 0; y < bh; y++) { ok[y * bw] = pass[y * bw]; ok[y * bw + bw - 1] = pass[y * bw + bw - 1]; }
    const f = new Uint8Array(bw * bh), st = [];
    for (let y = ty0 - Y0; y < ty1 - Y0; y++) for (let x = tx0 - X0; x < tx1 - X0; x++) { const i = y * bw + x; if (ok[i] && !f[i]) { f[i] = 1; st.push(i); } }
    let leak = 0, n = st.length;
    while (st.length) {
      const i = st.pop(), x = i % bw, y = (i / bw) | 0;
      // sortir par le bord de la page est permis (bulle coupée par le bord), sortir du cadre de recherche veut dire « fond ouvert »
      if ((x === 0 && X0 > 0) || (x === bw - 1 && X1 < w) || (y === 0 && Y0 > 0) || (y === bh - 1 && Y1 < h)) { leak = 1; break; }
      if (x > 0 && ok[i - 1] && !f[i - 1]) { f[i - 1] = 1; st.push(i - 1); n++; } if (x < bw - 1 && ok[i + 1] && !f[i + 1]) { f[i + 1] = 1; st.push(i + 1); n++; }
      if (y > 0 && ok[i - bw] && !f[i - bw]) { f[i - bw] = 1; st.push(i - bw); n++; } if (y < bh - 1 && ok[i + bw] && !f[i + bw]) { f[i + bw] = 1; st.push(i + bw); n++; }
    }
    const id = out.length + 1, pad = 0.7 * c;
    let b;
    if (leak || n < tw * th * 0.25) {
      // texte posé à même le dessin, ou bulle sans contour : un rectangle confortable autour du texte
      b = { x0: Math.max(0, k.rx0 - pad / sc), y0: Math.max(0, k.ry0 - pad / sc), x1: Math.min(W0, k.rx1 + pad / sc), y1: Math.min(H0, k.ry1 + pad / sc), closed: false };
      for (let y = Math.max(0, Math.floor(b.y0 * sc)); y < Math.min(h, b.y1 * sc); y++) for (let x = Math.max(0, Math.floor(b.x0 * sc)); x < Math.min(w, b.x1 * sc); x++) if (!map[y * w + x]) map[y * w + x] = id;
    } else {
      // on bouche les lettres (tout ce que l'extérieur n'atteint pas), puis on déborde sur le contour
      const outS = new Uint8Array(bw * bh), q = [];
      const psh = (i) => { if (!f[i] && !outS[i]) { outS[i] = 1; q.push(i); } };
      for (let x = 0; x < bw; x++) { psh(x); psh((bh - 1) * bw + x); } for (let y = 0; y < bh; y++) { psh(y * bw); psh(y * bw + bw - 1); }
      while (q.length) { const i = q.pop(), x = i % bw; if (x > 0) psh(i - 1); if (x < bw - 1) psh(i + 1); if (i >= bw) psh(i - bw); if (i < bw * (bh - 1)) psh(i + bw); }
      const R = Math.max(2, Math.round(1 + 0.0032 * Math.min(h, 1.45 * w))), m = dil(outS, bw, bh, R);
      let x0 = bw, y0 = bh, x1 = 0, y1 = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (m[y * bw + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (!map[(y + Y0) * w + x + X0]) map[(y + Y0) * w + x + X0] = id; }
      b = { x0: (X0 + x0) / sc, y0: (Y0 + y0) / sc, x1: (X0 + x1 + 1) / sc, y1: (Y0 + y1 + 1) / sc, closed: true };
      b.mask = { m, bw, bh, X0, Y0 };
    }
    b.id = id; b.txt = [k]; b.t = { x0: k.rx0, y0: k.ry0, x1: k.rx1, y1: k.ry1 }; b.c = k.c; k.b = b;
    grow(b, k); out.push(b);
  }
  return { list: out, map };
}
function grow(b, k) {
  const t = b.t; t.x0 = Math.min(t.x0, k.rx0); t.y0 = Math.min(t.y0, k.ry0); t.x1 = Math.max(t.x1, k.rx1); t.y1 = Math.max(t.y1, k.ry1);
  const p = 0.25 * k.c; b.x0 = Math.max(0, Math.min(b.x0, k.rx0 - p)); b.y0 = Math.max(0, Math.min(b.y0, k.ry0 - p)); b.x1 = Math.max(b.x1, k.rx1 + p); b.y1 = Math.max(b.y1, k.ry1 + p);
}
// épaissit de R l'intérieur (= ce qui n'est pas « dehors »)
function dil(outS, w, h, R) {
  const t = new Uint8Array(w * h), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let r = -1e9; for (let x = 0; x < w; x++) { if (!outS[y * w + x]) r = x; if (x - r <= R) t[y * w + x] = 1; } r = 1e9; for (let x = w - 1; x >= 0; x--) { if (!outS[y * w + x]) r = x; if (r - x <= R) t[y * w + x] = 1; } }
  for (let x = 0; x < w; x++) { let r = -1e9; for (let y = 0; y < h; y++) { if (t[y * w + x]) r = y; if (y - r <= R) o[y * w + x] = 1; } r = 1e9; for (let y = h - 1; y >= 0; y--) { if (t[y * w + x]) r = y; if (r - y <= R) o[y * w + x] = 1; } }
  return o;
}
// pixels de la découpe (opaque à l'intérieur, bord adouci) : préparés dans le fil d'analyse, pour ne rien coûter pendant la lecture
export function bubblePixels({ m, bw, bh }) {
  const px = new Uint8ClampedArray(bw * bh * 4);
  for (let y = 0, i = 0; y < bh; y++) for (let x = 0; x < bw; x++, i++) {
    let s = 0, n = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) if (x + u >= 0 && x + u < bw && y + v >= 0 && y + v < bh) { n++; s += m[i + v * bw + u]; }
    px[i * 4 + 3] = (255 * s) / n;
  }
  return px;
}
export function bubbleCanvas(b) {
  if (!b.mask) return null;
  if (b.cv) return b.cv;
  const { bw, bh } = b.mask, cv = document.createElement("canvas"); cv.width = bw; cv.height = bh;
  cv.getContext("2d").putImageData(new ImageData(b.mask.px || bubblePixels(b.mask), bw, bh), 0, 0); b.mask.px = null; b.cv = cv; return cv;
}
