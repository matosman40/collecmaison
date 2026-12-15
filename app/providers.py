"""Sources externes : identification des objets (code-barres / texte) et prix.

Toutes les sources sont gratuites. Certaines demandent une clé (gratuite) :
  cfg("DISCOGS_TOKEN"), cfg("EBAY_CLIENT_ID") + cfg("EBAY_CLIENT_SECRET"), cfg("TMDB_API_KEY"), POKEMONTCG_API_KEY.
Sans clé, la source est simplement ignorée.
"""
import asyncio
import base64
import os
import re
import statistics
import time
from urllib.parse import quote_plus

import httpx

from .catalog import guess_category

UA = "CollecMaison/1.0 (collection perso self-hosted)"
TIMEOUT = httpx.Timeout(10.0, connect=6.0)

from .config import get as cfg

MANGA_PUBLISHERS = ["glénat", "glenat", "kana", "pika", "ki-oon", "kioon", "kurokawa", "tonkam", "kazé", "kaze",
                    "panini manga", "soleil manga", "akata", "doki-doki", "meian", "mangetsu", "noeve", "kbooks",
                    "vega", "delcourt/tonkam", "crunchyroll", "hana", "taifu", "black box", "nobi nobi"]
BD_PUBLISHERS = ["dupuis", "dargaud", "casterman", "le lombard", "lombard", "soleil", "bamboo", "delcourt",
                 "urban comics", "panini comics", "futuropolis", "glénat bd", "fluide glacial", "rue de sèvres"]


def services_status():
    return {
        "discogs": bool(cfg("DISCOGS_TOKEN")),
        "ebay": bool(cfg("EBAY_CLIENT_ID") and cfg("EBAY_CLIENT_SECRET")),
        "tmdb": bool(cfg("TMDB_API_KEY")),
        "pokemontcg": bool(cfg("POKEMONTCG_API_KEY")), "rebrickable": bool(cfg("REBRICKABLE_API_KEY")), "bgg": bool(cfg("BGG_TOKEN")),
    }


def client():
    return httpx.AsyncClient(timeout=TIMEOUT, headers={"User-Agent": UA, "Accept": "application/json"},
                             follow_redirects=True)


def is_isbn(code: str) -> bool:
    c = code.replace("-", "").upper()
    return (len(c) == 13 and c[:3] in ("978", "979")) or (len(c) == 10 and re.fullmatch(r"\d{9}[\dX]", c) is not None)


def clean_title(t: str) -> str:
    t = re.sub(r"\[.*?\]|\(.*?\)", " ", t or "")
    t = re.sub(r"(?i)\b(dvd|blu-?ray|4k|uhd|edition|édition|collector|steelbook|neuf|new|sealed|pal|fr|vf)\b", " ", t)
    return re.sub(r"\s+", " ", t).strip(" -–:")


# ---------------------------------------------------------------- livres
async def books_by_isbn(c, isbn):
    isbn = isbn.replace("-", "")
    res = None
    try:
        r = await c.get(f"https://openlibrary.org/api/books?bibkeys=ISBN:{isbn}&format=json&jscmd=data")
        d = r.json().get(f"ISBN:{isbn}")
        if d:
            res = {
                "title": d.get("title", ""),
                "subtitle": ", ".join(a.get("name", "") for a in d.get("authors", [])),
                "publisher": ", ".join(p.get("name", "") for p in d.get("publishers", [])),
                "year": (re.findall(r"\d{4}", d.get("publish_date", "")) or [""])[0],
                "cover_url": (d.get("cover") or {}).get("large") or (d.get("cover") or {}).get("medium", ""),
                "source": "openlibrary",
                "_subjects": " ".join(s.get("name", "") for s in d.get("subjects", [])),
            }
    except Exception:
        pass
    try:
        r = await c.get(f"https://www.googleapis.com/books/v1/volumes?q=isbn:{isbn}")
        items = r.json().get("items") or []
        if items:
            v = items[0]["volumeInfo"]
            g = {
                "title": v.get("title", "") + (f" — {v['subtitle']}" if v.get("subtitle") else ""),
                "subtitle": ", ".join(v.get("authors", [])),
                "publisher": v.get("publisher", ""),
                "year": (v.get("publishedDate") or "")[:4],
                "cover_url": (v.get("imageLinks") or {}).get("thumbnail", "").replace("http://", "https://"),
                "source": "googlebooks",
                "_subjects": " ".join(v.get("categories", [])),
                "extra": {"summary": re.sub(r"<[^>]+>", "", v.get("description", "")), "pages": v.get("pageCount") or "",
                          "genres": ", ".join(v.get("categories", []))},
            }
            if not res:
                res = g
            else:
                for k, val in g.items():
                    if not res.get(k) and val:
                        res[k] = val
    except Exception:
        pass
    if not res:
        return None
    txt = f"{res.get('publisher', '')} {res.get('_subjects', '')} {res.get('title', '')}".lower()
    if any(p in txt for p in MANGA_PUBLISHERS) or "manga" in txt:
        res["category"] = "manga"
    elif any(p in txt for p in BD_PUBLISHERS) or "comic" in txt or "bande dessinée" in txt:
        res["category"] = "bd"
    else:
        res["category"] = "livre"
    m = re.search(r"(?:tome|t\.|vol\.?|volume)\s*(\d+)", res["title"], re.I) or re.search(r"\b(\d{1,3})$", res["title"])
    if m:
        res["volume"] = m.group(1)
    res.pop("_subjects", None)
    res["barcode"] = isbn
    return res


