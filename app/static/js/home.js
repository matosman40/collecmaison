// Accueil : reprendre sa lecture, voir ce qui est arrivé, ce qui manque, ce que ça vaut, et quoi regarder ce soir
import { $, $$, S, api, esc, eur, ic, cat, coverSrc, chartSVG, imgOr, view, volLabel, toast, shapeFor, readMenu } from "./core.js";
import { ambient } from "./ambient.js";
import { bookHTML, pickBook } from "./library.js";

const LS = { get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const pl = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
const greet = () => { const h = new Date().getHours(); return h < 5 ? "Bonne nuit" : h < 18 ? "Bonjour" : "Bonsoir"; };

export async function viewHome() {
  const v = view();
  v.innerHTML = `<div class="home"><section class="h-hero skel" id="hh"></section>
    <section id="h-new"></section><div class="h-two"><section id="h-miss"></section><section id="h-val"></section></div><section id="h-film"></section></div>`;
  const here = () => $("#hh") && v.contains($("#hh"));
  const safe = (p) => p.catch(() => null);
  const kP = safe(api("/api/komga/home")), sP = safe(api("/api/biblio/shelves?source=papier")), rP = safe(api("/api/items?status=active&sort=recent&limit=24")), tP = safe(api("/api/stats")), vP = safe(api("/api/videotheque?source=mix"));
  const [K, sh, recent] = await Promise.all([kP, sP, rP]); if (!here()) return;
  hero(K, recent, sh);
  newest(recent);
  missing(sh);
  tP.then((t) => here() && t && value(t));
  vP.then((d) => here() && d && films(d));
}

// ------------------------------------------------------------ en tête : la lecture en cours
function hero(K, recent, sh) {
  const el = $("#hh"); el.classList.remove("skel");
  const cur = (K?.in_progress || []).slice(0, 6);
  if (!cur.length) {
    const cov = (recent?.items || []).filter((i) => coverSrc(i)).slice(0, 7), n = (sh?.shelves || []).reduce((t, s) => t + s.groups.reduce((a, g) => a + g.qty, 0), 0);
    el.classList.add("plain");
    el.innerHTML = `<div class="hh-tx"><h1>${n ? `${greet()}. ${pl(n, "objet")} sur tes étagères.` : `${greet()}. Tes étagères t'attendent.`}</h1>
        <p>${n ? "Reprends où tu en étais, ou ajoute ce que tu viens de trouver." : "Scanne le code-barres d'un livre, d'un film ou d'un jeu : la fiche, la jaquette et la valeur se remplissent toutes seules."}</p>
        <div class="hh-act"><a class="btn primary lg" href="#/scan">${ic("scan")} Scanner un objet</a>${n ? `<a class="btn lg" href="#/biblio">Voir la collection</a>` : ""}</div></div>
      <div class="hh-fan">${cov.map((i, k) => `<a href="#/item/${i.id}" class="${shapeFor(i.category)}" style="--k:${k - (cov.length - 1) / 2}">${imgOr(coverSrc(i), i.title)}</a>`).join("")}</div>`;
    return;
  }
  const show = (k) => {
    const b = cur[k];
    const h = new Date().getHours(); el.classList.toggle("soir", h >= 18 || h < 7);
    el.innerHTML = `<div class="hh-amb" style="background-image:url('${esc(b.thumb)}')"></div><i class="hh-lamp"></i><i class="hh-wood"></i>
      <a class="hh-cv" href="#/lire/${b.id}" aria-label="Reprendre ${esc(b.series_title)}">${imgOr(b.thumb, b.series_title || b.title)}</a>
      <div class="hh-tx"><p class="hh-k">${greet()}, tu en étais là</p><h1>${esc(b.series_title || b.title)}</h1>
        <p>Tome ${esc(b.number || "?")}, page ${b.page} sur ${b.pages}</p>
        <div class="hh-bar"><i style="width:${Math.max(2, b.progress)}%"></i></div>
        <div class="hh-act"><a class="btn primary lg" href="#/lire/${b.id}">${ic("play")} Reprendre</a><a class="btn lg" href="#/kserie/${b.series_id}">La série</a><button class="btn lg sq" id="hh-m" aria-label="Gérer cette lecture" title="Gérer cette lecture">${ic("more")}</button></div></div>
      ${cur.length > 1 ? `<div class="hh-more" role="tablist" aria-label="Lectures en cours">${cur.map((x, i) => `<button role="tab" aria-selected="${i === k}" class="${i === k ? "on" : ""}" data-k="${i}" title="${esc(x.series_title)} — tome ${esc(x.number)}">${imgOr(x.thumb, x.series_title)}<i style="width:${x.progress}%"></i></button>`).join("")}</div>` : ""}`;
    ambient(el, b.thumb);
    $("#hh-m", el).onclick = (e) => readMenu(e.currentTarget, b, async () => { const r = await api("/api/komga/home").catch(() => null); if (r && $("#hh") === el) hero(r, recent, sh); });
    $$(".hh-more button", el).forEach((bt) => (bt.onclick = () => { show(+bt.dataset.k); const cv = $(".hh-cv", el); if (document.documentElement.dataset.motion === "full") cv.animate([{ transform: "perspective(900px) translateX(34px) rotateY(-32deg)", opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" }); $(`.hh-more button[data-k="${bt.dataset.k}"]`, el).focus({ preventScroll: true }); }));
  };
  show(0);
}

const head = (t, link = "") => `<div class="h-head"><h2>${t}</h2>${link}</div>`;

// ------------------------------------------------------------ derniers arrivés, sur une vraie étagère
function newest(recent) {
  const el = $("#h-new"), its = recent?.items || []; if (!its.length) return;
  const g = its.map((i) => ({ key: `item-${i.id}`, category: i.category, title: i.title, subtitle: i.volume ? `Tome ${i.volume}` : i.subtitle || i.platform || "", cover: coverSrc(i), count: 1, qty: i.quantity || 1, item_id: i.id, platform: i.platform, value: i.estimated_value }));
  el.innerHTML = `${head("Derniers arrivés", `<a href="#/biblio">Toute la collection</a>`)}<div class="shelf flush"><div class="shelf-row">${g.map((x, i) => bookHTML(x, i)).join("")}</div><div class="wood"></div></div>`;
  el.onclick = (e) => { const b = e.target.closest(".book"); if (b) pickBook(b, g.find((x) => x.key === b.dataset.key)); };
}

// ------------------------------------------------------------ séries à compléter
function missing(sh) {
  const el = $("#h-miss"); if (!sh) return;
  const gs = sh.shelves.flatMap((s) => s.groups).filter((g) => g.missing && g.count > 1 && !(g.komga && g.komga.books > 150)).sort((a, b) => a.missing - b.missing || b.count - a.count);
  if (!gs.length) { el.remove(); return; }
  el.innerHTML = `${head("Presque complètes", `<a href="#/envies">Mes envies</a>`)}<div class="h-list">${gs.slice(0, 5).map((g) => { const tot = g.total || g.count + g.missing; return `<a class="h-serie" href="#/serie/${g.category}/${encodeURIComponent(g.key)}"><span class="cv">${imgOr(g.cover, g.title)}</span>
      <span class="tx"><b>${esc(g.title)}</b><span class="pbar"><i style="width:${(g.count / tot) * 100}%"></i></span><small>${g.count} sur ${tot}</small></span><em>${g.missing}<small>${g.missing > 1 ? "manquants" : "manquant"}</small></em></a>`; }).join("")}</div>`;
}

// ------------------------------------------------------------ valeur
function value(t) {
  const el = $("#h-val"); if (!t.refs) { el.remove(); return; }
  const h = t.history || [], cut = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), base = h.find((x) => x.day >= cut), d = base ? t.value - base.total_value : 0;
  const top = t.top.slice(0, 3);
  el.innerHTML = `${head("Ce que ça vaut", `<a href="#/stats">Détail</a>`)}<div class="h-card"><div class="h-sum"><b class="num">${eur(t.value, true)}</b>${h.length > 2 && Math.abs(d) >= 1 ? `<span class="${d >= 0 ? "pos" : "neg"}">${d >= 0 ? "+" : "−"}${eur(Math.abs(d), true)} en 30 jours</span>` : `<span class="muted">${pl(t.qty, "objet")}</span>`}</div>
    ${h.length > 2 ? chartSVG(h.map((x) => x.total_value), 84) : ""}
    <div class="h-top">${top.map((i) => `<a href="#/item/${i.id}"><span class="cv">${imgOr(coverSrc(i), i.title)}</span><b>${esc(i.title)}</b><span class="val">${eur(i.estimated_value)}</span></a>`).join("")}</div></div>`;
}

// ------------------------------------------------------------ que regarder ce soir ?
function films(d) {
  const el = $("#h-film"), all = d.items.filter((g) => g.kind !== "serie" && !g.plex?.viewed && (g.plex || g.physical.length || g.digital.length));
  if (all.length < 3) { el.remove(); return; }
  const draw = () => {
    const pick = [...all].sort(() => Math.random() - 0.5).sort((a, b) => !!b.poster - !!a.poster).slice(0, 8);
    el.innerHTML = `${head("Ce soir, on regarde quoi ?", `<button class="btn sm" id="hf">${ic("shuffle")} Autres idées</button>`)}<div class="h-films">${pick.map((g) => `<a href="#/video/${encodeURIComponent(g.title)}"><span class="po">${imgOr(g.poster, g.title)}</span><b>${esc(g.title)}</b><small>${esc([g.year, g.plex ? "Plex" : g.physical[0]?.support || "Numérique"].filter(Boolean).join(", "))}</small></a>`).join("")}</div>`;
    $("#hf").onclick = draw;
  };
  draw();
}
