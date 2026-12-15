"""Enrichissement des fiches : résumé, genres, pages, durée, titres, pièces LEGO, joueurs… et grande image.
Ne remplace jamais ce que l'utilisateur a saisi : on ne complète que les champs vides."""
import html
import re
import xml.etree.ElementTree as ET

from . import series
from .config import get as cfg
from .providers import client, clean_title, gbooks, itunes_movie, omdb, genres_fr, manga_info, series_name, _sudoc, isbn_variants


def _strip(t):
    t = re.sub(r"<br\s*/?>", "\n", t or "")
    return html.unescape(re.sub(r"<[^>]+>", "", t)).strip()


async def _books(c, it):
    out, extra = {}, {}
    isbn = re.sub(r"[^\dX]", "", (it.get("barcode") or "").upper())
    q = f"isbn:{isbn}" if len(isbn) in (10, 13) else f"intitle:{clean_title(it.get('title', ''))}" + (f"+inauthor:{it['subtitle']}" if it.get("subtitle") else "")
    try:
        r = await gbooks(c, {"q": q, "maxResults": 1})
        items = r.json().get("items") or []
        if items:
            v = items[0]["volumeInfo"]
            extra["summary"] = _strip(v.get("description", ""))
            extra["pages"] = v.get("pageCount") or ""
            extra["genres"] = ", ".join(v.get("categories", []))
            extra["language"] = {"fr": "Français", "en": "Anglais", "ja": "Japonais"}.get(v.get("language", ""), "")
            out["publisher"] = v.get("publisher", "")
            out["subtitle"] = ", ".join(v.get("authors", []))
            out["year"] = (v.get("publishedDate") or "")[:4]
            img = (v.get("imageLinks") or {})
            big = img.get("extraLarge") or img.get("large") or img.get("medium") or img.get("thumbnail")
            if big:
                out["cover_url"] = big.replace("http://", "https://").replace("&edge=curl", "")
            if not isbn:
                ids = {i["type"]: i["identifier"] for i in v.get("industryIdentifiers", [])}
                isbn = ids.get("ISBN_13", "")
    except Exception:
        pass
    if isbn:
        try:  # couverture haute définition d'Open Library si elle existe
            r = await c.get(f"https://covers.openlibrary.org/b/isbn/{isbn}-L.jpg", params={"default": "false"})
            if r.status_code == 200 and len(r.content) > 2000:
                out["cover_url"] = f"https://covers.openlibrary.org/b/isbn/{isbn}-L.jpg"
        except Exception:
            pass
        try:
            r = await c.get(f"https://openlibrary.org/isbn/{isbn}.json")
            if r.status_code == 200:
                d = r.json()
                extra.setdefault("pages", d.get("number_of_pages") or "")
                if not extra.get("summary"):
                    desc = d.get("description")
                    extra["summary"] = desc.get("value", "") if isinstance(desc, dict) else (desc or "")
        except Exception:
            pass
    if len(isbn) in (10, 13):  # SUDOC : série, tome, collection, prix éditeur (livres français)
        try:
            sd = await _sudoc(c, list(isbn_variants(isbn)))
            if sd:
                for k, v in (sd.get("extra") or {}).items():
                    if v and not extra.get(k):
                        extra[k] = v
                for k in ("publisher", "year", "volume"):
                    if sd.get(k) and not out.get(k):
                        out[k] = sd[k]
        except Exception:
            pass
    if it.get("category") == "manga":  # fiche de la série : genres, statut, nb de tomes, note, résumé
        try:
            mi = await manga_info(c, (it.get("extra") or {}).get("series") or extra.get("series") or series_name(it.get("title", "")))
            if mi:
                if not extra.get("summary"):
                    extra["summary"] = mi.get("summary") or mi.get("summary_en", "")
                for k in ("genres", "status", "volumes_total", "score", "original_title", "series"):
                    if mi.get(k) and not extra.get(k):
                        extra[k] = str(mi[k])
                if not out.get("cover_url") and mi.get("cover"):
                    out["cover_url"] = mi["cover"]
        except Exception:
            pass
    return out, extra


