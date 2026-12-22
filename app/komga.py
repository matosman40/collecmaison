"""Connexion à un serveur Komga (bibliothèque numérique de mangas / BD / livres).

Variables :
  KOMGA_URL         adresse interne vue depuis le conteneur, ex : http://192.168.1.20:25600
  KOMGA_PUBLIC_URL  adresse Cloudflare pour ouvrir la liseuse depuis le téléphone, ex : https://komga.mondomaine.fr
  KOMGA_API_KEY     clé API Komga (Compte → Clés API)  — OU —
  KOMGA_USER / KOMGA_PASSWORD
"""
import base64
import hashlib
import os
import re
import time
import unicodedata

import httpx

from . import db

from .config import get as cfg


def KURL():
    return cfg("KOMGA_URL").rstrip("/")


def KPUB():
    return (cfg("KOMGA_PUBLIC_URL") or "").rstrip("/")
CACHE_DIR = os.path.join(db.DATA_DIR, "komga_cache")
os.makedirs(CACHE_DIR, exist_ok=True)

_json_cache: dict = {}


def configured() -> bool:
    return bool(KURL() and (cfg("KOMGA_API_KEY") or (cfg("KOMGA_USER") and cfg("KOMGA_PASSWORD"))))


def _headers():
    h = {"Accept": "application/json", "User-Agent": "CollecMaison"}
    if cfg("KOMGA_API_KEY"):
        h["X-API-Key"] = cfg("KOMGA_API_KEY")
    elif cfg("KOMGA_USER"):
        h["Authorization"] = "Basic " + base64.b64encode(f"{cfg('KOMGA_USER')}:{cfg('KOMGA_PASSWORD')}".encode()).decode()
    return h


def client():
    return httpx.AsyncClient(base_url=KURL(), headers=_headers(), timeout=httpx.Timeout(15.0, connect=5.0))


async def get(path, params=None, ttl=60):
    key = (path, tuple(sorted((params or {}).items())))
    hit = _json_cache.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    async with client() as c:
        r = await c.get(path, params=params)
        r.raise_for_status()
        data = r.json()
    _json_cache[key] = (time.time() + ttl, data)
    return data


async def post(path, body, params=None):
    async with client() as c:
        r = await c.post(path, json=body, params=params)
        r.raise_for_status()
        return r.json()


async def thumbnail(kind: str, kid: str):
    """kind = series | book. Renvoie (bytes, content_type) avec cache disque."""
    if kind not in ("series", "books") or not re.fullmatch(r"[\w-]+", kid):
        return None, None
    path = os.path.join(CACHE_DIR, f"{kind}_{kid}.jpg")
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < 7 * 86400:
        with open(path, "rb") as f:
            return f.read(), "image/jpeg"
    async with client() as c:
        r = await c.get(f"/api/v1/{kind}/{kid}/thumbnail", headers={"Accept": "image/*"})
    if r.status_code != 200:
        return None, None
    with open(path, "wb") as f:
        f.write(r.content)
    return r.content, r.headers.get("content-type", "image/jpeg")


# ------------------------------------------------------------------ normalisation des titres
def norm(title: str) -> str:
    t = unicodedata.normalize("NFKD", title or "").encode("ascii", "ignore").decode().lower()
    t = re.sub(r"\b(tome|tomes|vol|volume|t|n|no|edition|edition originale|integrale|perfect|deluxe|collector)\b\.?\s*\d*", " ", t)
    t = re.sub(r"[^a-z0-9]+", " ", t)
    t = re.sub(r"\s\d{1,3}$", "", t.strip())
    return re.sub(r"\s+", " ", t).strip()


def same_series(a: str, b: str) -> bool:
    a, b = norm(a), norm(b)
    if not a or not b:
        return False
    if a == b:
        return True
    short, long_ = sorted((a, b), key=len)
    return len(short) >= 5 and long_.startswith(short + " ")


def vol_number(v) -> str:
    m = re.search(r"\d+(?:[.,]\d+)?", str(v or ""))
    if not m:
        return ""
    s = m.group(0).replace(",", ".")
    return s.rstrip("0").rstrip(".") if "." in s else str(int(s))


# ------------------------------------------------------------------ mise en forme
def reader_url(book_id):
    return f"#/lire/{book_id}"


def series_url(series_id):
    return f"{KPUB()}/series/{series_id}" if KPUB() else ""


