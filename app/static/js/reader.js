// Liseuse Komga : manga (droite → gauche), classique / BD (gauche → droite), webtoon (défilement continu),
// vertical page par page, double page, et lecture guidée vignette par vignette.
import { $, $$, api, esc, toast, sheet, closeSheet, ic, view } from "./core.js";
import { detectPanels } from "./panels.js";

const MODES = [
  { id: "rtl", label: "Manga", desc: "Page par page, de droite à gauche" },
  { id: "ltr", label: "Classique / BD", desc: "Page par page, de gauche à droite" },
  { id: "vertical", label: "Vertical", desc: "Page par page, en glissant vers le haut" },
  { id: "webtoon", label: "Webtoon", desc: "Défilement continu, sans marge entre les pages" },
];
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
  const tall = b.pages_info.slice(0, 6).filter((p) => p.w && p.h && p.h / p.w > 2.2).length >= 3;
  const auto = /RIGHT_TO_LEFT/.test(b.reading_direction || "") ? "rtl" : /WEBTOON/.test(b.reading_direction || "") || tall ? "webtoon"
    : /VERTICAL/.test(b.reading_direction || "") ? "vertical" : /LEFT_TO_RIGHT/.test(b.reading_direction || "") ? "ltr" : "rtl";
  const all = load();
  const P = { mode: auto, double: false, panels: false, overview: true, fit: "screen", ...(all.default || {}), ...(all[b.series_id] || {}) };
  if (!all[b.series_id]?.mode) P.mode = auto;
  const persist = () => { all[b.series_id] = { mode: P.mode, double: P.double, panels: P.panels };
    if (P.mode === auto) delete all[b.series_id].mode; all.default = { fit: P.fit, overview: P.overview }; saveAll(all); };

  let page = b.completed || !b.page ? 1 : Math.min(b.page, total);
  let panelIdx = -1;               // -1 = vue d'ensemble de la page
  let panels = [];
  let uiOn = true, saveT, ended = false, uiT;
  const url = (n) => `/api/komga/books/${bookId}/pages/${n}`;
  const R = $(".reader", v);
  R.innerHTML = `
    <div class="stage" id="stage"></div><div class="scroll hidden" id="scroll"></div>
    <div class="pv hidden" id="pv"><img id="pvimg" alt=""><div class="pmask" id="pmask"></div></div>
    <div class="zone l" data-z="l"></div><div class="zone c" data-z="c"></div><div class="zone r" data-z="r"></div>
    <div class="ui top"><button class="ibtn" id="r-back">${ic("back", 'style="width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2"')}</button>
      <div class="ttl"><b>${esc(b.series_title || b.title)}</b><span>Tome ${esc(b.number || "?")}</span></div>
      <button class="ibtn" id="r-full" title="Plein écran">⛶</button><button class="ibtn" id="r-panels" title="Vignette par vignette" style="width:auto;padding:0 12px;font-weight:650;font-size:13.5px">▦ Vignettes</button><button class="ibtn" id="r-set" title="Mode de lecture">Aa</button></div>
    <div class="ui bot"><div class="pgline"><span id="r-pg"></span><span id="r-mode-l"></span></div><input type="range" min="1" max="${total}" value="${page}" id="r-range"></div>`;
  const stage = $("#stage", R), scroll = $("#scroll", R), pv = $("#pv", R), pvimg = $("#pvimg", R), pmask = $("#pmask", R);
  const rtl = () => P.mode === "rtl";
  const isDouble = () => P.double && !P.panels && ["rtl", "ltr"].includes(P.mode) && innerWidth > innerHeight;

  const save = (n) => { clearTimeout(saveT); saveT = setTimeout(() => api(`/api/komga/books/${bookId}/progress`, { method: "POST", body: { page: n, completed: n >= total } }).catch(() => {}), 800); };
  const preload = (n) => { for (let i = 1; i <= 3; i++) if (n + i <= total) new Image().src = url(n + i); };
  const setUi = (on) => { uiOn = on; R.classList.toggle("ui-off", !on); clearTimeout(uiT); if (on) uiT = setTimeout(() => setUi(false), 3500); };
  const modeText = () => `${MODES.find((m) => m.id === P.mode).label}${P.panels && P.mode !== "webtoon" ? " · vignettes" : ""}${isDouble() ? " · double page" : ""}`;
  const label = () => {
    const sp = isDouble() && spreadOf(page).length > 1 ? `${spreadOf(page).join("-")}` : `${page}`;
    $("#r-pg", R).textContent = `${sp} / ${total}${P.panels && panels.length && panelIdx >= 0 ? ` · case ${panelIdx + 1}/${panels.length}` : ""}`;
    $("#r-range", R).value = page; $("#r-mode-l", R).textContent = modeText();
    $("#r-panels", R).classList.toggle("on", P.panels);
    $("#r-panels", R).classList.toggle("hidden", P.mode === "webtoon");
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
    page = n; panels = []; panelIdx = -1;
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
    if (ended) return;
    if (P.panels) return stepPanel(d);
    if (isDouble()) { const sp = spreadOf(page); return showPage(d > 0 ? Math.max(...sp) + 1 : Math.min(...sp) - 1, d); }
    showPage(page + d, d);
  };

  // ---------- vignette par vignette
  function fitTo(rect, animate = true) {
    const W = innerWidth, H = innerHeight, pad = Math.min(W, H) * 0.03;
    const s = Math.min((W - 2 * pad) / rect.w, (H - 2 * pad) / rect.h, 4);
    const tx = W / 2 - (rect.x + rect.w / 2) * s, ty = H / 2 - (rect.y + rect.h / 2) * s;
    pvimg.style.transition = animate ? "transform .5s cubic-bezier(.2,.8,.2,1)" : "none";
    pmask.style.transition = animate ? "all .5s cubic-bezier(.2,.8,.2,1)" : "none";
    pvimg.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    Object.assign(pmask.style, { left: `${tx + rect.x * s}px`, top: `${ty + rect.y * s}px`, width: `${rect.w * s}px`, height: `${rect.h * s}px` });
  }
  const whole = () => ({ x: 0, y: 0, w: pvimg.naturalWidth, h: pvimg.naturalHeight });
  function showPanelsPage(atEnd) {
    stage.classList.add("hidden"); pv.classList.remove("hidden");
    const src = url(page);
    const ready = () => {
      Object.assign(pvimg.style, { width: `${pvimg.naturalWidth}px`, height: `${pvimg.naturalHeight}px` });
      panels = detectPanels(pvimg, rtl(), `${bookId}:${page}`);
      if (!panels.length) panelIdx = -1;
      else if (atEnd) panelIdx = panels.length - 1;
      else panelIdx = P.overview ? -1 : 0;
      fitTo(panelIdx >= 0 ? panels[panelIdx] : whole(), false);
      pvimg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250 });
      label(); save(page); preload(page);
    };
    if (pvimg.getAttribute("src") === src && pvimg.complete) ready();
    else { pvimg.onload = ready; pvimg.src = src; }
  }
  function stepPanel(d) {
    const ni = panelIdx + d;
    if (panels.length && ni >= (P.overview ? -1 : 0) && ni < panels.length) {
      panelIdx = ni; fitTo(panelIdx >= 0 ? panels[panelIdx] : whole()); label();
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
  const onResize = () => { if (P.panels && !pv.classList.contains("hidden") && pvimg.naturalWidth) fitTo(panelIdx >= 0 ? panels[panelIdx] : whole(), false); else if (P.double) render(); };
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
  $("#r-panels", R).onclick = () => { P.panels = !P.panels; persist(); toast(P.panels ? "Lecture vignette par vignette" : "Lecture page par page"); render(); };
  $("#r-set", R).onclick = () => {
    const sh = sheet(`<h2>Mode de lecture</h2>
      <div class="list" id="m-list">${MODES.map((m) => `<div class="li mode-li ${P.mode === m.id ? "on" : ""}" data-m="${m.id}"><div class="ph">${{ rtl: "⬅", ltr: "➡", vertical: "⬇", webtoon: "📜" }[m.id]}</div><div class="tx"><b>${m.label}${m.id === auto ? ' <span class="badge sky">conseillé</span>' : ""}</b><span>${m.desc}</span></div></div>`).join("")}</div>
      <div class="h3" style="margin-top:18px">Options</div>
      <div class="switch-line" data-o="panels"><span class="switch ${P.panels ? "on" : ""}"></span><span><b style="color:var(--text)">Vignette par vignette</b><br>Les cases sont détectées et agrandies une à une, dans le sens de lecture</span></div>
      <div class="switch-line" data-o="overview"><span class="switch ${P.overview ? "on" : ""}"></span><span>Montrer d'abord la page entière avant ses cases</span></div>
      <div class="switch-line" data-o="double"><span class="switch ${P.double ? "on" : ""}"></span><span>Double page (téléphone à l'horizontale ou ordinateur)</span></div>
      <div class="h3" style="margin-top:14px">Ajustement</div>
      <div class="seg full" id="fit">${FITS.map((f) => `<button data-f="${f.id}" class="${P.fit === f.id ? "on" : ""}">${f.label}</button>`).join("")}</div>
      <p class="muted" style="font-size:12.5px;margin-top:14px">Le mode est retenu pour cette série. Commandes : touche à droite / à gauche de l'écran ou glisse le doigt ; au centre pour afficher les menus.</p>`);
    $("#m-list", sh).onclick = (e) => { const li = e.target.closest(".mode-li"); if (!li) return; P.mode = li.dataset.m; persist(); closeSheet(); render(); };
    $$(".switch-line", sh).forEach((l) => (l.onclick = () => { const k = l.dataset.o; P[k] = !P[k]; $(".switch", l).classList.toggle("on", P[k]); persist(); render(); }));
    $("#fit", sh).onclick = (e) => { const bt = e.target.closest("button"); if (!bt) return; P.fit = bt.dataset.f; $$("#fit button", sh).forEach((x) => x.classList.toggle("on", x === bt)); persist(); render(); };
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