async def books_by_text(c, q):
    out = []
    try:
        r = await c.get("https://www.googleapis.com/books/v1/volumes", params={"q": q, "maxResults": 12, "langRestrict": "fr"})
        for it in r.json().get("items") or []:
            v = it["volumeInfo"]
            ids = {i["type"]: i["identifier"] for i in v.get("industryIdentifiers", [])}
            out.append({
                "title": v.get("title", ""), "subtitle": ", ".join(v.get("authors", [])),
                "publisher": v.get("publisher", ""), "year": (v.get("publishedDate") or "")[:4],
                "cover_url": (v.get("imageLinks") or {}).get("thumbnail", "").replace("http://", "https://"),
                "barcode": ids.get("ISBN_13", ids.get("ISBN_10", "")), "source": "googlebooks",
                "category": "manga" if any(p in (v.get("publisher") or "").lower() for p in MANGA_PUBLISHERS) else "livre",
            })
    except Exception:
        pass
    return out


# ---------------------------------------------------------------- musique
def _discogs_headers():
    return {"Authorization": f"Discogs token={cfg("DISCOGS_TOKEN")}"} if cfg("DISCOGS_TOKEN") else {}


def _discogs_item(d):
    fmt = " ".join(d.get("format", []) or []).lower()
    title = d.get("title", "")
    artist, _, album = title.partition(" - ")
    return {
        "title": album or title, "subtitle": artist if album else "",
        "year": str(d.get("year") or ""), "publisher": ", ".join((d.get("label") or [])[:2]),
        "cover_url": d.get("cover_image") or d.get("thumb", ""),
        "category": "vinyle" if "vinyl" in fmt else "cd" if "cd" in fmt else ("film" if "dvd" in fmt or "blu-ray" in fmt else "cd"),
        "source": "discogs", "ref_external": str(d.get("id", "")),
        "extra": {"format": ", ".join(d.get("format", []) or []), "country": d.get("country", "")},
    }


async def music_by_barcode(c, code):
    if cfg("DISCOGS_TOKEN"):
        try:
            r = await c.get("https://api.discogs.com/database/search",
                            params={"barcode": code, "type": "release", "per_page": 5}, headers=_discogs_headers())
            res = r.json().get("results") or []
            if res:
                it = _discogs_item(res[0])
                it["barcode"] = code
                return it
        except Exception:
            pass
    try:
        r = await c.get("https://musicbrainz.org/ws/2/release/", params={"query": f"barcode:{code}", "fmt": "json", "limit": 3})
        rel = r.json().get("releases") or []
        if rel:
            x = rel[0]
            media = " ".join(m.get("format", "") for m in x.get("media", [])).lower()
            return {
                "title": x.get("title", ""),
                "subtitle": ", ".join(a.get("name", "") for a in x.get("artist-credit", []) if isinstance(a, dict)),
                "year": (x.get("date") or "")[:4],
                "publisher": ", ".join(li.get("label", {}).get("name", "") for li in x.get("label-info", [])[:2] if li.get("label")),
                "cover_url": f"https://coverartarchive.org/release/{x['id']}/front-500",
                "category": "vinyle" if "vinyl" in media else "cd",
                "source": "musicbrainz", "ref_external": x["id"], "barcode": code,
            }
    except Exception:
        pass
    return None