async def _music(c, it):
    out, extra = {}, {}
    tok = cfg("DISCOGS_TOKEN")
    if it.get("source") == "discogs" and str(it.get("ref_external", "")).isdigit() and tok:
        try:
            r = await c.get(f"https://api.discogs.com/releases/{it['ref_external']}", headers={"Authorization": f"Discogs token={tok}"})
            d = r.json()
            extra["genres"] = ", ".join((d.get("genres") or []) + (d.get("styles") or []))
            extra["tracklist"] = "\n".join(f"{t.get('position', '')}. {t.get('title', '')}" + (f" ({t['duration']})" if t.get("duration") else "")
                                           for t in d.get("tracklist", []) if t.get("type_") != "heading")
            extra["country"] = d.get("country", "")
            extra["summary"] = _strip(d.get("notes", ""))[:2000]
            labels = d.get("labels") or []
            if labels:
                out["number"] = labels[0].get("catno", "")
            imgs = d.get("images") or []
            if imgs:
                out["cover_url"] = imgs[0].get("uri") or imgs[0].get("resource_url", "")
            out["year"] = str(d.get("year") or "")
        except Exception:
            pass
    elif it.get("source") == "musicbrainz" and it.get("ref_external"):
        try:
            r = await c.get(f"https://musicbrainz.org/ws/2/release/{it['ref_external']}", params={"inc": "recordings+genres", "fmt": "json"})
            d = r.json()
            tracks = []
            for m in d.get("media", []):
                for t in m.get("tracks", []):
                    ms = t.get("length") or 0
                    tracks.append(f"{t.get('number', '')}. {t.get('title', '')}" + (f" ({ms // 60000}:{(ms // 1000) % 60:02d})" if ms else ""))
            extra["tracklist"] = "\n".join(tracks)
            extra["country"] = d.get("country", "")
            extra["genres"] = ", ".join(g["name"] for g in d.get("genres", []))
        except Exception:
            pass
    return out, extra


async def _film(c, it):
    ex0 = it.get("extra") or {}
    if series.is_series(it.get("title", ""), ex0):  # séries : identification recoupée (TVMaze, TMDB, iTunes), affiche de la bonne saison
        r = await series.identify(c, it.get("title", ""), it.get("year", ""), ex0.get("imdb_id", ""), ex0.get("tmdb_id", ""), ex0.get("season"))
        if r:
            out = {"cover_url": r.get("cover_url", ""), "year": r.get("year", ""), "subtitle": r.get("creators") or r.get("network", "")}
            extra = series.to_extra(r)
            return await _film_notes(c, it, out, extra, "serie")
    out, extra = await _film_tmdb(c, it)
    if not out.get("cover_url") or not extra.get("summary"):  # sans clé TMDB (ou rien trouvé) : iTunes Store, gratuit
        try:
            f = await itunes_movie(c, it.get("title", ""), it.get("year", ""))
            if f:
                out.setdefault("cover_url", f["cover_url"])
                out.setdefault("year", f["year"])
                if f["director"] and not out.get("subtitle"):
                    out["subtitle"] = f["director"]
                for k, v in (("summary", f["summary"]), ("genres", f["genres"]), ("duration", f["duration"]), ("store_url", f["store_url"])):
                    if v and not extra.get(k):
                        extra[k] = v
        except Exception:
            pass
    return await _film_notes(c, it, out, extra, "film")


async def _film_notes(c, it, out, extra, kind):
    try:  # notes IMDb / Metacritic / Rotten Tomatoes + genres
        o = await omdb(c, series.parse(it.get("title", ""))["name"] if kind == "serie" else it.get("title", ""), out.get("year") or it.get("year", ""), extra.get("imdb_id") or (it.get("extra") or {}).get("imdb_id", ""),
                       kind)
        if o and not o.get("_error"):
            for k in ("imdb_id", "imdb_rating", "imdb_votes", "metascore", "rt_rating", "rated", "awards", "writer", "country", "language"):
                if o.get(k) and not (k in ("imdb_id", "language") and extra.get(k)):  # un identifiant déjà recoupé ne se remplace pas
                    extra[k] = o[k]
            if o.get("genres_en"):
                extra["genres"] = ", ".join(dict.fromkeys([g for g in (extra.get("genres") or "").split(", ") if g] + genres_fr(o["genres_en"]).split(", ")))
            if o.get("actors") and not extra.get("actors"):
                extra["actors"] = o["actors"]
            if o.get("runtime") and not extra.get("duration"):
                extra["duration"] = o["runtime"]
            if o.get("director") and not out.get("subtitle"):
                out["subtitle"] = o["director"]
            if o.get("plot_en") and not extra.get("summary"):
                extra["summary"] = o["plot_en"]
    except Exception:
        pass
    if extra.get("genres"):
        extra["genres"] = genres_fr(extra["genres"])
    return out, extra


