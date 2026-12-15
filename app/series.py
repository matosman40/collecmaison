"""Identification fiable des séries TV (jaquettes, résumés, notes, saisons).

Une série mal reconnue donne une mauvaise jaquette : on recoupe donc plusieurs sources gratuites et on ne retient un
résultat que s'il ressemble vraiment (titre + année + type), avec un score de confiance affiché à l'utilisateur.

Démarche :
  1. nettoyer le titre (« Breaking Bad - Saison 2 - Coffret DVD » → « Breaking Bad », saison 2) ;
  2. partir d'un identifiant sûr quand il existe (IMDb / TMDB, fournis par Plex ou une identification précédente) ;
  3. sinon interroger TVMaze (sans clé), TMDB (si clé) et l'iTunes Store (affiches « Saison N » d'Apple TV) ;
  4. noter chaque candidat (similarité du titre, année de première diffusion, type série) et garder le meilleur ;
  5. si deux sources donnent le même identifiant IMDb, la confiance monte ; sinon elle reste modérée ;
  6. pour un coffret « Saison N », prendre l'affiche de cette saison et pas celle de la série.
"""
import html
import re
import unicodedata

from .config import get as cfg

SEASON_RE = re.compile(r"(?i)(?:\b(?:saison|season|s[ée]rie)\s*0?(\d{1,2})\b|\bs0?(\d{1,2})(?:e\d+)?\b|\b0?(\d{1,2})\s*(?:e|[èe]me|er|re)\s+saison\b)")
CUT_RE = re.compile(r"(?i)[\s:,\-–—(\[]*\b(l'?\s*int[ée]grale|int[ée]grale|saisons?|seasons?|s\d{1,2}|coffret|[ée]pisodes?|complete series|the complete|volume \d+|vol\.? ?\d+|dvd|blu-?ray|4k)\b.*$")


def _fold(t: str) -> str:
    t = unicodedata.normalize("NFKD", (t or "").lower())
    t = "".join(ch for ch in t if not unicodedata.combining(ch))
    t = re.sub(r"\b(the|le|la|les|l|un|une|a|an)\b", " ", t)
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


def parse(title: str) -> dict:
    """Nom propre de la série, numéro de saison éventuel, coffret intégral ?"""
    t = title or ""
    m = SEASON_RE.search(t)
    season = next((int(g) for g in (m.groups() if m else ()) if g), None)
    box = bool(re.search(r"(?i)int[ée]grale|complete series|the complete|toutes les saisons", t))
    name = CUT_RE.sub("", t).strip(" -–—:,([") or t
    year = re.search(r"\b(19[5-9]\d|20[0-4]\d)\b", t)
    return {"name": name, "season": season, "boxset": box, "year": year.group(1) if year else ""}


def is_series(title: str, extra: dict | None = None) -> bool:
    x = extra or {}
    if str(x.get("kind", "")).startswith(("Série", "Saison")) or x.get("media_type") == "tv":
        return True
    return bool(re.search(r"(?i)\b(saisons?|seasons?|s\d{1,2}|int[ée]grale|s[ée]rie|[ée]pisodes?)\b", title or ""))


def _sim(a: str, b: str) -> float:
    fa, fb = _fold(a), _fold(b)
    if not fa or not fb:
        return 0.0
    if fa == fb:
        return 1.0
    sa, sb = set(fa.split()), set(fb.split())
    j = len(sa & sb) / max(1, len(sa | sb))
    if fa in fb or fb in fa:  # « Fargo » dans « Fargo (2014) » : bon signe, mais pas aussi sûr qu'une égalité
        j = max(j, 0.72)
    return j


def _score(name: str, cand_names: list, year: str, cand_year: str) -> float:
    s = max((_sim(name, n) for n in cand_names if n), default=0.0)
    if year and cand_year and year.isdigit() and cand_year.isdigit():
        d = abs(int(year) - int(cand_year))
        s += 0.2 if d == 0 else 0.1 if d <= 1 else -0.15 if d > 3 else 0
    return s


