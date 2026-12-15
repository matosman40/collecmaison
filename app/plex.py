"""Connexion à Plex Media Server : vidéothèque virtuelle (films et séries) à côté des DVD / Blu-ray physiques.

Réglages :
  PLEX_URL    adresse du serveur vue depuis le conteneur, ex : http://192.168.1.156:32400
  PLEX_TOKEN  jeton X-Plex-Token (voir l'aide dans les Réglages)
"""
import re
import time
import unicodedata

import httpx

from .config import get as cfg

_cache = {"t": 0.0, "items": [], "machine": "", "name": "", "sections": []}
TTL = 600


def base() -> str:
    return (cfg("PLEX_URL") or "").strip().rstrip("/")


def configured() -> bool:
    return bool(base() and (cfg("PLEX_TOKEN") or "").strip())


def _headers():
    return {"Accept": "application/json", "X-Plex-Token": (cfg("PLEX_TOKEN") or "").strip(),
            "X-Plex-Client-Identifier": "collecmaison", "X-Plex-Product": "CollecMaison"}


def client(timeout=20):
    # Plex en https local a souvent un certificat *.plex.direct : on ne bloque pas dessus
    return httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=6), verify=False, follow_redirects=True, headers=_headers())


def norm(t: str) -> str:
    t = unicodedata.normalize("NFKD", (t or "").lower())
    t = "".join(ch for ch in t if not unicodedata.combining(ch))
    t = re.sub(r"\[.*?\]|\((?!\d{4}\)).*?\)", " ", t)
    t = re.sub(r"\b(the|le|la|les|l|a|an|un|une)\b", " ", t)
    t = re.sub(r"(?i)\b(blu-?ray|dvd|4k|uhd|steelbook|edition|édition|collector|coffret|integrale|intégrale|vf|vostfr)\b", " ", t)
    return re.sub(r"[^a-z0-9]+", "", t)


async def status():
    if not configured():
        return {"configured": False, "ok": False}
    try:
        async with client(10) as c:
            r = await c.get(base() + "/")
            if r.status_code == 401:
                return {"configured": True, "ok": False, "error": "jeton refusé (401)"}
            r.raise_for_status()
            mc = r.json().get("MediaContainer", {})
            s = await c.get(base() + "/library/sections")
            secs = [{"key": d["key"], "title": d.get("title", ""), "type": d.get("type")}
                    for d in s.json().get("MediaContainer", {}).get("Directory", []) if d.get("type") in ("movie", "show")]
        _cache.update(machine=mc.get("machineIdentifier", ""), name=mc.get("friendlyName", ""))
        return {"configured": True, "ok": True, "name": mc.get("friendlyName", ""), "version": mc.get("version", ""), "sections": secs}
    except Exception as e:
        return {"configured": True, "ok": False, "error": f"injoignable ({type(e).__name__})"}


def _fmt(m: dict, sec: dict) -> dict:
    show = m.get("type") == "show"
    media = (m.get("Media") or [{}])[0]
    return {
        "id": str(m.get("ratingKey")), "title": m.get("title", ""), "original_title": m.get("originalTitle", ""),
        "year": str(m.get("year") or ""), "kind": "serie" if show else "film", "summary": m.get("summary", ""),
        "thumb": m.get("thumb", ""), "art": m.get("art", ""),
        "rating": m.get("audienceRating") or m.get("rating") or "", "content_rating": m.get("contentRating", ""),
        "critic": m.get("rating") or "", "audience": m.get("audienceRating") or "",
        "critic_src": "rt" if "rottentomatoes" in (m.get("ratingImage") or "") else "imdb" if "imdb" in (m.get("ratingImage") or "") else "",
        "audience_src": "rt" if "rottentomatoes" in (m.get("audienceRatingImage") or "") else "imdb" if "imdb" in (m.get("audienceRatingImage") or "") else "",
        "duration": round((m.get("duration") or 0) / 60000) or "", "studio": m.get("studio", ""),
        "genres": [g.get("tag") for g in m.get("Genre", []) if g.get("tag")][:6],
        "directors": [g.get("tag") for g in m.get("Director", []) if g.get("tag")][:2],
        "viewed": (m.get("viewedLeafCount", 0) >= (m.get("leafCount") or 1)) if show else bool(m.get("viewCount")),
        "seasons": m.get("childCount") or "", "episodes": m.get("leafCount") or "",
        "resolution": media.get("videoResolution", ""), "added": m.get("addedAt") or 0,
        "section": sec.get("title", ""), "section_key": sec.get("key"),
        "imdb_id": next((g["id"].split("://")[1] for g in m.get("Guid", []) if str(g.get("id", "")).startswith("imdb://")), ""),
        "tmdb_id": next((g["id"].split("://")[1] for g in m.get("Guid", []) if str(g.get("id", "")).startswith("tmdb://")), ""),
        "actors": [g.get("tag") for g in m.get("Role", []) if g.get("tag")][:6], "country": ", ".join(g.get("tag") for g in m.get("Country", []) if g.get("tag")),
        "originally": m.get("originallyAvailableAt", ""), "tagline": m.get("tagline", ""),
    }


async def index(force=False):
    """Tous les films et séries des bibliothèques Plex (cache 10 min)."""
    if not configured():
        return []
    if not force and _cache["items"] and time.time() - _cache["t"] < TTL:
        return _cache["items"]
    st = await status()
    if not st.get("ok"):
        return _cache["items"]
    items = []
    chosen = {x.strip() for x in (cfg("PLEX_SECTIONS") or "").split(",") if x.strip()}
    async with client(40) as c:
        for sec in st["sections"]:
            if chosen and str(sec["key"]) not in chosen:
                continue
            r = await c.get(f"{base()}/library/sections/{sec['key']}/all", params={"includeGuids": 1})
            if r.status_code != 200:
                continue
            for m in r.json().get("MediaContainer", {}).get("Metadata", []) or []:
                items.append(_fmt(m, sec))
    _cache.update(t=time.time(), items=items, sections=st["sections"])
    return items


def reset():
    _cache.update(t=0.0, items=[])


def web_url(rating_key: str) -> str:
    m = _cache.get("machine")
    if not m:
        return ""
    return f"https://app.plex.tv/desktop/#!/server/{m}/details?key=%2Flibrary%2Fmetadata%2F{rating_key}"


async def image(path: str, w=300, h=450):
    async with client(15) as c:
        r = await c.get(f"{base()}/photo/:/transcode", params={"url": path, "width": w, "height": h, "minSize": 1, "upscale": 1})
        if r.status_code != 200:
            r = await c.get(base() + path)
        return r


def match(items: list, title: str, year: str = ""):
    """Retrouve un titre physique / acheté dans Plex (titre normalisé, année à ±1 an)."""
    k = norm(title)
    if not k:
        return None
    best = None
    for p in items:
        if norm(p["title"]) == k or (p.get("original_title") and norm(p["original_title"]) == k):
            if year and p.get("year") and str(year).isdigit() and abs(int(p["year"]) - int(year)) > 1:
                continue
            best = p
            break
    return best


def sections_info():
    """Bibliothèques Plex connues et lesquelles sont affichées (pour expliquer pourquoi il manque des séries)."""
    chosen = {x.strip() for x in (cfg("PLEX_SECTIONS") or "").split(",") if x.strip()}
    return [{"key": str(s["key"]), "title": s["title"], "type": s["type"], "shown": (not chosen) or str(s["key"]) in chosen} for s in _cache.get("sections") or []]