async def _film_tmdb(c, it):
    out, extra = {}, {}
    key = cfg("TMDB_API_KEY")
    if not key:
        return out, extra
    try:
        tid = (it.get("extra") or {}).get("tmdb_id")
        kind = "tv" if (it.get("extra") or {}).get("media_type") == "tv" else "movie"
        if not tid:
            r = await c.get("https://api.themoviedb.org/3/search/multi", params={"api_key": key, "query": clean_title(it["title"]), "language": "fr-FR"})
            res = [x for x in r.json().get("results") or [] if x.get("media_type") in ("movie", "tv")]
            if not res:
                return out, extra
            tid, kind = res[0]["id"], res[0]["media_type"]
        r = await c.get(f"https://api.themoviedb.org/3/{kind}/{tid}", params={"api_key": key, "language": "fr-FR", "append_to_response": "credits,external_ids"})
        d = r.json()
        extra["tmdb_id"] = tid
        extra["media_type"] = kind
        if (d.get("external_ids") or {}).get("imdb_id") or d.get("imdb_id"):
            extra["imdb_id"] = d.get("imdb_id") or d["external_ids"]["imdb_id"]
        if d.get("vote_average"):
            extra["tmdb_rating"] = f"{d['vote_average']:.1f}"
        extra["summary"] = d.get("overview", "")
        extra["genres"] = ", ".join(g["name"] for g in d.get("genres", []))
        extra["duration"] = d.get("runtime") or (d.get("episode_run_time") or [""])[0]
        crew = (d.get("credits") or {}).get("crew", [])
        out["subtitle"] = ", ".join(x["name"] for x in crew if x.get("job") == "Director")[:120] or ", ".join(x.get("name", "") for x in d.get("created_by", []))
        extra["actors"] = ", ".join(x["name"] for x in ((d.get("credits") or {}).get("cast") or [])[:6])
        out["year"] = (d.get("release_date") or d.get("first_air_date") or "")[:4]
        if d.get("poster_path"):
            out["cover_url"] = f"https://image.tmdb.org/t/p/w780{d['poster_path']}"
        if d.get("backdrop_path"):
            extra["backdrop"] = f"https://image.tmdb.org/t/p/w1280{d['backdrop_path']}"
    except Exception:
        pass
    return out, extra


async def _lego(c, it):
    out, extra = {}, {}
    key = cfg("REBRICKABLE_API_KEY")
    num = re.sub(r"[^\d-]", "", it.get("number") or "") or (re.search(r"\b(\d{4,6})\b", it.get("title", "")) or [None, ""])[1]
    if not key or not num:
        return out, extra
    if "-" not in num:
        num += "-1"
    h = {"Authorization": f"key {key}"}
    try:
        r = await c.get(f"https://rebrickable.com/api/v3/lego/sets/{num}/", headers=h)
        if r.status_code == 200:
            d = r.json()
            out["number"] = num.split("-")[0]
            out["year"] = str(d.get("year") or "")
            extra["pieces"] = d.get("num_parts") or ""
            if d.get("set_img_url"):
                out["cover_url"] = d["set_img_url"]
            if not it.get("title") or it["title"].isdigit():
                out["title"] = d.get("name", "")
            extra["name_en"] = d.get("name", "")
            if d.get("theme_id"):
                t = await c.get(f"https://rebrickable.com/api/v3/lego/themes/{d['theme_id']}/", headers=h)
                if t.status_code == 200:
                    out["subtitle"] = t.json().get("name", "")
            m = await c.get(f"https://rebrickable.com/api/v3/lego/sets/{num}/minifigs/", headers=h)
            if m.status_code == 200:
                extra["minifigs"] = m.json().get("count", "")
    except Exception:
        pass
    return out, extra


