// Tranches de livres dessinées à partir de la couverture (ou vraie photo de la tranche)
import { $, $$, esc, coverSrc } from "./core.js";

const SPINE_H = { livre_enfant: 150, livre_bebe: 82, magazine: 168, livre: 124, manga: 118, bd: 152, cd: 112, vinyle: 172, film: 146, jeu_video: 146, console: 138, jeu_societe: 158, lego: 150, jouet: 140, carte: 92, maison: 120, autre: 130 };
const SPINE_PAGES = { livre: 300, manga: 190, bd: 56, livre_enfant: 28 };
const SPINE_W = { maison: 40, livre_bebe: 34, magazine: 6, cd: 11, vinyle: 7, film: 15, jeu_video: 15, console: 40, jeu_societe: 54, lego: 46, jouet: 40, carte: 6, autre: 30 };
const hue = (t) => { let h = 0; for (const ch of String(t)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
export function spineHTML(it, scale = 1) {
  const x = it.extra || {}, c = it.category;
  const pages = parseInt(x.pages, 10) || SPINE_PAGES[c];
  const wd = Math.round((c === "livre_bebe" ? 34 : c === "magazine" ? Math.max(5, Math.min(16, (pages || 60) / 14)) : pages ? Math.max(c === "livre_enfant" ? 9 : 16, Math.min(64, 9 + pages / 8.5)) : SPINE_W[c] || 28) * scale);
  const fmt = String(x.format || "").toLowerCase();
  const ht = Math.round((SPINE_H[c] || 130) * (/grand|relié|intégrale|coffret|collector/.test(fmt) ? 1.15 : /poche/.test(fmt) ? 0.95 : 1) * scale);
  const cover = coverSrc(it), h0 = hue(it.title);
  const spine = x.spine ? `/media/photos/${encodeURIComponent(x.spine)}` : "";
  const vol = it.volume || (c === "lego" ? it.number : "");
  const pub = (it.publisher || it.subtitle || "").split(/[,(]/)[0].trim();
  return `<div class="spine ${spine ? "photo" : ""} ${["manga", "bd", "magazine", "livre_enfant"].includes(c) ? "top-num" : ""}" data-id="${it.id}" style="width:${wd}px;height:${ht}px;--sp-bg:hsl(${h0} 38% 28%);--sp-fg:#f5eee4">
    <div class="bc">${spine ? `<img src="${esc(spine)}" alt="">` : `
      ${cover ? `<div class="sp-art" style="background-image:url('${esc(cover)}')"></div>` : ""}
      <div class="sp-band"></div>
      ${vol ? `<div class="sp-num">${esc(vol)}</div>` : ""}
      <div class="sp-title" style="font-size:${Math.max(6.5, Math.min(12.5 * scale, ((["manga", "bd", "magazine", "livre_enfant"].includes(c) ? ht * 0.54 - 32 : ht * 0.5) - 4) / (String(it.title).length * 0.6), wd * 0.6)).toFixed(1)}px">${esc(it.title)}</div>
      ${pub && wd >= 30 ? `<div class="sp-pub">${esc(pub.slice(0, 14))}</div>` : ""}`}</div></div>`;
}
// couleur de la tranche prise sur le bord gauche de la couverture (images servies par CollecMaison)
const colorCache = new Map();
export function tintSpines(root) {
  $$(".spine:not(.photo):not(.tinted)", root).forEach((el) => {
    const art = $(".sp-art", el); if (!art) return;
    const m = /url\(['"]?(.*?)['"]?\)/.exec(art.style.backgroundImage); if (!m) return;
    const src = m[1]; if (!src.startsWith("/")) return;
    el.classList.add("tinted");
    const apply = (col) => { if (!col) return; el.style.setProperty("--sp-bg", col.bg); el.style.setProperty("--sp-fg", col.fg); };
    if (colorCache.has(src)) return apply(colorCache.get(src));
    const im = new Image();
    im.onload = () => {
      try {
        const cv = document.createElement("canvas"); cv.width = 8; cv.height = 32;
        const g = cv.getContext("2d", { willReadFrequently: true });
        g.drawImage(im, 0, 0, Math.max(1, im.naturalWidth * 0.12), im.naturalHeight, 0, 0, 8, 32);
        const d = g.getImageData(0, 0, 8, 32).data; let r = 0, gg = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
        r /= n; gg /= n; b /= n;
        const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
        const col = { bg: `rgb(${r | 0},${gg | 0},${b | 0})`, fg: lum > 150 ? "#1b150e" : "#f7f1e7" };
        colorCache.set(src, col); apply(col);
      } catch (e) {}
    };
    im.src = src;
  });
}
