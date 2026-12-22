// Analyse des pages hors du fil d'affichage : la lecture reste fluide pendant qu'on cherche les cases et le texte.
import { analysePage } from "./textfit.js";
import { detectPanels } from "./panels.js";
import { bubblePixels } from "./bubbles.js";

self.onmessage = async ({ data: { id, url, rtl } }) => {
  try {
    if (typeof OffscreenCanvas === "undefined" || !new OffscreenCanvas(2, 2).getContext("2d")) throw new Error("canvas");
    const r = await fetch(url); if (!r.ok) throw new Error(`page ${r.status}`);
    const im = await createImageBitmap(await r.blob());
    const pg = analysePage(im, null), rects = detectPanels(im, rtl, null, pg); im.close();
    const { profile, ...flat } = pg;
    for (const b of pg.bubbles || []) if (b.mask) b.mask.px = bubblePixels(b.mask);
    self.postMessage({ id, pg: flat, rects });
  } catch (e) { self.postMessage({ id, err: String(e.message || e) }); }
};