def fmt_series(s: dict) -> dict:
    md = s.get("metadata") or {}
    bmd = s.get("booksMetadata") or {}
    authors = [a.get("name") for a in (bmd.get("authors") or []) if a.get("role") in ("writer", "author", None, "")] or \
              [a.get("name") for a in (bmd.get("authors") or [])]
    return {
        "id": s["id"], "library_id": s.get("libraryId"), "title": md.get("title") or s.get("name", ""),
        "books": s.get("booksCount", 0), "read": s.get("booksReadCount", 0), "in_progress": s.get("booksInProgressCount", 0),
        "unread": s.get("booksUnreadCount", 0), "status": md.get("status", ""), "publisher": md.get("publisher", ""),
        "path": s.get("url", ""), "total_books": md.get("totalBookCount") or 0,
        "summary": md.get("summary") or bmd.get("summary", ""), "authors": ", ".join(dict.fromkeys(a for a in authors if a)),
        "year": (bmd.get("releaseDate") or "")[:4], "thumb": f"/api/komga/thumb/series/{s['id']}", "url": series_url(s["id"]),
    }


def fmt_book(b: dict) -> dict:
    md = b.get("metadata") or {}
    rp = b.get("readProgress") or {}
    pages = (b.get("media") or {}).get("pagesCount") or 0
    return {
        "id": b["id"], "series_id": b.get("seriesId"), "series_title": b.get("seriesTitle", ""),
        "title": md.get("title") or b.get("name", ""), "number": vol_number(md.get("number") or b.get("number")),
        "number_sort": md.get("numberSort", b.get("number", 0)), "isbn": md.get("isbn", ""),
        "pages": pages, "page": rp.get("page", 0), "completed": bool(rp.get("completed")),
        "progress": round((rp.get("page", 0) / pages) * 100) if pages and rp else 0,
        "thumb": f"/api/komga/thumb/books/{b['id']}", "url": reader_url(b["id"]),
    }


# ------------------------------------------------------------------ requêtes haut niveau
async def status():
    if not configured():
        return {"configured": False}
    try:
        libs = await get("/api/v1/libraries", ttl=300)
        return {"configured": True, "ok": True, "public_url": KPUB(),
                "libraries": [{"id": l["id"], "name": l["name"]} for l in libs]}
    except Exception as e:
        return {"configured": True, "ok": False, "error": str(e)[:200]}


async def list_series(library_id="", search="", page=0, size=60, sort="metadata.titleSort,asc"):
    params = {"page": page, "size": size, "sort": sort}
    if library_id:
        params["library_id"] = library_id
    if search:
        params["search"] = search
    d = await get("/api/v1/series", params, ttl=120)
    return {"items": [fmt_series(s) for s in d.get("content", [])], "total": d.get("totalElements", 0),
            "last": d.get("last", True)}


async def latest_series(size=20):
    try:
        d = await get("/api/v1/series/latest", {"size": size}, ttl=120)
    except Exception:
        d = await get("/api/v1/series", {"size": size, "sort": "createdDate,desc"}, ttl=120)
    return [fmt_series(s) for s in d.get("content", [])]


async def in_progress(size=20):
    try:
        d = await get("/api/v1/books", {"read_status": "IN_PROGRESS", "sort": "readProgress.readDate,desc", "size": size}, ttl=30)
    except Exception:
        d = await post("/api/v1/books/list", {"condition": {"readStatus": {"operator": "is", "value": "IN_PROGRESS"}}},
                       {"sort": "readProgress.readDate,desc", "size": size})
    return [fmt_book(b) for b in d.get("content", [])]


async def on_deck(size=12):
    """Premier tome non lu de chaque série commencée (et sans tome en cours)."""
    d = await get("/api/v1/books/ondeck", {"size": size}, ttl=30)
    return [fmt_book(b) for b in d.get("content", [])]


async def series_detail(series_id):
    s = await get(f"/api/v1/series/{series_id}", ttl=60)
    books = await get(f"/api/v1/series/{series_id}/books", {"size": 2000, "sort": "metadata.numberSort,asc"}, ttl=60)
    return fmt_series(s), [fmt_book(b) for b in books.get("content", [])]


async def find_series(title):
    """Cherche une série Komga correspondant à un titre papier."""
    if not configured() or not title:
        return None
    try:
        res = await list_series(search=norm(title)[:60], size=8)
        for s in res["items"]:
            if same_series(s["title"], title):
                return s
    except Exception:
        pass
    return None


_index = {"exp": 0, "items": []}


async def index():
    """Toutes les séries Komga (titre normalisé -> série), mises en cache 10 min."""
    if not configured():
        return []
    if _index["exp"] > time.time():
        return _index["items"]
    out, page = [], 0
    while page < 30:
        d = await get("/api/v1/series", {"page": page, "size": 500, "sort": "metadata.titleSort,asc"}, ttl=600)
        out += [fmt_series(s) for s in d.get("content", [])]
        if d.get("last", True):
            break
        page += 1
    for s in out:
        s["norm"] = norm(s["title"])
    _index.update(exp=time.time() + 600, items=out)
    return out


def match_in(index_items, title):
    n = norm(title)
    for s in index_items:
        if s["norm"] == n:
            return s
    for s in index_items:
        if same_series(s["title"], title):
            return s
    return None


def reset():
    _json_cache.clear()
    _index.update(exp=0, items=[])
