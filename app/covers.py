"""Jaquette propre à chaque tome : Open Library / Google Books par ISBN, sinon recherche « série + n° de tome »
(Google Books, Open Library), et pour les mangas MangaDex qui classe ses couvertures par volume.
Les résultats sont mis en cache (y compris « rien trouvé », retenté au bout de 14 jours)."""
import json
import re
import time
import unicodedata

from . import db
from .config import get as cfg

TTL_MISS = 14 * 86400


def _n(s: str) -> str:
    s = unicodedata.normalize("NFKD", (s or "").lower())
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = re.sub(r"(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])", " ", s)   # « t08 » -> « t 08 »
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def _ensure():
    with db.connect() as c:
        c.execute("CREATE TABLE IF NOT EXISTS cover_cache (k TEXT PRIMARY KEY, url TEXT, isbn TEXT, ts REAL)")


def _get(k):
    _ensure()
    with db.connect() as c:
        r = c.execute("SELECT url, isbn, ts FROM cover_cache WHERE k=?", (k,)).fetchone()
    if not r:
        return None
    if not r["url"] and time.time() - r["ts"] > TTL_MISS:
        return None
    return {"url": r["url"] or "", "isbn": r["isbn"] or ""}


def _put(k, url, isbn=""):
    _ensure()
    with db.connect() as c:
        c.execute("INSERT OR REPLACE INTO cover_cache(k, url, isbn, ts) VALUES (?,?,?,?)", (k, url or "", isbn or "", time.time()))


def _gb_img(vid: str) -> str:
    return f"https://books.google.com/books/content?id={vid}&printsec=frontcover&img=1&zoom=1&fife=w640"


async def _ok_image(c, url, min_bytes=2500):
    try:
        r = await c.get(url, timeout=10)
        return r.status_code == 200 and r.headers.get("content-type", "").startswith("image") and len(r.content) > min_bytes
    except Exception:
        return False


async def by_isbn(c, isbn: str) -> str:
    isbn = re.sub(r"[^\dX]", "", (isbn or "").upper())
    if len(isbn) not in (10, 13):
        return ""
    u = f"https://covers.openlibrary.org/b/isbn/{isbn}-L.jpg?default=false"
    if await _ok_image(c, u):
        return u.replace("?default=false", "")
    try:
        from .providers import gbooks
        r = await gbooks(c, {"q": f"isbn:{isbn}", "maxResults": 1})
        it = (r.json().get("items") or [None])[0]
        if it and (it["volumeInfo"].get("imageLinks")):
            return _gb_img(it["id"])
    except Exception:
        pass
    return ""


def _vol_match(title: str, series: str, vol: str) -> bool:
    t, s = _n(title), _n(series)
    if not s or s.split()[0] not in t:
        return False
    nums = re.findall(r"\b0*(\d{1,3})\b", t.replace(s, " ", 1))
    return vol in nums[:2] if nums else False


async def _google(c, series, vol, publisher=""):
    from .providers import gbooks
    for q in (f'intitle:"{series}" {vol}', f"{series} tome {vol} {publisher}".strip()):
        try:
            r = await gbooks(c, {"q": q, "maxResults": 20, "printType": "books"})
        except Exception:
            continue
        for it in r.json().get("items") or []:
            v = it["volumeInfo"]
            title = f"{v.get('title', '')} {v.get('subtitle', '')}"
            if _vol_match(title, series, vol) and v.get("imageLinks"):
                ids = {i["type"]: i["identifier"] for i in v.get("industryIdentifiers", [])}
                return _gb_img(it["id"]), ids.get("ISBN_13", "")
    return "", ""


async def _openlibrary(c, series, vol):
    try:
        r = await c.get("https://openlibrary.org/search.json", params={"q": f"{series} {vol}", "limit": 20, "fields": "title,subtitle,cover_i,isbn,language"}, timeout=15)
    except Exception:
        return "", ""
    for d in r.json().get("docs") or []:
        if d.get("cover_i") and _vol_match(f"{d.get('title', '')} {d.get('subtitle', '')}", series, vol):
            isb = next((i for i in d.get("isbn") or [] if len(i) == 13 and i.startswith("978")), "")
            return f"https://covers.openlibrary.org/b/id/{d['cover_i']}-L.jpg", isb
    return "", ""


_md_ids: dict = {}


