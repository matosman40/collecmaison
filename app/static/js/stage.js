// Scène de la lecture vignette par vignette : la page, le voile qui l'entoure, et la case éclairée avec sa vraie forme
// (cases en biais, bulles qui débordent). Zoom et déplacement libres à la souris ou au doigt.
import { bubbleCanvas } from "./bubbles.js";

const ease = (t) => 1 - Math.pow(1 - t, 3.2);
const mix = (a, b, t) => a + (b - a) * t;

export function createStage({ img, cv, insets, dim, cap, onView }) {
  let V = { s: 1, x: 0, y: 0 }, cur = null, prev = null, raf = 0, free = false, veil = 0;
  const g = cv.getContext("2d"), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const size = () => { const d = Math.min(2, devicePixelRatio || 1), w = innerWidth, h = innerHeight; if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); cv.style.width = `${w}px`; cv.style.height = `${h}px`; } g.setTransform(d, 0, 0, d, 0, 0); };
  const room = () => { const i = insets(); return { x: i.l, y: i.t, w: Math.max(60, innerWidth - i.l - i.r), h: Math.max(60, innerHeight - i.t - i.b) }; };
  function fit(r) {
    const a = room(), pad = Math.min(a.w, a.h) * 0.02, s = Math.min((a.w - 2 * pad) / r.w, (a.h - 2 * pad) / r.h, r.core ? cap() : 9);
    return { s, x: a.x + a.w / 2 - (r.x + r.w / 2) * s, y: a.y + a.h / 2 - (r.y + r.h / 2) * s };
  }
  // découpe la case (et ses bulles) dans le voile
  function hole(p, alpha) {
    if (!p || !p.core || alpha <= 0) return;
    const X = (x) => V.x + x * V.s, Y = (y) => V.y + y * V.s, c = p.core;
    g.globalAlpha = alpha; g.globalCompositeOperation = "destination-out"; g.fillStyle = g.strokeStyle = "#000";
    g.save();
    if (p.win) { g.beginPath(); g.rect(X(p.win.x0), Y(p.win.y0), (p.win.x1 - p.win.x0) * V.s, (p.win.y1 - p.win.y0) * V.s); g.clip(); }
    g.beginPath();
    if (p.poly) { p.poly.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)))); g.closePath(); g.lineWidth = 4; g.lineJoin = "round"; g.stroke(); }
    else g.roundRect(X(c.x0) - 2, Y(c.y0) - 2, (c.x1 - c.x0) * V.s + 4, (c.y1 - c.y0) * V.s + 4, 5);
    g.fill(); g.restore();
    for (const b of p.holes || []) {
      const m = bubbleCanvas(b);
      if (m) { g.imageSmoothingEnabled = true; g.drawImage(m, X(b.mask.X0 / p.asc), Y(b.mask.Y0 / p.asc), (m.width / p.asc) * V.s, (m.height / p.asc) * V.s); }
      else { g.beginPath(); g.roundRect(X(b.x0), Y(b.y0), (b.x1 - b.x0) * V.s, (b.y1 - b.y0) * V.s, 8); g.fill(); }
    }
  }
  function paint(t) {
    img.style.transform = `translate3d(${V.x}px, ${V.y}px, 0) scale(${V.s})`;
    size(); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.clearRect(0, 0, innerWidth, innerHeight);
    if (veil <= 0.004) return;
    g.fillStyle = `rgba(6,9,8,${veil})`; g.fillRect(0, 0, innerWidth, innerHeight);
    if (t < 1) hole(prev, 1 - t); hole(cur, t);
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
  }
  const target = () => (cur && cur.core ? dim() : 0);
  function go(to, veilTo, ms) {
    cancelAnimationFrame(raf);
    const a = { ...V }, v0 = veil, t0 = performance.now();
    if (!ms || calm) { V = to; veil = veilTo; paint(1); return; }
    // zoom interpolé en échelle logarithmique autour du centre de l'écran : le mouvement reste régulier
    const cx = innerWidth / 2, cy = innerHeight / 2, ax = (cx - a.x) / a.s, ay = (cy - a.y) / a.s, bx = (cx - to.x) / to.s, by = (cy - to.y) / to.s;
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms), e = ease(t), s = Math.exp(mix(Math.log(a.s), Math.log(to.s), e));
      V = t < 1 ? { s, x: cx - mix(ax, bx, e) * s, y: cy - mix(ay, by, e) * s } : to; veil = mix(v0, veilTo, e); paint(e);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  const lit = (r, v) => ({ x: v.x + r.x * v.s, y: v.y + r.y * v.s, w: r.w * v.s, h: r.h * v.s });
  return {
    get free() { return free; }, get view() { return V; }, get step() { return cur; }, fit, room,
    show(p, animate = true) {
      prev = cur; cur = p; free = false; const to = fit(p); go(to, target(), animate ? 460 : 0); onView && onView(p, lit(p, to), animate);
    },
    // zoom autour d'un point de l'écran
    zoom(k, px, py, ms = 0) {
      const lo = fit({ x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight }).s * 0.9, s = Math.max(lo, Math.min(8, V.s * k)), q = s / V.s;
      free = true; go({ s, x: px - (px - V.x) * q, y: py - (py - V.y) * q }, target() * 0.55, ms);
    },
    pan(dx, dy) { free = true; go({ s: V.s, x: V.x + dx, y: V.y + dy }, target() * 0.55, 0); },
    center(px, py) { free = true; go({ s: V.s, x: innerWidth / 2 - px * V.s, y: innerHeight / 2 - py * V.s }, target() * 0.55, 0); },
    reset(ms = 320) { if (!cur) return; free = false; const to = fit(cur); go(to, target(), ms); onView && onView(cur, lit(cur, to), true); },
    // coup d'œil à la page entière, sans voile
    peek(on) { go(on ? fit({ x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight }) : fit(cur), on ? 0 : target(), 260); },
    refresh() { veil = free ? target() * 0.55 : target(); paint(1); },
    stop() { cancelAnimationFrame(raf); },
  };
}
