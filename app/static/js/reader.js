// Liseuse Komga : manga (droite → gauche), classique / BD (gauche → droite), webtoon (défilement continu),
// vertical page par page, double page, et lecture guidée vignette par vignette.
import { $, $$, api, esc, toast, sheet, closeSheet, ic, view } from "./core.js";
import { detectPanels, hasPanels } from "./panels.js";
import { analysePage, hasPage, planViews, TEXT_PRIOR } from "./textfit.js";

const MODES = [
  { id: "rtl", label: "Manga", desc: "Page par page, de droite à gauche" },
  { id: "ltr", label: "Classique / BD", desc: "Page par page, de gauche à droite" },
  { id: "vertical", label: "Vertical", desc: "Page par page, en glissant vers le haut" },
  { id: "webtoon", label: "Webtoon", desc: "Défilement continu, sans marge entre les pages" },
];
// taille visée à l'écran (pixels CSS) pour les majuscules du texte, MESURÉE sur chaque page : une case dont le texte serait plus petit
// est parcourue en plusieurs parties
const TSIZES = [{ id: 0, label: "Case entière", px: 0, short: "▣" }, { id: 1, label: "Petit", px: 8, short: "S" }, { id: 2, label: "Moyen", px: 10, short: "M" }, { id: 3, label: "Grand", px: 12.5, short: "L" }, { id: 4, label: "Très grand", px: 15.5, short: "XL" }];
const FITS = [{ id: "screen", label: "Page entière" }, { id: "width", label: "Largeur" }, { id: "height", label: "Hauteur" }];

const load = () => { try { return JSON.parse(localStorage.getItem("cm.reader2") || "{}"); } catch (e) { return {}; } };
const saveAll = (o) => { try { localStorage.setItem("cm.reader2", JSON.stringify(o)); } catch (e) {} };

let cleanup = null;
export function leaveReader() { if (cleanup) { cleanup(); cleanup = null; } }