async def _boardgame(c, it):
    out, extra = {}, {}
    tok = cfg("BGG_TOKEN")
    h = {"Authorization": f"Bearer {tok}"} if tok else {}
    try:
        r = await c.get("https://boardgamegeek.com/xmlapi2/search", params={"query": clean_title(it["title"]), "type": "boardgame"}, headers=h)
        root = ET.fromstring(r.text)
        first = root.find("item")
        if first is None:
            return out, extra
        r = await c.get("https://boardgamegeek.com/xmlapi2/thing", params={"id": first.get("id"), "stats": 1}, headers=h)
        th = ET.fromstring(r.text).find("item")
        val = lambda tag: (th.find(tag).get("value") if th.find(tag) is not None else "")
        mn, mx = val("minplayers"), val("maxplayers")
        extra["players"] = f"{mn}-{mx}" if mn and mx and mn != mx else mn
        extra["playtime"] = val("playingtime")
        extra["age"] = f"{val('minage')}+" if val("minage") else ""
        out["year"] = val("yearpublished")
        extra["designers"] = ", ".join(l.get("value") for l in th.findall("link[@type='boardgamedesigner']")[:3])
        pubs = [l.get("value") for l in th.findall("link[@type='boardgamepublisher']")]
        out["subtitle"] = next((p for p in pubs if any(k in p for k in ("Asmodee", "Iello", "Gigamic", "Repos", "Days of Wonder", "Matagot", "Libellud"))), pubs[0] if pubs else "")
        extra["genres"] = ", ".join(l.get("value") for l in th.findall("link[@type='boardgamecategory']")[:5])
        extra["summary"] = _strip((th.findtext("description") or ""))[:2500]
        img = th.findtext("image")
        if img:
            out["cover_url"] = img
        extra["bgg_id"] = first.get("id")
    except Exception:
        pass
    return out, extra


HANDLERS = {"livre": _books, "manga": _books, "bd": _books, "livre_enfant": _books, "livre_bebe": _books, "cd": _music, "vinyle": _music, "film": _film,
            "lego": _lego, "jeu_societe": _boardgame}


async def _generic(c, it):
    """Pour tous les objets : recherche web du code-barres (ou du nom) puis lecture de la fiche d'un magasin."""
    from .providers import web_identify
    q = it.get("barcode") or " ".join(x for x in [it.get("title"), it.get("subtitle"), it.get("platform"), it.get("number")] if x)
    if not q:
        return {}, {}
    r = await web_identify(c, q)
    if not r:
        return {}, {}
    cols = {k: r[k] for k in ("cover_url", "subtitle") if r.get(k)}
    ext = {k: v for k, v in (r.get("extra") or {}).items() if k != "web_titles"}
    return cols, ext


async def enrich(it: dict, force_cover=False):
    """Renvoie (colonnes à mettre à jour, extra fusionné). Source spécialisée d'abord, puis le web pour compléter."""
    h = HANDLERS.get(it.get("category"))
    extra = dict(it.get("extra") or {})
    if it.get("category") == "carte":
        return {}, extra
    async with client() as c:
        cols, ext = (await h(c, it)) if h else ({}, {})
        have_cover = cols.get("cover_url") or (it.get("cover_url") and not force_cover)
        have_text = ext.get("summary") or extra.get("summary")
        if not have_cover or not have_text:
            try:
                gcols, gext = await _generic(c, it)
                for k, v in gcols.items():
                    cols.setdefault(k, v)
                for k, v in gext.items():
                    if v and not ext.get(k):
                        ext[k] = v
            except Exception:
                pass
    upd = {}
    for k, v in cols.items():
        if v in (None, ""):
            continue
        if k == "cover_url":
            if force_cover or not it.get("cover_url") or "thumbnail" in it.get("cover_url", "") or "zoom=1" in it.get("cover_url", ""):
                upd[k] = v
        elif not it.get(k):
            upd[k] = v
    for k, v in ext.items():
        if v not in (None, "") and (not extra.get(k) or k in ("match_confidence", "match_source", "season", "media_type", "kind")):
            extra[k] = v
    return upd, extra