async def _mangadex(c, series, vol):
    try:
        mid = _md_ids.get(_n(series))
        if mid is None:
            r = await c.get("https://api.mangadex.org/manga", params={"title": series, "limit": 1, "order[relevance]": "desc"}, timeout=12)
            d = (r.json().get("data") or [None])[0]
            mid = d["id"] if d else ""
            _md_ids[_n(series)] = mid
        if not mid:
            return ""
        best = ""
        for off in range(0, 400, 100):
            r = await c.get("https://api.mangadex.org/cover", params={"manga[]": mid, "limit": 100, "offset": off, "order[volume]": "asc"}, timeout=12)
            data = r.json().get("data") or []
            for cv in data:
                a = cv.get("attributes") or {}
                if str(a.get("volume") or "").lstrip("0") == vol.lstrip("0"):
                    url = f"https://uploads.mangadex.org/covers/{mid}/{a['fileName']}.512.jpg"
                    if a.get("locale") == "fr":
                        return url
                    best = best or url
            if len(data) < 100:
                break
        return best
    except Exception:
        return ""


async def find(c, series: str, vol: str = "", isbn: str = "", publisher: str = "", category: str = "") -> dict:
    """{url, isbn} de la jaquette d'un tome (ou d'un livre seul si vol est vide)."""
    vol = str(vol or "").strip().lstrip("0") or ("0" if str(vol or "").strip() == "0" else "")
    k = f"{_n(series)}|{vol}|{re.sub(r'[^0-9X]', '', isbn or '')}"
    hit = _get(k)
    if hit is not None:
        return hit
    url, found_isbn = "", ""
    if isbn:
        url = await by_isbn(c, isbn)
    if not url and series and vol:
        url, found_isbn = await _google(c, series, vol, publisher)
        if not url:
            url, found_isbn = await _openlibrary(c, series, vol)
        if not url and found_isbn:
            url = await by_isbn(c, found_isbn)
        if not url and category == "manga":
            url = await _mangadex(c, series, vol)
    _put(k, url, found_isbn)
    return {"url": url, "isbn": found_isbn}


# ---------------------------------------------------------------- dernier tome paru d'une série (pour les séries en cours)
def _nums_after_series(title: str, series: str):
    t, sr = _n(title), _n(series)
    if not sr or not t.startswith(sr.split()[0]):
        return None
    rest = t.replace(sr, " ", 1)
    m = re.search(r"\b(?:tome|t|vol|volume|n|no)?\s*0*(\d{1,3})\b", rest)
    return int(m.group(1)) if m and 0 < int(m.group(1)) < 300 else None


async def series_total(c, series: str, publisher: str = "", category: str = "manga") -> int:
    """Estimation du nombre de tomes parus en France : plus haut n° de tome trouvé dans Google Books et la BnF
    (au moins deux tomes proches doivent exister, pour écarter un numéro isolé)."""
    if not series:
        return 0
    k = f"total|{_n(series)}|{_n(publisher)}"
    hit = _get(k)
    if hit is not None and hit.get("url"):
        try:
            return int(hit["url"])
        except ValueError:
            return 0
    if hit is not None:
        return 0
    found = set()
    from .providers import gbooks
    pub = (publisher or "").split(",")[0].strip()
    for start in (0, 40, 80):
        q = f'intitle:"{series}"' + (f' inpublisher:"{pub}"' if pub else "")
        try:
            r = await gbooks(c, {"q": q, "maxResults": 40, "startIndex": start, "printType": "books", "orderBy": "newest"})
            items = r.json().get("items") or []
        except Exception:
            break
        for it in items:
            n = _nums_after_series(f"{it['volumeInfo'].get('title', '')} {it['volumeInfo'].get('subtitle', '')}", series)
            if n:
                found.add(n)
        if len(items) < 40:
            break
    try:  # BnF : le dépôt légal recense chaque tome publié en France
        import html as _h
        q = f'bib.title all "{series}"' + (f' and bib.publisher all "{pub}"' if pub else "")
        r = await c.get("https://catalogue.bnf.fr/api/SRU", params={"version": "1.2", "operation": "searchRetrieve", "query": q,
                        "recordSchema": "dublincore", "maximumRecords": "200"}, timeout=20, headers={"Accept": "application/xml"})
        for t in re.findall(r"<dc:title>(.*?)</dc:title>", r.text, re.S):
            n = _nums_after_series(_h.unescape(t).split(" / ")[0], series)
            if n:
                found.add(n)
    except Exception:
        pass
    total = 0
    for n in sorted(found, reverse=True):  # le plus haut numéro « confirmé » par un voisin
        if any(m in found for m in range(n - 6, n)):
            total = n
            break
    _put(k, str(total) if total else "", "")
    return total
