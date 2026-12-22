// « Mes lectures » : pages lues, temps, séries terminées, que lire ensuite
import { $, $$, api, esc, ic, view, imgOr } from "./core.js";

const iso = (d) => d.toLocaleDateString("sv");
export const dur = (s) => (s < 60 ? "moins d'une minute" : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")}`);
const pl = (n, w) => `${n.toLocaleString("fr-FR")} ${w}${n > 1 ? "s" : ""}`;
export const nextBook = (b) => `<div class="book" tabindex="0" role="button" data-go="#/lire/${b.id}"><div class="bc">${imgOr(b.thumb, b.title)}</div><div class="cap"><b>${esc(b.series_title || b.title)}</b><span>Tome ${esc(b.number || "?")}</span></div></div>`;
const newSerie = (s) => `<div class="book" tabindex="0" role="button" data-go="#/kserie/${s.id}"><div class="bc">${imgOr(s.thumb, s.title)}</div><div class="cap"><b>${esc(s.title)}</b><span>${esc(s.why)}</span></div></div>`;
export const shelfHTML = (t, inner) => `<section class="shelf"><div class="shelf-head"><h2>${t}</h2></div><div class="shelf-row">${inner}</div><div class="wood"></div></section>`;

function series(days, mode) {
  const by = new Map(days.map((d) => [d.day, d])), out = [], now = new Date();
  if (mode === "j") for (let i = 29; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); const r = by.get(iso(d)) || {}; out.push({ l: d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }), t: i % 7 === 1 || i === 29 ? d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : "", p: r.pages || 0, s: r.seconds || 0 }); }
  else for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1), k = iso(d).slice(0, 7), r = days.filter((x) => x.day.startsWith(k)); out.push({ l: d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }), t: d.toLocaleDateString("fr-FR", { month: "short" }), p: r.reduce((n, x) => n + x.pages, 0), s: r.reduce((n, x) => n + x.seconds, 0) }); }
  return out;
}
const streak = (days) => { const on = new Set(days.filter((d) => d.pages > 0).map((d) => d.day)), d = new Date(); let n = 0; if (!on.has(iso(d))) d.setDate(d.getDate() - 1); while (on.has(iso(d))) { n++; d.setDate(d.getDate() - 1); } return n; };