def _plain(t: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", t or "")).strip()


# ------------------------------------------------------------------ TVMaze (gratuit, sans clé)
async def tvmaze(c, name: str, year: str = "", imdb_id: str = ""):
    base = "https://api.tvmaze.com"
    show = None
    try:
        if imdb_id:
            r = await c.get(f"{base}/lookup/shows", params={"imdb": imdb_id}, timeout=12, follow_redirects=True)
            if r.status_code == 200:
                show = r.json()
        sc = 1.0 if show else 0.0
        if not show and name:
            r = await c.get(f"{base}/search/shows", params={"q": name}, timeout=12)
            best = None
            for x in r.json() or []:
                sh = x.get("show") or {}
                s = _score(name, [sh.get("name")], year, (sh.get("premiered") or "")[:4])
                if sh.get("type") in ("Scripted", "Animation", "Documentary", "Reality", "Variety", "Talk Show") or True:
                    if not best or s > best[0]:
                        best = (s, sh)
            if best and best[0] >= 0.6:
                sc, show = min(best[0], 1.0), best[1]
        if not show:
            return None
        r = await c.get(f"{base}/shows/{show['id']}", params=[("embed[]", "seasons"), ("embed[]", "cast")], timeout=12)
        d = r.json()
    except Exception:
        return None
    emb = d.get("_embedded") or {}
    seasons = {}
    for s in emb.get("seasons") or []:
        if s.get("number"):
            seasons[int(s["number"])] = {"cover": (s.get("image") or {}).get("original") or (s.get("image") or {}).get("medium") or "",
                                         "episodes": s.get("episodeOrder") or "", "premiere": s.get("premiereDate") or ""}
    return {
        "source": "tvmaze", "confidence": sc, "name": d.get("name", ""), "year": (d.get("premiered") or "")[:4], "ended": (d.get("ended") or "")[:4],
        "cover_url": (d.get("image") or {}).get("original") or (d.get("image") or {}).get("medium") or "", "summary": _plain(d.get("summary")),
        "genres": d.get("genres") or [], "rating": (d.get("rating") or {}).get("average") or "", "status": d.get("status", ""),
        "network": (d.get("network") or d.get("webChannel") or {}).get("name", ""), "language": d.get("language", ""),
        "imdb_id": (d.get("externals") or {}).get("imdb") or "", "tvmaze_id": d.get("id"), "runtime": d.get("averageRuntime") or d.get("runtime") or "",
        "seasons": seasons, "seasons_total": len(seasons) or "", "episodes_total": sum(int(v["episodes"] or 0) for v in seasons.values()) or "",
        "actors": [((x.get("person") or {}).get("name") or "") for x in (emb.get("cast") or [])[:6]], "official_site": d.get("officialSite") or "",
    }


# ------------------------------------------------------------------ TMDB (si clé) : titres français, affiches par saison
async def tmdb_tv(c, name: str, year: str = "", tmdb_id="", imdb_id: str = ""):
    key = cfg("TMDB_API_KEY")
    if not key:
        return None
    try:
        sc = 1.0
        if not tmdb_id and imdb_id:
            r = await c.get(f"https://api.themoviedb.org/3/find/{imdb_id}", params={"api_key": key, "external_source": "imdb_id", "language": "fr-FR"})
            res = r.json().get("tv_results") or []
            tmdb_id = res[0]["id"] if res else ""
        if not tmdb_id:
            r = await c.get("https://api.themoviedb.org/3/search/tv", params={"api_key": key, "query": name, "language": "fr-FR",
                                                                               **({"first_air_date_year": year} if year else {})})
            best = None
            for x in r.json().get("results") or []:
                s = _score(name, [x.get("name"), x.get("original_name")], year, (x.get("first_air_date") or "")[:4]) + min(0.05, (x.get("popularity") or 0) / 2000)
                if not best or s > best[0]:
                    best = (s, x)
            if not best or best[0] < 0.6:
                return None
            sc, tmdb_id = min(best[0], 1.0), best[1]["id"]
        r = await c.get(f"https://api.themoviedb.org/3/tv/{tmdb_id}", params={"api_key": key, "language": "fr-FR", "append_to_response": "external_ids,credits"})
        d = r.json()
    except Exception:
        return None
    if not d.get("name"):
        return None
    img = lambda p, w="w780": f"https://image.tmdb.org/t/p/{w}{p}" if p else ""
    seasons = {int(s["season_number"]): {"cover": img(s.get("poster_path")), "episodes": s.get("episode_count") or "", "premiere": s.get("air_date") or ""}
               for s in d.get("seasons") or [] if s.get("season_number")}
    return {
        "source": "tmdb", "confidence": sc, "name": d.get("name", ""), "original_name": d.get("original_name", ""), "year": (d.get("first_air_date") or "")[:4],
        "ended": (d.get("last_air_date") or "")[:4] if d.get("status") in ("Ended", "Canceled") else "", "cover_url": img(d.get("poster_path")),
        "summary": d.get("overview", ""), "genres": [g["name"] for g in d.get("genres") or []], "rating": f"{d['vote_average']:.1f}" if d.get("vote_average") else "",
        "status": d.get("status", ""), "network": ", ".join(n["name"] for n in (d.get("networks") or [])[:2]), "language": d.get("original_language", ""),
        "imdb_id": (d.get("external_ids") or {}).get("imdb_id") or "", "tmdb_id": d.get("id"), "runtime": (d.get("episode_run_time") or [""])[0],
        "seasons": seasons, "seasons_total": d.get("number_of_seasons") or len(seasons) or "", "episodes_total": d.get("number_of_episodes") or "",
        "actors": [x.get("name", "") for x in ((d.get("credits") or {}).get("cast") or [])[:6]], "backdrop": img(d.get("backdrop_path"), "w1280"),
        "creators": ", ".join(x.get("name", "") for x in d.get("created_by") or []),
    }


# ------------------------------------------------------------------ iTunes Store : affiches des saisons telles qu'Apple TV les montre
async def itunes_seasons(c, name: str, year: str = ""):
    """Toutes les saisons d'une série sur l'iTunes Store : {numéro: {cover, store_url, summary}}."""
    try:
        r = await c.get("https://itunes.apple.com/search", params={"term": name, "media": "tvShow", "entity": "tvSeason", "country": "fr", "lang": "fr_fr", "limit": 40}, timeout=12)
        res = r.json().get("results") or []
    except Exception:
        return None
    out, show_name, show_year, best = {}, "", "", 0.0
    for x in res:
        full = x.get("collectionName") or ""
        base = re.sub(r"(?i),?\s*(saison|season)\s*\d+.*$", "", full).strip()
        sc = _score(name, [base], year, (x.get("releaseDate") or "")[:4]) if year else _sim(name, base)
        if sc < 0.7:
            continue
        m = re.search(r"(?i)(?:saison|season)\s*(\d+)", full)
        if not m:
            continue
        n = int(m.group(1))
        art = (x.get("artworkUrl100") or "").replace("100x100bb", "600x900bb").replace("100x100", "600x900")
        if n not in out:
            out[n] = {"cover": art, "store_url": x.get("collectionViewUrl", ""), "summary": x.get("longDescription") or x.get("description") or "", "year": (x.get("releaseDate") or "")[:4]}
        if sc > best:
            best, show_name, show_year = sc, base, (x.get("releaseDate") or "")[:4]
    return {"name": show_name, "year": show_year, "seasons": out, "confidence": best} if out else None


async def identify(c, title: str, year: str = "", imdb_id: str = "", tmdb_id="", season=None):
    """Meilleure identification d'une série : dict prêt à fusionner dans la fiche, avec `confidence` (0 → 1) et `cover_url`."""
    p = parse(title)
    name, season = p["name"], season or p["season"]
    year = str(year or p["year"] or "")
    cands = []
    for fn in (tmdb_tv(c, name, year, tmdb_id, imdb_id), tvmaze(c, name, year, imdb_id)):
        try:
            r = await fn
        except Exception:
            r = None
        if r:
            cands.append(r)
    it = await itunes_seasons(c, name, year)
    # recoupement : même identifiant IMDb dans deux sources → quasi certain
    ids = [x["imdb_id"] for x in cands if x.get("imdb_id")]
    agree = len(ids) >= 2 and len(set(ids)) == 1
    if not cands and not it:
        return None
    main = max(cands, key=lambda x: x["confidence"]) if cands else None
    out = dict(main) if main else {"source": "itunes", "confidence": min(1.0, it["confidence"]), "name": it["name"], "year": it["year"], "cover_url": "", "seasons": {}}
    for other in cands:  # compléter ce que la source principale n'a pas (TVMaze : note, chaîne ; TMDB : titre fr, saisons)
        for k, v in other.items():
            if v and not out.get(k):
                out[k] = v
    if agree:
        out["confidence"] = 1.0
    sea = {**{n: dict(v) for n, v in (out.get("seasons") or {}).items()}}
    if it:
        for n, v in it["seasons"].items():
            d = sea.setdefault(n, {})
            d["apple_cover"] = v["cover"]
            d["store_url"] = v["store_url"]
            d.setdefault("cover", v["cover"])
        if not out.get("seasons_total") or len(it["seasons"]) > int(out["seasons_total"] or 0):
            out["seasons_total"] = max(len(it["seasons"]), int(out.get("seasons_total") or 0))
        out["confidence"] = min(1.0, out["confidence"] + 0.05)
    out["seasons"] = sea
    out["season"] = season
    out["series_name"] = name
    # affiche : celle de la saison si on en connaît le numéro (coffret Saison 2 ≠ série entière), sinon celle de la série
    sc = (sea.get(season) or {}) if season else {}
    out["series_cover"] = out.get("cover_url", "") or (it and next(iter(it["seasons"].values()))["cover"]) or ""
    out["cover_url"] = sc.get("cover") or out["series_cover"]
    out["season_cover"] = bool(sc.get("cover"))
    return out


def to_extra(r: dict) -> dict:
    """Champs `extra` d'une fiche film/série tirés d'une identification."""
    if not r:
        return {}
    ex = {"media_type": "tv", "kind": "Série", "match_confidence": round(r.get("confidence", 0), 2), "match_source": r.get("source", "")}
    for k_src, k_dst in (("summary", "summary"), ("network", "network"), ("status", "status"), ("language", "language"), ("imdb_id", "imdb_id"), ("tmdb_id", "tmdb_id"),
                         ("tvmaze_id", "tvmaze_id"), ("seasons_total", "seasons_total"), ("episodes_total", "episodes_total"), ("runtime", "duration"), ("creators", "creators"),
                         ("ended", "ended"), ("official_site", "official_site"), ("backdrop", "backdrop")):
        if r.get(k_src):
            ex[k_dst] = r[k_src]
    if r.get("genres"):
        ex["genres"] = ", ".join(r["genres"])
    if r.get("actors"):
        ex["actors"] = ", ".join(a for a in r["actors"] if a)
    if r.get("rating"):
        ex["tmdb_rating" if r.get("source") == "tmdb" else "tvmaze_rating"] = str(r["rating"])
    if r.get("season"):
        ex["season"] = r["season"]
    return ex


async def search(c, q: str):
    """Propositions de séries pour « 🔎 Corriger » (TVMaze + TMDB si clé), avec l'affiche de chaque série."""
    out = []
    p = parse(q)
    try:
        r = await c.get("https://api.tvmaze.com/search/shows", params={"q": p["name"]}, timeout=12)
        for x in (r.json() or [])[:8]:
            sh = x.get("show") or {}
            out.append({"title": sh.get("name", ""), "subtitle": "Série" + (f" · {sh['network']['name']}" if (sh.get("network") or {}).get("name") else ""),
                        "year": (sh.get("premiered") or "")[:4], "cover_url": (sh.get("image") or {}).get("original") or (sh.get("image") or {}).get("medium") or "",
                        "category": "film", "source": "tvmaze", "ref_external": str(sh.get("id") or ""), "extra": {"kind": "Série", "media_type": "tv", "imdb_id": (sh.get("externals") or {}).get("imdb") or ""}})
    except Exception:
        pass
    key = cfg("TMDB_API_KEY")
    if key:
        try:
            r = await c.get("https://api.themoviedb.org/3/search/tv", params={"api_key": key, "query": p["name"], "language": "fr-FR"})
            for x in (r.json().get("results") or [])[:8]:
                out.append({"title": x.get("name", ""), "subtitle": "Série", "year": (x.get("first_air_date") or "")[:4],
                            "cover_url": f"https://image.tmdb.org/t/p/w500{x['poster_path']}" if x.get("poster_path") else "", "category": "film", "source": "tmdb",
                            "ref_external": str(x.get("id")), "extra": {"kind": "Série", "media_type": "tv", "tmdb_id": x.get("id")}})
        except Exception:
            pass
    return out