async def music_by_text(c, q):
    out = []
    if cfg("DISCOGS_TOKEN"):
        try:
            r = await c.get("https://api.discogs.com/database/search",
                            params={"q": q, "type": "release", "per_page": 12}, headers=_discogs_headers())
            for d in r.json().get("results") or []:
                it = _discogs_item(d)
                it["barcode"] = (d.get("barcode") or [""])[0].replace(" ", "")
                out.append(it)
        except Exception:
            pass
    return out


# ---------------------------------------------------------------- films
async def tmdb_enrich(c, item):
    if not cfg("TMDB_API_KEY") or not item.get("title"):
        return item
    try:
        r = await c.get("https://api.themoviedb.org/3/search/multi",
                        params={"api_key": cfg("TMDB_API_KEY"), "query": clean_title(item["title"]), "language": "fr-FR"})
        res = [x for x in r.json().get("results") or [] if x.get("media_type") in ("movie", "tv")]
        if res:
            x = res[0]
            item.setdefault("extra", {})["tmdb_id"] = x.get("id")
            if x.get("poster_path"):
                item["cover_url"] = f"https://image.tmdb.org/t/p/w500{x['poster_path']}"
            item["year"] = item.get("year") or (x.get("release_date") or x.get("first_air_date") or "")[:4]
            item["extra"]["titre_film"] = x.get("title") or x.get("name")
    except Exception:
        pass
    return item


async def films_by_text(c, q):
    if not cfg("TMDB_API_KEY"):
        return []
    out = []
    try:
        r = await c.get("https://api.themoviedb.org/3/search/multi", params={"api_key": cfg("TMDB_API_KEY"), "query": q, "language": "fr-FR"})
        for x in r.json().get("results") or []:
            if x.get("media_type") not in ("movie", "tv"):
                continue
            out.append({
                "title": x.get("title") or x.get("name"), "subtitle": "Film" if x["media_type"] == "movie" else "Série",
                "year": (x.get("release_date") or x.get("first_air_date") or "")[:4],
                "cover_url": f"https://image.tmdb.org/t/p/w500{x['poster_path']}" if x.get("poster_path") else "",
                "category": "film", "source": "tmdb", "ref_external": str(x.get("id")),
            })
    except Exception:
        pass
    return out[:12]


# ---------------------------------------------------------------- générique EAN
async def upcitemdb(c, code):
    try:
        r = await c.get("https://api.upcitemdb.com/prod/trial/lookup", params={"upc": code})
        items = r.json().get("items") or []
        if items:
            x = items[0]
            return {
                "title": x.get("title", ""), "subtitle": x.get("brand", ""),
                "cover_url": (x.get("images") or [""])[0].replace("http://", "https://"),
                "category": guess_category(f"{x.get('category', '')} {x.get('title', '')}"),
                "source": "upcitemdb", "barcode": code,
            }
    except Exception:
        pass
    return None


async def openproductsfacts(c, code):
    try:
        r = await c.get(f"https://world.openproductsfacts.org/api/v2/product/{code}.json")
        d = r.json()
        if d.get("status") == 1:
            p = d["product"]
            name = p.get("product_name_fr") or p.get("product_name")
            if name:
                return {"title": name, "subtitle": p.get("brands", ""), "cover_url": p.get("image_front_url", ""),
                        "category": guess_category(f"{p.get('categories', '')} {name}"),
                        "source": "openproductsfacts", "barcode": code}
    except Exception:
        pass
    return None


# ---------------------------------------------------------------- eBay (Browse API : annonces en cours)
_ebay_token = {"value": None, "exp": 0}