export async function viewBilan() {
  const v = view(); v.innerHTML = `<div class="spinner"></div>`;
  const d = await api("/api/reading-stats"), L = d.library || {}, now = new Date(); let mode = "j", tab = false;
  const lim = new Date(now); lim.setDate(lim.getDate() - 29); const m = d.days.filter((x) => x.day >= iso(lim)), pages = m.reduce((n, x) => n + x.pages, 0), secs = m.reduce((n, x) => n + x.seconds, 0), fin = m.reduce((n, x) => n + x.finished, 0), sk = streak(d.days);
  const kpi = (b, l) => `<div><b>${b}</b><span>${l}</span></div>`;
  v.innerHTML = `<div class="page-head"><div><h1>Mes lectures</h1><div class="sub">Ce que tu lis dans CollecMaison</div></div><a class="btn" href="#/telecharges">${ic("download")} Sur cet appareil</a></div>
    <div class="bl-k">${kpi(pages.toLocaleString("fr-FR"), "pages en 30 jours")}${kpi(secs ? dur(secs) : "0 min", "de lecture en 30 jours")}${kpi(fin, `tome${fin > 1 ? "s" : ""} fini${fin > 1 ? "s" : ""} en 30 jours`)}${kpi(sk, `jour${sk > 1 ? "s" : ""} de suite`)}</div>
    <div class="panel bl-c"><div class="row"><h3 class="grow">Pages lues</h3><div class="seg" id="bl-m"><button data-m="j" class="on">30 jours</button><button data-m="m">12 mois</button></div></div><div id="bl-g"></div>
      <div class="row bl-f"><span class="muted grow">${d.since ? `Compté depuis le ${new Date(`${d.since}T12:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}` : "Le compteur démarre à ta prochaine lecture"}</span><button class="btn sm" id="bl-t">Voir les chiffres</button></div></div>
    ${L.series ? `<div class="panel"><h3>Dans ta bibliothèque Komga</h3><p class="bl-p"><b>${pl(L.read, "tome")}</b> lu${L.read > 1 ? "s" : ""} sur ${L.books.toLocaleString("fr-FR")}. <b>${pl(L.finished, "série")}</b> terminée${L.finished > 1 ? "s" : ""}, ${L.started.toLocaleString("fr-FR")} en cours.</p>${L.finished_list.length ? `<div class="bl-fin">${L.finished_list.map((s) => `<a href="#/kserie/${s.id}" title="${esc(s.title)}"><img src="${esc(s.thumb)}" loading="lazy" alt=""><span>${esc(s.title)}</span></a>`).join("")}</div>` : ""}</div>` : ""}
    ${d.top.length ? `<div class="panel"><h3>Tes séries des 3 derniers mois</h3><div class="bl-top">${d.top.map((t) => `<a href="#/kserie/${esc(t.series_id)}"><b>${esc(t.series)}</b><i><u style="width:${(t.pages / d.top[0].pages) * 100}%"></u></i><span>${pl(t.pages, "page")}${t.seconds >= 60 ? `, ${dur(t.seconds)}` : ""}</span></a>`).join("")}</div></div>` : ""}
    ${d.next.length ? shelfHTML("Que lire ensuite", d.next.map(nextBook).join("")) : ""}${d.discover.length ? shelfHTML("Dans le même esprit", d.discover.map(newSerie).join("")) : ""}`;
  const graph = () => {
    const D = series(d.days, mode), max = Math.max(...D.map((x) => x.p)), step = max <= 10 ? 5 : [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((x) => max / x <= 3) || 10000, top = Math.max(step, Math.ceil(max / step) * step), box = $("#bl-g", v);
    if (tab) { box.innerHTML = `<div class="tbl-wrap"><table class="data bl-tb"><thead><tr><th>${mode === "j" ? "Jour" : "Mois"}</th><th>Pages</th><th>Temps</th></tr></thead><tbody>${D.filter((x) => x.p || x.s).reverse().map((x) => `<tr><td>${esc(x.l)}</td><td>${x.p}</td><td>${x.s ? dur(x.s) : ""}</td></tr>`).join("") || `<tr><td colspan="3">Rien sur cette période</td></tr>`}</tbody></table></div>`; return; }
    const g = []; for (let y = 0; y <= top; y += step) g.push(`<i style="bottom:${(y / top) * 100}%"><em>${y.toLocaleString("fr-FR")}</em></i>`);
    box.innerHTML = `<div class="bl-gr" role="img" aria-label="Pages lues, ${mode === "j" ? "30 derniers jours" : "12 derniers mois"}. Maximum ${max}.">${g.join("")}<div class="bl-bs">${D.map((x, i) => `<div data-i="${i}" tabindex="0" aria-label="${esc(x.l)} : ${pl(x.p, "page")}"><u style="height:${(x.p / top) * 100}%"></u><small>${esc(x.t)}</small></div>`).join("")}</div><div class="bl-tip" hidden></div></div>`;
    const tip = $(".bl-tip", box), bs = $(".bl-bs", box), show = (el) => { if (!el) return (tip.hidden = true); const x = D[+el.dataset.i]; tip.hidden = false; tip.innerHTML = `<b>${pl(x.p, "page")}</b>${x.s ? `<span>${dur(x.s)}</span>` : ""}<span>${esc(x.l)}</span>`; const w = bs.clientWidth, c = bs.offsetLeft + el.offsetLeft + el.offsetWidth / 2; tip.style.left = `${Math.max(tip.offsetWidth / 2, Math.min(bs.offsetLeft + w - tip.offsetWidth / 2, c))}px`; };
    bs.onpointermove = bs.onpointerdown = (e) => show(e.target.closest("[data-i]")); bs.onpointerleave = () => show(null); bs.addEventListener("focusin", (e) => show(e.target.closest("[data-i]"))); bs.addEventListener("focusout", () => show(null));
  };
  graph();
  $("#bl-m", v).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; mode = b.dataset.m; $$("#bl-m button", v).forEach((x) => x.classList.toggle("on", x === b)); graph(); };
  $("#bl-t", v).onclick = (e) => { tab = !tab; e.target.textContent = tab ? "Voir le graphique" : "Voir les chiffres"; graph(); };
  $$("[data-go]", v).forEach((el) => (el.onclick = () => (location.hash = el.dataset.go)));
}
