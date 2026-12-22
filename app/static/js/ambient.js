// Lumière d'ambiance tirée de la couverture : une teinte dominante et sa voisine, jamais deux couleurs qui se salissent
const memo = new Map();
const near = (a, b) => ((b - a + 540) % 360) - 180;
function read(im) {
  const c = document.createElement("canvas"); c.width = 28; c.height = 42; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0, 28, 42);
  const d = g.getImageData(0, 0, 28, 42).data, bin = Array.from({ length: 24 }, () => [0, 0, 0]);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), k = mx - mn, l = (mx + mn) / 2; if (k < 0.09 || l < 0.07) continue;
    const h = ((mx === r ? (gg - b) / k + 6 : mx === gg ? (b - r) / k + 2 : (r - gg) / k + 4) * 60) % 360, s = k / (1 - Math.abs(2 * l - 1) + 1e-6), q = bin[Math.floor(h / 15)], w = k * k; q[0] += w; q[1] += w * h; q[2] += w * Math.min(1, s);
  }
  const L = bin.filter((q) => q[0]).sort((a, b) => b[0] - a[0]); if (!L.length || L[0][0] < 1.2) return null;     // couverture en noir et blanc
  const h = L[0][1] / L[0][0], s = Math.min(66, 26 + (L[0][2] / L[0][0]) * 46), o = L.slice(1).find((q) => q[0] > L[0][0] * 0.16), h2 = h + (o ? Math.max(-46, Math.min(46, near(h, o[1] / o[0]))) : 24);
  return [`hsl(${h} ${s}% 33%)`, `hsl(${h2} ${s * 0.9}% 21%)`, `hsl(${h} ${s * 0.7}% 11%)`];
}
export function ambient(el, src) {
  if (!el || !src) return;
  const set = (c) => { el.classList.add("amb"); if (c) ["--a1", "--a2", "--a3"].forEach((k, i) => el.style.setProperty(k, c[i])); };
  if (memo.has(src)) return set(memo.get(src));
  const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => { try { const c = read(im); memo.set(src, c); set(c); } catch (e) {} }; im.src = src;   // image d'un autre site : on garde le fond flouté
}