async def ebay_token(c):
    if not (cfg("EBAY_CLIENT_ID") and cfg("EBAY_CLIENT_SECRET")):
        return None
    if _ebay_token["value"] and _ebay_token["exp"] > time.time() + 60:
        return _ebay_token["value"]
    basic = base64.b64encode(f"{cfg("EBAY_CLIENT_ID")}:{cfg("EBAY_CLIENT_SECRET")}".encode()).decode()
    r = await c.post("https://api.ebay.com/identity/v1/oauth2/token",
                     headers={"Authorization": f"Basic {basic}", "Content-Type": "application/x-www-form-urlencoded"},
                     data={"grant_type": "client_credentials", "scope": "https://api.ebay.com/oauth/api_scope"})
    d = r.json()
    _ebay_token["value"] = d.get("access_token")
    _ebay_token["exp"] = time.time() + int(d.get("expires_in", 7200))
    return _ebay_token["value"]


async def ebay_search(c, q=None, gtin=None, limit=50):
    try:
        tok = await ebay_token(c)
        if not tok:
            return []
        params = {"limit": limit, "filter": "buyingOptions:{FIXED_PRICE|AUCTION}"}
        if gtin:
            params["gtin"] = gtin
        if q:
            params["q"] = q
        r = await c.get("https://api.ebay.com/buy/browse/v1/item_summary/search", params=params,
                        headers={"Authorization": f"Bearer {tok}", "X-EBAY-C-MARKETPLACE-ID": cfg("EBAY_MARKETPLACE")})
        return r.json().get("itemSummaries") or []
    except Exception:
        return []


async def ebay_identify(c, code):
    items = await ebay_search(c, gtin=code, limit=5)
    if not items:
        return None
    x = items[0]
    cat = " ".join(cc.get("categoryName", "") for cc in x.get("categories", []))
    return {"title": clean_title(x.get("title", "")), "cover_url": (x.get("image") or {}).get("imageUrl", ""),
            "category": guess_category(f"{cat} {x.get('title', '')}"), "source": "ebay", "barcode": code}


