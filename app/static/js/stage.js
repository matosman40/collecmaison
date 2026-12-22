// Scène de lecture : une feuille (la page et son voile) que la carte graphique déplace d'un bloc.
// Rien n'est redessiné pendant un mouvement : le voile est peint une seule fois par étape, dans le repère de la page.
import { bubbleCanvas } from "./bubbles.js";

const EASE = "cubic-bezier(.3,.7,.2,1)";
export function createStage({ img, sheet, veils, insets, dim, cap, onView }) {
  let V = { s: 1, x: 0, y: 0 }, cur = null, free = false, nw = 1, nh = 1, f = 1, front = 0, anim = null, base = null, raf = 0;
  const calm = () => document.documentElement.dataset.motion === "off";
  const css = (v) => `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.s / f})`;
  const put = (v) => { V = v; sheet.style.transform = css(v); };
  // position réelle, même au milieu d'un mouvement
  const live = () => { if (!anim) return V; const m = new DOMMatrixReadOnly(getComputedStyle(sheet).transform); return { s: m.a * f, x: m.e, y: m.f }; };
  const halt = () => { cancelAnimationFrame(raf); if (anim) { const v = live(); anim.cancel(); anim = null; put(v); } };
  const room = () => { const i = insets(); return { x: i.l, y: i.t, w: Math.max(60, innerWidth - i.l - i.r), h: Math.max(60, innerHeight - i.t - i.b) }; };
  const all = () => ({ x: 0, y: 0, w: nw, h: nh });
  function fit(r) {
    if (base && r.w === nw && r.h === nh) return base;
    const a = room(), pad = Math.min(a.w, a.h) * 0.012, s = Math.min((a.w - 2 * pad) / r.w, (a.h - 2 * pad) / r.h, r.w === nw ? 9 : cap());
    return { s, x: a.x + a.w / 2 - (r.x + r.w / 2) * s, y: a.y + a.h / 2 - (r.y + r.h / 2) * s };
  }
  function go(to, ms) {
    const a = live(); if (anim) { anim.cancel(); anim = null; } cancelAnimationFrame(raf); put(to);
    if (!ms || calm()) return;
    const m = sheet.animate([{ transform: css(a) }, { transform: css(to) }], { duration: ms, easing: EASE }); anim = m; m.onfinish = m.oncancel = () => { if (anim === m) anim = null; };
  }
  // voile : la page assombrie, sauf ce qu'on lit (cases avec leur vraie forme, bulles entières)
  function paint(cv, p) {
    const q = Math.min(1, 1100 / nw), w = Math.max(1, Math.round(nw * q)), h = Math.max(1, Math.round(nh * q)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const g = cv.getContext("2d"); g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, w, h);
    g.fillStyle = "#060908"; g.fillRect(0, 0, w, h); g.globalCompositeOperation = "destination-out"; g.fillStyle = g.strokeStyle = "#000"; g.lineJoin = "round"; g.lineWidth = 5 * q * Math.max(1, nw / 1200);
    for (const c of p.lit || [{ ...p.core, poly: p.poly }]) { g.beginPath(); if (c.poly) { c.poly.forEach(([x, y], i) => (i ? g.lineTo(x * q, y * q) : g.moveTo(x * q, y * q))); g.closePath(); } else g.rect(c.x0 * q, c.y0 * q, (c.x1 - c.x0) * q, (c.y1 - c.y0) * q); g.fill(); g.stroke(); }
    for (const b of p.holes || []) { const m = bubbleCanvas(b); if (m) g.drawImage(m, (b.mask.X0 / p.asc) * q, (b.mask.Y0 / p.asc) * q, (m.width / p.asc) * q, (m.height / p.asc) * q); else g.fillRect(b.x0 * q, b.y0 * q, (b.x1 - b.x0) * q, (b.y1 - b.y0) * q); }
  }
  const level = () => (cur && (cur.core || cur.lit) && !cur.clear ? dim(cur) * (free ? 0.4 : 1) : 0);
  function fade(ms) { veils.forEach((c, i) => { c.style.transition = ms && !calm() ? `opacity ${ms}ms linear` : "none"; c.style.opacity = i === front ? level() : 0; }); }
  const inside = (v) => { const a = { w: innerWidth, h: innerHeight }, W = nw * v.s, H = nh * v.s, m = 40; return { s: v.s, x: W <= a.w ? (a.w - W) / 2 : Math.max(a.w - W - m, Math.min(m, v.x)), y: H <= a.h ? (a.h - H) / 2 : Math.max(a.h - H - m, Math.min(m, v.y)) }; };
  return {
    get free() { return free; }, get view() { return V; }, get step() { return cur; }, fit, room, halt,
    // nouvelle page : la feuille prend la taille de l'image, un point d'image par point d'écran
    page() { halt(); nw = img.naturalWidth || 1; nh = img.naturalHeight || 1; f = 1 / Math.min(3, Math.max(1, devicePixelRatio || 1)); Object.assign(sheet.style, { width: `${nw * f}px`, height: `${nh * f}px` }); cur = null; free = false; base = null; fade(0); },
    from(v) { base = v; put(v); },
    show(p, animate = true, ms = 340) {
      const same = cur === p; cur = p; free = false;
      if (!same && (p.core || p.lit) && !p.clear) { front = 1 - front; paint(veils[front], p); }
      const to = fit(p); go(to, animate ? ms : 0); fade(animate ? 220 : 0); onView && onView(p, { x: to.x + p.x * to.s, y: to.y + p.y * to.s, w: p.w * to.s, h: p.h * to.s });
    },
    zoom(k, px, py, ms = 0) { const v = live(); if (!ms) halt(); const lo = fit(all()).s * 0.8, s = Math.max(lo, Math.min(8, v.s * k)), q = s / v.s, to = { s, x: px - (px - v.x) * q, y: py - (py - v.y) * q }; const was = free; free = true; ms ? go(inside(to), ms) : put(to); if (!was) fade(160); },
    pan(dx, dy) { halt(); const was = free; free = true; const n = inside({ s: V.s, x: V.x + dx, y: V.y + dy }); put(n); if (!was) fade(160); },
    // le doigt quitte l'écran : la page continue sur sa lancée
    glide(vx, vy) {
      let t0 = performance.now(); const step = (t) => { const d = Math.min(32, t - t0); t0 = t; const k = Math.exp(-d / 260); const n = inside({ s: V.s, x: V.x + vx * d, y: V.y + vy * d }); const stop = Math.abs(n.x - V.x) + Math.abs(n.y - V.y) < 0.15; put(n); vx *= k; vy *= k; if (!stop && Math.hypot(vx, vy) > 0.02) raf = requestAnimationFrame(step); };
      raf = requestAnimationFrame(step);
    },
    settle() { const lo = fit(all()).s; if (V.s <= lo * 1.04) return true; go(inside(V), 200); return false; },
    reset(ms = 280) { if (!cur) return; free = false; go(fit(cur), ms); fade(200); onView && onView(cur, null); },
    peek(on) { go(on ? fit(all()) : fit(cur), 240); veils.forEach((c, i) => { c.style.transition = "opacity 160ms linear"; c.style.opacity = !on && i === front ? level() : 0; }); },
    refresh() { fade(120); },
    stop() { halt(); },
  };
}
