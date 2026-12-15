// CollecMaison — point d'entrée et navigation
import { $, $$, S, api, closeSheet, ic, view, esc, openPhoneSheet, countUp } from "./core.js";
import { viewLibrary, invalidateLibrary, closePick } from "./library.js";
import { viewItem, openItemSheet } from "./item.js";
import { viewScan, stopCamera } from "./scan.js";
import { viewLecture, viewSerie } from "./reading.js";
import { viewReader, leaveReader } from "./reader.js";
import { viewStats, viewWishlist, viewSettings, viewHistory } from "./pages.js";
import { viewVideo } from "./video.js";
import { viewQuality } from "./quality.js";

const NAV = [["biblio", "library", "Bibliothèque"], ["lecture", "read", "Lecture"], ["video", "film", "Vidéos"], ["scan", "scan", "Scanner"], ["envies", "star", "Envies"], ["stats", "chart", "Valeur"]];

function buildChrome() {
  $(".nav").innerHTML = NAV.map(([k, i, l]) => k === "scan"
    ? `<a href="#/scan" data-v="scan" class="scan"><span class="bubble">${ic(i)}</span><span class="lb">${l}</span></a>`
    : `<a href="#/${k}" data-v="${k}">${ic(i)}<span class="lb">${l}</span></a>`).join("");
  $("#btn-set").innerHTML = ic("gear", 'style="width:19px;height:19px;stroke:currentColor;fill:none;stroke-width:1.7"');
  $("#btn-add").innerHTML = ic("plus", 'style="width:20px;height:20px;stroke:currentColor;fill:none;stroke-width:2"');
  $("#btn-phone").innerHTML = ic("phone", 'style="width:19px;height:19px;stroke:currentColor;fill:none;stroke-width:1.7"');
  $("#btn-phone").onclick = openPhoneSheet;
  // version de l'image Docker + date de construction, visibles en permanence
  const vs = `v${S.meta.version_short || S.meta.version}`, vd = S.meta.build_date ? ` · ${S.meta.build_date}` : "";
  const ver = vs + vd;
  $(".brand").insertAdjacentHTML("beforeend", `<span class="ver" title="Version installée sur ton serveur : ${esc(ver)}">${esc(vs)}<span class="vd">${esc(vd)}</span></span>`);
  document.title = `CollecMaison ${ver}`;
  $("#btn-add").onclick = () => openItemSheet({ category: "livre", condition: "bon" });
}

async function route() {
  await routeInner();
  // entrée de page douce + chiffres qui « montent »
  const v = $("#view"); if (!v) return;
  v.classList.remove("pg-in");
  if (location.hash.startsWith("#/lire")) return;   // la liseuse est en plein écran : pas d'animation de page void v.offsetWidth; v.classList.add("pg-in");
  setTimeout(() => countUp(v), 60);
}
async function routeInner() {
  const [, v, a, b] = (location.hash || "#/biblio").split("/");
  if (v !== "scan") await stopCamera();
  if (v !== "lire") { leaveReader(); document.body.classList.remove("reading"); }
  closeSheet(true); closePick();
  const tab = { item: "biblio", serie: "biblio", kserie: "lecture", lire: "lecture", historique: "scan" }[v] || v;
  $$(".nav a").forEach((x) => x.classList.toggle("active", x.dataset.v === tab));
  scrollTo(0, 0);
  try {
    if (v === "scan") return await viewScan();
    if (v === "lecture") return await viewLecture();
    if (v === "video") return await viewVideo();
    if (v === "qualite") return await viewQuality();
    if (v === "lire" && a) return await viewReader(a);
    if (v === "envies") return await viewWishlist();
    if (v === "stats") return await viewStats();
    if (v === "reglages") return await viewSettings();
    if (v === "historique") return await viewHistory();
    if (v === "item" && a) return await viewItem(a);
    if (v === "serie" && a) return await viewSerie("papier", a, b || "");
    if (v === "kserie" && a) return await viewSerie("komga", a);
    return await viewLibrary();
  } catch (e) { view().innerHTML = `<div class="empty"><div class="e">⚠️</div><h3>Oups</h3>${esc(e.message)}</div>`; }
}

(async function init() {
  S.meta = await api("/api/meta");
  buildChrome();
  addEventListener("hashchange", route);
  addEventListener("cm:changed", invalidateLibrary);
  route();
  // nouvelle version publiée sur GitHub mais pas encore installée sur le serveur ?
  setTimeout(async () => {
    try {
      const u = await api("/api/update-check");
      if (u.update) { S.update = u; $("#btn-set").insertAdjacentHTML("beforeend", '<span style="position:absolute;top:6px;right:6px;width:9px;height:9px;border-radius:50%;background:var(--red)"></span>'); $("#btn-set").style.position = "relative"; }
    } catch (e) {}
  }, 2500);
  if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});
})();
