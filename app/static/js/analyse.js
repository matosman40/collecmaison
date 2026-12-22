// Demande d'analyse d'une page : réponse immédiate si elle est déjà connue, sinon calcul en arrière-plan.
import { analysePage, attachProfile } from "./textfit.js";
import { detectPanels } from "./panels.js";

const memo = new Map(), KEEP = 12; let w = null, dead = false, seq = 0; const wait = new Map();
function worker() {
  if (w || dead) return w;
  try {
    w = new Worker("/static/js/analyse.worker.js", { type: "module" });
    w.onmessage = ({ data }) => { const p = wait.get(data.id); wait.delete(data.id); if (p) data.err ? p.no(new Error(data.err)) : p.ok(data); };
    w.onerror = () => { dead = true; w = null; for (const p of wait.values()) p.no(new Error("fil")); wait.clear(); };
  } catch (e) { dead = true; }
  return w;
}
export const known = (key, rtl) => memo.get(`${key}|${rtl ? 1 : 0}`)?.val || null;
export function analyse(key, url, rtl) {
  const k = `${key}|${rtl ? 1 : 0}`; if (memo.has(k)) return memo.get(k).p;
  const e = { val: null }; memo.set(k, e); if (memo.size > KEEP) memo.delete(memo.keys().next().value);
  e.p = (async () => {
    let r = null;
    if (worker()) try { r = await new Promise((ok, no) => { const id = ++seq; wait.set(id, { ok, no }); w.postMessage({ id, url: new URL(url, location.href).href, rtl }); }); r.pg = attachProfile(r.pg); } catch (x) { if (/canvas|fil/.test(x.message)) dead = true; r = null; }
    // navigateur sans calcul en arrière-plan : on attend un moment de calme
    if (!r) { const im = new Image(); im.src = url; await im.decode(); await new Promise((ok) => (window.requestIdleCallback ? requestIdleCallback(ok, { timeout: 900 }) : setTimeout(ok, 60))); const pg = analysePage(im, null); r = { pg, rects: detectPanels(im, rtl, null, pg) }; }
    return (e.val = { pg: r.pg, rects: r.rects });
  })();
  e.p.catch(() => memo.delete(k));
  return e.p;
}