def price_stats(values):
    vals = sorted(v for v in values if v and v > 0)
    if not vals:
        return None
    if len(vals) >= 6:  # on coupe les extrêmes (lots, annonces farfelues)
        k = max(1, len(vals) // 10)
        vals = vals[k:-k]
    q = statistics.quantiles(vals, n=4) if len(vals) >= 4 else [vals[0], statistics.median(vals), vals[-1]]
    return {"low": round(q[0], 2), "median": round(statistics.median(vals), 2), "high": round(q[-1], 2), "count": len(vals)}


async def ebay_prices(c, q=None, gtin=None):
    items = await ebay_search(c, q=q, gtin=gtin, limit=60)
    vals = []
    for x in items:
        p = x.get("price") or {}
        if p.get("currency") == "EUR":
            try:
                vals.append(float(p["value"]))
            except Exception:
                pass
    st = price_stats(vals)
    if st:
        st["source"] = "eBay (annonces en cours)"
        st["kind"] = "asking"
    return st


# ---------------------------------------------------------------- Discogs prix
async def discogs_prices(c, release_id):
    if not (cfg("DISCOGS_TOKEN") and release_id and str(release_id).isdigit()):
        return None
    out = None
    try:
        r = await c.get(f"https://api.discogs.com/marketplace/stats/{release_id}", params={"curr_abbr": "EUR"},
                        headers=_discogs_headers())
        d = r.json()
        low = (d.get("lowest_price") or {}).get("value")
        if low:
            out = {"low": round(float(low), 2), "median": None, "high": None, "count": d.get("num_for_sale", 0),
                   "source": "Discogs (marketplace)", "kind": "asking"}
    except Exception:
        pass
    try:  # nécessite d'avoir rempli ses paramètres vendeur sur Discogs ; sinon ignoré
        r = await c.get(f"https://api.discogs.com/marketplace/price_suggestions/{release_id}", headers=_discogs_headers())
        if r.status_code == 200:
            d = r.json()
            vg = (d.get("Very Good Plus (VG+)") or {}).get("value")
            nm = (d.get("Near Mint (NM or M-)") or {}).get("value")
            if vg:
                out = out or {"low": None, "count": 0, "source": "Discogs", "kind": "asking"}
                out["median"] = round(float(vg), 2)
                out["high"] = round(float(nm), 2) if nm else None
                out["source"] = "Discogs (suggestion de prix)"
    except Exception:
        pass
    if out and out.get("median") is None:
        out["median"] = out["low"]
    return out


# ---------------------------------------------------------------- liens rapides
def quick_links(query: str, category: str = "", game: str = ""):
    q = quote_plus(query.strip())
    links = [
        {"id": "ebay_sold", "label": "eBay — ventes réussies", "url": f"https://www.ebay.fr/sch/i.html?_nkw={q}&LH_Sold=1&LH_Complete=1&_sop=13"},
        {"id": "leboncoin", "label": "Leboncoin", "url": f"https://www.leboncoin.fr/recherche?text={q}"},
        {"id": "vinted", "label": "Vinted", "url": f"https://www.vinted.fr/catalog?search_text={q}"},
    ]
    if category == "carte":
        g = {"pokemon": "Pokemon", "magic": "Magic", "yugioh": "YuGiOh"}.get(game, "Pokemon")
        links.insert(0, {"id": "cardmarket", "label": "Cardmarket", "url": f"https://www.cardmarket.com/fr/{g}/Products/Search?searchString={q}"})
    elif category in ("cd", "vinyle"):
        links.append({"id": "discogs", "label": "Discogs", "url": f"https://www.discogs.com/fr/search/?q={q}&type=all"})
    elif category in ("livre", "manga", "bd", "film", "jeu_video", "cd"):
        links.append({"id": "momox", "label": "Momox (rachat)", "url": f"https://www.momox.fr/offer/{q}" if query.isdigit() else f"https://www.momox-shop.fr/angebote?searchparam={q}"})
    links.append({"id": "rakuten", "label": "Rakuten", "url": f"https://fr.shopping.rakuten.com/search/{q}"})
    return links


# ---------------------------------------------------------------- API haut niveau
async def identify_barcode(code: str):
    code = re.sub(r"[^\dXx]", "", code)
    async with client() as c:
        if is_isbn(code):
            b = await books_by_isbn(c, code)
            if b:
                return b
        music, upc, opf, eb = await asyncio.gather(
            music_by_barcode(c, code), upcitemdb(c, code), openproductsfacts(c, code), ebay_identify(c, code))
        # priorité : musique (fiable) > upcitemdb > eBay > openproductsfacts
        best = None
        if music and music.get("category") in ("cd", "vinyle"):
            best = music
        for cand in (upc, eb, opf, music):
            if not best and cand:
                best = cand
        if best:
            # si une autre source a une meilleure catégorie / image, on complète
            for cand in (upc, eb, opf):
                if cand and best.get("category") == "autre" and cand.get("category") != "autre":
                    best["category"] = cand["category"]
                if cand and not best.get("cover_url") and cand.get("cover_url"):
                    best["cover_url"] = cand["cover_url"]
            if best.get("category") == "film":
                best = await tmdb_enrich(c, best)
            best["barcode"] = code
        return best


async def search_text(q: str, category: str = ""):
    async with client() as c:
        tasks = []
        if category in ("", "livre", "manga", "bd"):
            tasks.append(books_by_text(c, q))
        if category in ("", "cd", "vinyle"):
            tasks.append(music_by_text(c, q))
        if category in ("", "film"):
            tasks.append(films_by_text(c, q))
        results = await asyncio.gather(*tasks)
    out = []
    for lst in results:
        out.extend(lst)
    return out[:30]


async def estimate(item: dict):
    """Renvoie {'market': stats|None, 'sources': [...]} pour un objet (hors cartes)."""
    sources = []
    async with client() as c:
        tasks = []
        if item.get("source") == "discogs" and item.get("ref_external"):
            tasks.append(discogs_prices(c, item["ref_external"]))
        if item.get("barcode"):
            tasks.append(ebay_prices(c, gtin=item["barcode"]))
        query = " ".join(x for x in [item.get("title", ""), item.get("subtitle", "") if item.get("category") in ("cd", "vinyle") else ""] if x)
        if query:
            q = query
            if item.get("category") == "jeu_video" and item.get("platform"):
                q += " " + item["platform"]
            if item.get("volume") and item.get("category") in ("manga", "bd") and item["volume"] not in q:
                q += f" tome {item['volume']}"
            tasks.append(ebay_prices(c, q=clean_title(q)))
        res = await asyncio.gather(*tasks) if tasks else []
    for r in res:
        if r:
            sources.append(r)
    market = None
    # priorité : Discogs suggestion > eBay GTIN > eBay texte
    for s in sources:
        if s and s.get("median"):
            market = s
            break
    return {"market": market, "sources": sources}