export async function viewReader(bookId) {
  leaveReader();
  document.body.classList.add("reading");
  const v = view();
  v.innerHTML = `<div class="reader"><div class="spinner" style="margin-top:40vh"></div></div>`;
  let b;
  try { b = await api(`/api/komga/books/${bookId}`); }
  catch (e) { v.innerHTML = `<div class="reader"><div class="endcard"><div><h2>Impossible d'ouvrir ce tome</h2><p>${esc(e.message)}</p><button class="btn" onclick="history.back()">Retour</button></div></div></div>`; return; }

  const total = b.pages || b.pages_info.length || 1;
  const info = (n) => b.pages_info.find((p) => p.n === n) || {};
  const tall = b.pages_info.slice(1, 8).filter((p) => p.w && p.h && p.h / p.w > 2.2).length >= 4;
  const auto = /RIGHT_TO_LEFT/.test(b.reading_direction || "") ? "rtl" : /WEBTOON/.test(b.reading_direction || "") || tall ? "webtoon"
    : /VERTICAL/.test(b.reading_direction || "") ? "vertical" : /LEFT_TO_RIGHT/.test(b.reading_direction || "") ? "ltr" : (R0_mode(b) || "ltr");
  const all = load();
  const R0 = b.reading || {};
  function R0_mode(bb) { return (bb.reading || {}).mode || ""; }
  const P = { mode: R0.mode || auto, double: !!R0.double, panels: !!R0.panels, pdir: R0.pdir || "auto", mini: true, overview: false, fit: "screen", ts: 2, ...(all.default || {}) };
  if ((all.default || {}).tsv !== 2) P.ts = 2;   // les tailles de texte ont changé de sens (elles sont mesurées) : on repart de « Moyen »
  // par défaut on va directement à la 1re case ; la vue « page entière d'abord » seulement si choisie explicitement
  if (!(all.default && all.default.ovSet)) P.overview = false;
  if (P.panels && P.mode === "webtoon") P.mode = P.pdir === "rtl" ? "rtl" : "ltr";
  let scope = R0.scope && R0.scope !== "auto" ? R0.scope : "series";
  const folder = (b.series_path || "").replace(/\\/g, "/").replace(/\/[^/]+\/?$/, "");
  const scopeKey = (sc) => (sc === "series" ? b.series_id : sc === "path" ? (R0.scope === "path" && R0.prefix ? R0.prefix : folder) : b.library_id);
  const persistDevice = () => { all.default = { ...(all.default || {}), fit: P.fit, overview: P.overview, mini: P.mini, ts: P.ts, tsv: 2 }; saveAll(all); };
  const persist = () => {
    persistDevice();
    api("/api/reading-prefs", { method: "PUT", body: { scope, key: scopeKey(scope), prefs: { mode: P.mode, panels: P.panels, double: P.double, pdir: P.pdir } } }).catch(() => {});
  };

  let page = b.completed || !b.page ? 1 : Math.min(b.page, total);
  let panelIdx = -1;               // -1 = vue d'ensemble de la page
  let panels = [];                 // étapes de lecture (case entière ou fenêtre d'une grande case)
  let rawRects = [], detected = 0, pg = null;   // pg = mesure du texte de la page affichée
  let pageTok = 0, loading = false;             // loading : page en cours de chargement / d'analyse (les commandes attendent)
  let uiOn = true, saveT, ended = false, uiT;
  const url = (n) => `/api/komga/books/${bookId}/pages/${n}`;
  const R = $(".reader", v);
  R.innerHTML = `
    <div class="stage" id="stage"></div><div class="scroll hidden" id="scroll"></div>
    <div class="pv hidden" id="pv"><img id="pvimg" alt=""><div class="pmask" id="pmask"></div><div class="pspin" id="pspin"></div></div><div class="pmap hidden" id="pmap"></div>
    <div class="pmini hidden" id="pmini" title="Glisse le cadre pour recadrer la vignette"><img id="pmimg" alt="" draggable="false"><div class="pmv" id="pmv"></div></div>
    <div class="zone l" data-z="l"></div><div class="zone c" data-z="c"></div><div class="zone r" data-z="r"></div>
    <button class="narrow l" id="ar-l" aria-label="Précédent"></button><button class="narrow r" id="ar-r" aria-label="Suivant"></button>
    <div class="dirhint" id="dirhint">➜</div>
    <div class="ui top"><button class="ibtn" id="r-back">${ic("back", 'style="width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2"')}</button>
      <div class="ttl"><b>${esc(b.series_title || b.title)}</b><span>Tome ${esc(b.number || "?")}</span></div>
      <button class="ibtn" id="r-full" title="Plein écran">⛶</button><button class="ibtn" id="r-map" title="Voir les cases détectées" style="display:none">🔢</button><button class="ibtn" id="r-ts" title="Taille du texte à l'écran" style="display:none;width:auto;padding:0 10px;font-weight:700;font-size:13px">A⁺</button><button class="ibtn" id="r-panels" title="Vignette par vignette" style="width:auto;padding:0 12px;font-weight:650;font-size:13.5px">▦ Vignettes</button><button class="ibtn" id="r-set" title="Mode de lecture">Aa</button></div>
    <div class="ui bot"><div class="pgline"><span id="r-pg"></span><span id="r-mode-l"></span></div><input type="range" min="1" max="${total}" value="${page}" id="r-range"></div>`;
  const stage = $("#stage", R), scroll = $("#scroll", R), pv = $("#pv", R), pvimg = $("#pvimg", R), pmask = $("#pmask", R), pspin = $("#pspin", R);
  const rtl = () => P.mode === "rtl";
  // sens des cases : suit le mode de lecture, sauf choix explicite (une BD lue « à la japonaise » ou l'inverse)
  const prtl = () => (P.pdir === "auto" ? rtl() : P.pdir === "rtl");
  const isDouble = () => P.double && !P.panels && ["rtl", "ltr"].includes(P.mode) && innerWidth > innerHeight;

  const save = (n) => { clearTimeout(saveT); saveT = setTimeout(() => api(`/api/komga/books/${bookId}/progress`, { method: "POST", body: { page: n, completed: n >= total } }).catch(() => {}), 800); };
  const preload = (n) => { for (let i = 1; i <= 3; i++) if (n + i <= total) new Image().src = url(n + i); };
  const setUi = (on) => { uiOn = on; R.classList.toggle("ui-off", !on); clearTimeout(uiT); if (on) uiT = setTimeout(() => setUi(false), 3500); };
  const modeText = () => `${MODES.find((m) => m.id === P.mode).label}${P.panels && P.mode !== "webtoon" ? " · vignettes" : ""}${isDouble() ? " · double page" : ""}`;
  // flèches : la flèche dorée est toujours « suivant », placée du côté du sens de lecture
  const arrows = () => {
    const L_ = $("#ar-l", R), R_ = $("#ar-r", R), web = P.mode === "webtoon", vert = P.mode === "vertical";
    L_.classList.toggle("hidden", web); R_.classList.toggle("hidden", web);
    const nextLeft = rtl();
    L_.className = `narrow l ${nextLeft ? "next" : ""} ${vert ? "vert" : ""}`; R_.className = `narrow r ${nextLeft ? "" : "next"} ${vert ? "vert" : ""}`;
    L_.innerHTML = vert ? "▲" : "‹"; R_.innerHTML = vert ? "▼" : "›";
    L_.title = vert ? "Précédent" : nextLeft ? "Suivant" : "Précédent"; R_.title = vert ? "Suivant" : nextLeft ? "Précédent" : "Suivant";
    if (web) { L_.classList.add("hidden"); R_.classList.add("hidden"); }
  };
  let hintT;
  const showHint = (fromRect, toRect) => {
    const h = $("#dirhint", R); if (!h) return;
    let ang;
    if (toRect) {
      const dx = (toRect.x + toRect.w / 2) - (fromRect.x + fromRect.w / 2), dy = (toRect.y + toRect.h / 2) - (fromRect.y + fromRect.h / 2);
      ang = Math.atan2(dy, dx);
    } else ang = P.mode === "vertical" ? Math.PI / 2 : rtl() ? Math.PI : 0;   // fin de page : vers la page suivante
    const W = innerWidth, H = innerHeight, rad = Math.min(W, H) * 0.42;
    h.style.left = `${W / 2 + Math.cos(ang) * rad}px`; h.style.top = `${H / 2 + Math.sin(ang) * Math.min(rad, H * 0.4)}px`;
    h.style.transform = `translate(-50%, -50%) rotate(${ang}rad)`;
    h.textContent = toRect ? "➜" : "⇢";
    h.classList.remove("show"); void h.offsetWidth; h.classList.add("show");
    clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove("show"), 1300);
  };
  const stepLabel = () => {
    const p = panels[panelIdx], roots = Math.max(...panels.map((x) => x.root)) + 1;
    return `${detected ? ` · case ${p.root + 1}/${roots}` : " · page"}${p.parts > 1 ? ` · partie ${p.part + 1}/${p.parts}` : ""}`;
  };
  const label = () => {
    const sp = isDouble() && spreadOf(page).length > 1 ? `${spreadOf(page).join("-")}` : `${page}`;
    $("#r-pg", R).textContent = `${sp} / ${total}${P.panels && panels.length && panelIdx >= 0 ? stepLabel() : ""}`;
    $("#r-range", R).value = page; $("#r-mode-l", R).textContent = modeText();
    $("#r-panels", R).classList.toggle("on", P.panels);
    $("#r-panels", R).classList.remove("hidden");   // toujours visible : en webtoon, il repasse en page par page
    arrows();
  };

  // ---------- double page : la 1re page (couverture) seule, puis 2-3, 4-5…
  const isWide = (n) => { const i = info(n); return i.w && i.h && i.w > i.h * 1.1; };
  function spreadOf(n) {
    if (n === 1 || isWide(n)) return [n];
    const first = n % 2 === 0 ? n : n - 1;
    const pair = [first, first + 1].filter((x) => x >= 2 && x <= total && !isWide(x));
    return pair.length ? pair : [n];
  }

  // ---------- fin de tome
  const endCard = () => {
    ended = true; save(total);
    const ec = document.createElement("div"); ec.className = "endcard";
    ec.innerHTML = `<div><div style="font-size:46px">🎉</div><h2>Tome ${esc(b.number || "")} terminé</h2><p class="muted">${esc(b.series_title || "")}</p><div class="btns" style="justify-content:center;margin-top:16px">
      ${b.next ? `<a class="btn primary" href="#/lire/${b.next.id}">Tome suivant ${b.next.number ? `(${esc(b.next.number)})` : ""} →</a>` : ""}
      <a class="btn" href="#/kserie/${b.series_id}">Voir la série</a><button class="btn ghost" id="ec-stay">Rester</button></div></div>`;
    R.append(ec);
    $("#ec-stay", ec).onclick = () => { ec.remove(); ended = false; };
  };

  // ---------- affichage page par page
  function showPage(n, dir = 1, atEnd = false) {
    if (n > total) return endCard();
    if (n < 1) { if (b.previous) location.hash = `#/lire/${b.previous.id}`; return; }
    page = n; panels = []; panelIdx = -1; pageTok++; loading = false; pspin.classList.remove("on");
    if (P.panels) return showPanelsPage(atEnd);
    const pages = isDouble() ? spreadOf(n) : [n];
    if (rtl()) pages.reverse();
    stage.className = `stage ${pages.length > 1 ? "double" : ""} fit-${P.fit}`;
    const anim = P.mode === "vertical" ? (dir > 0 ? "in-up" : "in-down") : (dir > 0) !== rtl() ? "in-left" : "in-right";
    stage.innerHTML = pages.map((p) => `<img src="${url(p)}" alt="" class="${dir ? anim : ""}">`).join("");
    if (P.fit !== "screen") stage.scrollTop = 0;
    label(); save(Math.max(...pages)); preload(Math.max(...pages));
  }
  const step = (d) => {
    if (ended || loading) return;
    if (P.panels) return stepPanel(d);
    if (isDouble()) { const sp = spreadOf(page); return showPage(d > 0 ? Math.max(...sp) + 1 : Math.min(...sp) - 1, d); }
    showPage(page + d, d);
  };

  // ---------- vignette par vignette
  // une petite case n'est pas agrandie au-delà de ce que l'image supporte (écran dense : un peu plus)
  const zoomCap = () => Math.min(4, Math.max(2.4, 2.4 * (devicePixelRatio || 1)));
  function fitTo(rect, animate = true) {
    const W = innerWidth, H = innerHeight, pad = Math.min(W, H) * 0.03;
    const v = rect.vw ? { x: rect.vx, y: rect.vy, w: rect.vw, h: rect.vh } : rect;   // fenêtre visible (une grande case est lue en plusieurs fenêtres)
    const s = Math.min((W - 2 * pad) / v.w, (H - 2 * pad) / v.h, zoomCap());
    const tx = W / 2 - (v.x + v.w / 2) * s, ty = H / 2 - (v.y + v.h / 2) * s;
    pvimg.style.transition = animate ? "transform .5s cubic-bezier(.2,.8,.2,1)" : "none";
    pmask.style.transition = animate ? "all .5s cubic-bezier(.2,.8,.2,1)" : "none";
    pvimg.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    Object.assign(pmask.style, { left: `${tx + rect.x * s}px`, top: `${ty + rect.y * s}px`, width: `${rect.w * s}px`, height: `${rect.h * s}px` });
    lastRect = rect;
    drawMini(v, animate);
  }
  // mini-page : la page entière sur le côté, avec le cadre de la vignette ; on le fait glisser pour recadrer
  let lastRect = null, miniDrag = false;
  const pmini = $("#pmini", R), pmv = $("#pmv", R), pmimg = $("#pmimg", R);
  function drawMini(rect, animate) {
    const on = P.mini && P.panels && !pv.classList.contains("hidden") && pvimg.naturalWidth;
    pmini.classList.toggle("hidden", !on);
    if (!on) return;
    if (pmimg.getAttribute("src") !== pvimg.getAttribute("src")) pmimg.src = pvimg.getAttribute("src");
    const nw = pvimg.naturalWidth, nh = pvimg.naturalHeight;
    pmini.style.aspectRatio = `${nw} / ${nh}`;
    // jamais plus haute que ~30 % de l'écran (longues bandes) : elle ne doit pas masquer les flèches
    const maxW = Math.min(innerWidth >= 760 ? 150 : 96, (innerHeight * 0.3 * nw) / nh);
    pmini.style.width = `${Math.max(46, maxW)}px`;
    pmv.style.transition = animate && !miniDrag ? "all .5s cubic-bezier(.2,.8,.2,1)" : "none";
    Object.assign(pmv.style, { left: `${(rect.x / nw) * 100}%`, top: `${(rect.y / nh) * 100}%`, width: `${(rect.w / nw) * 100}%`, height: `${(rect.h / nh) * 100}%` });
  }
  const miniMove = (e) => {
    if (!lastRect) return;
    const b = pmini.getBoundingClientRect(), nw = pvimg.naturalWidth, nh = pvimg.naturalHeight;
    const px = ((e.clientX - b.left) / b.width) * nw, py = ((e.clientY - b.top) / b.height) * nh;
    const w = Math.min(lastRect.vw || lastRect.w, nw), h = Math.min(lastRect.vh || lastRect.h, nh);
    fitTo({ x: Math.max(0, Math.min(nw - w, px - w / 2)), y: Math.max(0, Math.min(nh - h, py - h / 2)), w, h }, false);
  };
  pmini.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); miniDrag = true; pmini.setPointerCapture(e.pointerId); miniMove(e); });
  pmini.addEventListener("pointermove", (e) => { if (miniDrag) { e.stopPropagation(); miniMove(e); } });
  const miniUp = (e) => { if (!miniDrag) return; e.stopPropagation(); miniDrag = false; };
  pmini.addEventListener("pointerup", miniUp); pmini.addEventListener("pointercancel", miniUp);
  pmini.addEventListener("click", (e) => e.stopPropagation());
  const whole = () => ({ x: 0, y: 0, w: pvimg.naturalWidth, h: pvimg.naturalHeight });
  // texte de chaque page mesuré dans l'image ; un tome dont on n'a jamais pu lire le texte garde une taille courante par défaut
  const bookTxt = { pages: 0, ratios: [] };
  function getPg(n, img) {
    const x = analysePage(img, `${bookId}:${n}`);
    if (!x.counted) {
      x.counted = true; bookTxt.pages++;
      if (!x.failed && x.glyphs >= 20 && x.cap) { bookTxt.ratios.push(x.cap / x.ref); if (bookTxt.ratios.length > 40) bookTxt.ratios.shift(); }
    }
    x.fb = 0;                                                        // repli quand rien n'a pu être mesuré sur cette page
    if (x.glyphs < 12) {
      if (x.failed) x.fb = TEXT_PRIOR * x.ref;
      else if (bookTxt.ratios.length) { const q = bookTxt.ratios.slice().sort((a, b) => a - b); x.fb = q[q.length >> 1] * x.ref; }
      else if (bookTxt.pages >= 4) x.fb = TEXT_PRIOR * x.ref;
    }
    return x;
  }
  const tsPx = () => (TSIZES.find((t) => t.id === P.ts) || TSIZES[2]).px;
  // étapes de lecture : cases détectées (ou page entière si aucune), coupées en parties si leur texte serait trop petit
  function plan() {
    const T = tsPx();
    if (T && !pg) pg = getPg(page, pvimg);
    const rects = rawRects.length ? rawRects : [whole()];
    const steps = planViews(rects, T ? pg : null, innerWidth, innerHeight, T, prtl(), zoomCap());
    panels = rawRects.length || steps.length > 1 ? steps : [];
  }
  // pendant que tu lis, la page suivante est analysée en arrière-plan : le changement de page est alors instantané
  let pfT;
  function prefetch(n) {
    clearTimeout(pfT);
    if (!P.panels || n > total) return;
    pfT = setTimeout(() => {
      if (!P.panels || page + 1 !== n) return;
      const im = new Image();
      const work = () => { try { if (P.panels && page + 1 === n) { detectPanels(im, prtl(), `${bookId}:${n}`); if (P.ts) getPg(n, im); } } catch (e) {} };
      im.onload = () => (window.requestIdleCallback ? window.requestIdleCallback(work, { timeout: 1500 }) : setTimeout(work, 60));
      im.src = url(n);
    }, 700);
  }
  function showPanelsPage(atEnd) {
    stage.classList.add("hidden"); pv.classList.remove("hidden");
    const src = url(page), mine = pageTok, key = `${bookId}:${page}`;
    loading = true;
    const finish = () => {
      if (mine !== pageTok) return;
      pspin.classList.remove("on"); pvimg.style.opacity = "";
      rawRects = detectPanels(pvimg, prtl(), key); detected = rawRects.length;
      pg = P.ts ? getPg(page, pvimg) : null;
      plan();
      if (!panels.length) panelIdx = -1;
      else if (atEnd) panelIdx = panels.length - 1;
      else panelIdx = P.overview ? -1 : 0;
      loading = false;
      fitTo(panelIdx >= 0 ? panels[panelIdx] : whole(), false);
      pvimg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250 });
      if (panelIdx >= 0) setTimeout(() => showHint(panels[panelIdx], panels[panelIdx + 1]), 300);
      label(); save(page); preload(page); prefetch(page + 1);
    };
    const ready = () => {
      if (mine !== pageTok) return;
      Object.assign(pvimg.style, { width: `${pvimg.naturalWidth}px`, height: `${pvimg.naturalHeight}px` });
      // page déjà analysée en arrière-plan : affichage immédiat ; sinon on laisse d'abord l'écran se rafraîchir (indicateur), puis on analyse
      if (hasPanels(key, prtl()) && (!P.ts || hasPage(key))) return finish();
      pvimg.style.opacity = "0"; pspin.classList.add("on");
      requestAnimationFrame(() => setTimeout(finish, 20));
    };
    pvimg.onerror = () => { if (mine === pageTok) { loading = false; pspin.classList.remove("on"); toast("Page illisible"); } };
    if (pvimg.getAttribute("src") === src && pvimg.complete && pvimg.naturalWidth) ready();
    else { pvimg.onload = ready; pvimg.src = src; }
  }
  // carte : la page entière avec ses cases numérotées ; toucher une case pour y aller
  let mapOn = false;
  function showMap(on) {
    mapOn = on;
    const m = $("#pmap", R);
    if (!on) { m.classList.add("hidden"); m.innerHTML = ""; fitTo(panelIdx >= 0 ? panels[panelIdx] : whole()); return; }
    const W = innerWidth, H = innerHeight, pad = Math.min(W, H) * 0.03, r = whole();
    const s = Math.min((W - 2 * pad) / r.w, (H - 2 * pad) / r.h);
    const tx = W / 2 - (r.w / 2) * s, ty = H / 2 - (r.h / 2) * s;
    fitTo(r);
    const cur = panels[panelIdx];
    m.innerHTML = detected ? panels.map((p, i) => p.part === 0 ? `<button class="pm ${cur && cur.root === p.root ? "on" : ""}" data-i="${i}" style="left:${tx + p.R.x * s}px;top:${ty + p.R.y * s}px;width:${p.R.w * s}px;height:${p.R.h * s}px"><span>${p.root + 1}</span></button>` : "").join("")
      : `<div class="pm-none">Aucune case détectée sur cette page : elle s'affiche en entier.</div>`;
    m.classList.remove("hidden");
    $$(".pm", m).forEach((bt) => (bt.onclick = (e) => { e.stopPropagation(); panelIdx = +bt.dataset.i; showMap(false); label(); showHint(panels[panelIdx], panels[panelIdx + 1]); }));
  }
  function stepPanel(d) {
    if (mapOn) showMap(false);
    const ni = panelIdx + d;
    if (panels.length && ni >= (P.overview ? -1 : 0) && ni < panels.length) {
      panelIdx = ni; fitTo(panelIdx >= 0 ? panels[panelIdx] : whole()); label();
      if (panelIdx >= 0) showHint(panels[panelIdx], panels[panelIdx + 1]);
      return;
    }
    // page suivante / précédente
    if (d > 0) showPage(page + 1, 1); else showPage(page - 1, -1, true);
  }

  // ---------- webtoon (défilement continu)
  function showWebtoon() {
    stage.classList.add("hidden"); pv.classList.add("hidden"); scroll.classList.remove("hidden");
    $$(".zone", R).forEach((z) => z.classList.add("hidden"));
    scroll.innerHTML = b.pages_info.map((p) => `<img data-n="${p.n}" loading="lazy" src="${url(p.n)}" style="aspect-ratio:${p.w && p.h ? `${p.w}/${p.h}` : "2/3"}">`).join("");
    const io = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { page = +en.target.dataset.n; label(); save(page); } }), { root: scroll, threshold: 0.3 });
    $$("img", scroll).forEach((im) => io.observe(im));
    const t = $(`img[data-n="${page}"]`, scroll); if (t) setTimeout(() => t.scrollIntoView(), 60);
    scroll.onclick = () => setUi(!uiOn);
    scroll.onscroll = () => { if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 4 && page >= total) endCard(); };
    label();
  }

  function render() {
    if (!P.panels) $("#pmini", R)?.classList.add("hidden");
    const mb = $("#r-map", R); if (mb) mb.style.display = P.panels && P.mode !== "webtoon" ? "" : "none";
    const tb = $("#r-ts", R); if (tb) { tb.style.display = P.panels && P.mode !== "webtoon" ? "" : "none"; tb.textContent = `A ${(TSIZES.find((t) => t.id === P.ts) || TSIZES[2]).short}`; }
    if (mapOn) showMap(false);
    scroll.classList.add("hidden"); scroll.innerHTML = ""; pv.classList.add("hidden"); stage.classList.remove("hidden");
    $$(".zone", R).forEach((z) => z.classList.remove("hidden"));
    R.dataset.mode = P.mode;
    if (P.mode === "webtoon") return showWebtoon();
    showPage(page, 0);
  }

  // ---------- commandes
  const zoneAct = (z) => {
    if (z === "c") return setUi(!uiOn);
    if (P.mode === "vertical") return step(z === "r" ? 1 : -1);
    step((z === "r") !== rtl() ? 1 : -1);
  };
  $$(".zone", R).forEach((z) => (z.onclick = () => zoneAct(z.dataset.z)));
  $("#ar-l", R).onclick = (e) => { e.stopPropagation(); P.mode === "vertical" ? step(-1) : zoneAct("l"); };
  $("#ar-r", R).onclick = (e) => { e.stopPropagation(); P.mode === "vertical" ? step(1) : zoneAct("r"); };
  let sx = null, sy = null;
  const down = (e) => { sx = e.clientX; sy = e.clientY; };
  const up = (e) => {
    if (sx === null || P.mode === "webtoon") return;
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (P.mode === "vertical" && Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx)) return step(dy < 0 ? 1 : -1);
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) step((dx < 0) !== rtl() ? 1 : -1);
  };
  R.addEventListener("pointerdown", down, { passive: true });
  R.addEventListener("pointerup", up, { passive: true });
  const onKey = (e) => {
    if (e.key === "Escape" && !isFs()) return $("#r-back", R).click();
    if (e.key === "f" || e.key === "F") return $("#r-full", R).click();
    if (P.mode === "webtoon") return;
    if (e.key === "ArrowRight") step(rtl() ? -1 : 1);
    if (e.key === "ArrowLeft") step(rtl() ? 1 : -1);
    if (e.key === "ArrowDown" || e.key === " ") { e.preventDefault(); step(1); }
    if (e.key === "ArrowUp") step(-1);
  };
  addEventListener("keydown", onKey);
  // écran redimensionné / pivoté / taille de texte changée : on recalcule les fenêtres en gardant la même case
  const replan = () => {
    if (loading) return;
    const cur = panels[panelIdx];
    plan();
    if (cur && panels.length) {
      const f = cur.part / cur.parts;
      let best = 0, bd = 9;
      panels.forEach((p, i) => { if (p.root === cur.root) { const d = Math.abs(p.part / p.parts - f); if (d < bd) { bd = d; best = i; } } });
      panelIdx = best;
    } else panelIdx = panels.length && cur ? 0 : -1;
  };
  const onResize = () => { if (loading) return; if (P.panels && !pv.classList.contains("hidden") && pvimg.naturalWidth) { replan(); fitTo(panelIdx >= 0 ? panels[panelIdx] : whole(), false); label(); } else if (P.double) render(); };
  addEventListener("resize", onResize);
  $("#r-range", R).oninput = (e) => {
    const n = +e.target.value;
    if (P.mode === "webtoon") { const t = $(`img[data-n="${n}"]`, scroll); t && t.scrollIntoView(); } else showPage(n, 0);
  };
  $("#r-back", R).onclick = () => (history.length > 1 ? history.back() : (location.hash = `#/kserie/${b.series_id}`));
  const fsEl = document.documentElement;
  const canFs = !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  $("#r-full", R).onclick = async () => {
    if (!canFs) return toast(matchMedia("(display-mode: standalone)").matches ? "Tu es déjà en plein écran" : "Sur iPhone : partage → « Sur l'écran d'accueil », puis ouvre l'appli depuis l'icône pour lire en plein écran");
    try {
      if (isFs()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else { await (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl, { navigationUI: "hide" }); setUi(false); }
    } catch (e) { toast("Plein écran refusé par le navigateur"); }
  };
  const onFs = () => { $("#r-full", R).classList.toggle("on", isFs()); setTimeout(onResize, 120); };
  document.addEventListener("fullscreenchange", onFs); document.addEventListener("webkitfullscreenchange", onFs);
  // taille du texte : chaque appui passe au niveau suivant (la case est alors parcourue en plus ou moins de fenêtres)
  const setTs = (id, quiet) => {
    P.ts = id; persistDevice();
    const t = TSIZES.find((x) => x.id === id) || TSIZES[2];
    $("#r-ts", R).textContent = `A ${t.short}`;
    if (!quiet) toast(id ? `Texte : ${t.label} — les grandes cases sont lues en plusieurs parties` : "Texte : case entière à l'écran");
    if (!loading && P.panels && !pv.classList.contains("hidden") && pvimg.naturalWidth) { replan(); fitTo(panelIdx >= 0 ? panels[panelIdx] : whole()); label(); }
  };
  $("#r-ts", R).onclick = (e) => { e.stopPropagation(); setTs((P.ts + 1) % TSIZES.length); };
  $("#r-map", R).onclick = (e) => { e.stopPropagation(); if (!P.panels) return; showMap(!mapOn); };
  $("#r-panels", R).onclick = () => {
    P.panels = !P.panels;
    // le défilement continu (webtoon) ne se découpe pas en cases : on passe en page par page
    if (P.panels && P.mode === "webtoon") { P.mode = P.pdir === "rtl" ? "rtl" : "ltr"; toast("Lecture vignette par vignette (mode page par page activé)"); }
    else toast(P.panels ? "Lecture vignette par vignette" : "Lecture page par page");
    persist(); render();
  };
  $("#r-set", R).onclick = () => {
    const sh = sheet(`<h2>Mode de lecture</h2>
      <div class="list" id="m-list">${MODES.map((m) => `<div class="li mode-li ${P.mode === m.id ? "on" : ""}" data-m="${m.id}"><div class="ph">${{ rtl: "⬅", ltr: "➡", vertical: "⬇", webtoon: "📜" }[m.id]}</div><div class="tx"><b>${m.label}${m.id === auto ? ' <span class="badge sky">conseillé</span>' : ""}</b><span>${m.desc}</span></div></div>`).join("")}</div>
      <div class="h3" style="margin-top:18px">Options</div>
      <div class="switch-line" data-o="panels"><span class="switch ${P.panels ? "on" : ""}"></span><span><b style="color:var(--text)">Vignette par vignette</b><br>Les cases sont détectées et agrandies une à une, dans le sens de lecture</span></div>
      <div class="h3" style="margin-top:12px">Ordre des cases</div>
      <div class="seg full" id="pdir">${[["auto", "Auto (selon le mode)"], ["ltr", "➡ BD : gauche → droite"], ["rtl", "⬅ Manga : droite → gauche"]].map(([k, l]) => `<button data-d="${k}" class="${P.pdir === k ? "on" : ""}" style="font-size:12.5px;white-space:normal">${l}</button>`).join("")}</div>
      <div class="h3" style="margin-top:12px">Taille du texte (vignettes)</div>
      <div class="seg full" id="tsz">${TSIZES.map((t) => `<button data-t="${t.id}" class="${P.ts === t.id ? "on" : ""}" style="font-size:12.5px;white-space:normal">${t.label}</button>`).join("")}</div>
      <p class="muted" style="font-size:12px;margin:6px 2px 0">La taille du texte est mesurée sur chaque page : une case est montrée entière quand son texte reste lisible, sinon elle est lue en plusieurs parties (« partie 1/2 »), coupées entre les bulles.</p>
      <div class="switch-line" data-o="mini"><span class="switch ${P.mini ? "on" : ""}"></span><span>Mini-page sur le côté pour recadrer la vignette (glisse le cadre)</span></div>
      <div class="switch-line" data-o="overview"><span class="switch ${P.overview ? "on" : ""}"></span><span>Montrer d'abord la page entière avant ses cases</span></div>
      <div class="switch-line" data-o="double"><span class="switch ${P.double ? "on" : ""}"></span><span>Double page (téléphone à l'horizontale ou ordinateur)</span></div>
      <div class="h3" style="margin-top:14px">Ajustement</div>
      <div class="seg full" id="fit">${FITS.map((f) => `<button data-f="${f.id}" class="${P.fit === f.id ? "on" : ""}">${f.label}</button>`).join("")}</div>
      <div class="h3" style="margin-top:16px">Appliquer ce réglage à</div>
      <div class="seg full" id="scope">${[["series", "Cette série"], folder ? ["path", `Dossier « ${esc((R0.scope === "path" && R0.prefix ? R0.prefix : folder).split("/").pop())} »`] : null, b.library_id ? ["library", `Bibliothèque${b.library_name ? ` « ${esc(b.library_name)} »` : ""}`] : null].filter(Boolean)
        .map(([k, l]) => `<button data-s="${k}" class="${scope === k ? "on" : ""}" style="font-size:12.5px;white-space:normal">${l}</button>`).join("")}</div>
      <p class="muted" style="font-size:12px;margin:8px 2px 0">Réglage actuel : ${esc(R0.scope_label || "automatique")}. Une série réglée à part garde son propre mode.</p>
      <p class="muted" style="font-size:12.5px;margin-top:14px">Le mode est enregistré sur le serveur (identique sur tous tes appareils). Commandes : touche à droite / à gauche de l'écran ou glisse le doigt ; au centre pour afficher les menus.</p>`);
    $("#scope", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; scope = bt.dataset.s; $$("#scope button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persist(); toast("Réglage appliqué à " + bt.textContent); };
    $("#m-list", sh).onclick = (e) => { const li = e.target.closest(".mode-li"); if (!li) return; P.mode = li.dataset.m; if (P.mode === "webtoon" && P.panels) { P.panels = false; toast("Webtoon : défilement continu, sans découpage en cases"); } persist(); closeSheet(); render(); };
    $$(".switch-line", sh).forEach((l) => (l.onclick = () => { const k = l.dataset.o; P[k] = !P[k]; $(".switch", l).classList.toggle("on", P[k]); if (k === "overview") { all.default = { ...(all.default || {}), ovSet: true }; persistDevice(); } else if (k === "mini") persistDevice(); else persist(); render(); }));
    $("#pdir", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; P.pdir = bt.dataset.d; $$("#pdir button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persist(); render(); };
    $("#tsz", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; $$("#tsz button", sh).forEach((x) => x.classList.toggle("on", x === bt)); setTs(+bt.dataset.t, true); };
    $("#fit", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; P.fit = bt.dataset.f; $$("#fit button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persistDevice(); render(); };
  };
  setUi(true);
  render();
  try { if (!localStorage.getItem("cm.tip.panels") && P.mode !== "webtoon") { localStorage.setItem("cm.tip.panels", "1"); setTimeout(() => toast("Astuce : « ▦ Vignettes » en haut pour lire case par case"), 900); } } catch (e) {}
  cleanup = () => {
    removeEventListener("keydown", onKey); removeEventListener("resize", onResize); clearTimeout(uiT); document.body.classList.remove("reading");
    document.removeEventListener("fullscreenchange", onFs); document.removeEventListener("webkitfullscreenchange", onFs);
    try { if (isFs()) Promise.resolve((document.exitFullscreen || document.webkitExitFullscreen).call(document)).catch(() => {}); } catch (e) {}
  };
}
