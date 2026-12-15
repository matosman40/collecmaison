"""Sources externes : identification des objets (code-barres / texte) et prix.

Toutes les sources sont gratuites. Certaines demandent une clé (gratuite) :
  cfg("DISCOGS_TOKEN"), cfg("EBAY_CLIENT_ID") + cfg("EBAY_CLIENT_SECRET"), cfg("TMDB_API_KEY"), POKEMONTCG_API_KEY.
Sans clé, la source est simplement ignorée.
"""
import asyncio
import base64
import html
import json
import os
import re
import statistics
import time
from urllib.parse import quote_plus

import httpx
import xml.etree.ElementTree as ET

from .catalog import guess_category

UA = "CollecMaison/1.0 (collection perso self-hosted)"
TIMEOUT = httpx.Timeout(10.0, connect=6.0)

from .config import get as cfg

MANGA_PUBLISHERS = ["glénat", "glenat", "kana", "pika", "ki-oon", "kioon", "kurokawa", "tonkam", "kazé", "kaze",
                    "panini manga", "soleil manga", "akata", "doki-doki", "meian", "mangetsu", "noeve", "kbooks",
                    "vega", "delcourt/tonkam", "crunchyroll", "hana", "taifu", "black box", "nobi nobi"]
KIDS_PUBLISHERS = ["nathan", "gallimard jeunesse", "hachette jeunesse", "hachette enfants", "école des loisirs", "ecole des loisirs", "bayard jeunesse", "fleurus",
                   "auzou", "milan", "père castor", "pere castor", "flammarion jeunesse", "casterman jeunesse", "lito", "usborne", "deux coqs d'or", "gautier-languereau",
                   "albin michel jeunesse", "pocket jeunesse", "rageot", "kaléidoscope", "mango jeunesse", "larousse jeunesse", "piccolia", "grund jeunesse", "lipstick"]
KIDS_WORDS = ["jeunesse", "juvenile", "children", "album jeunesse", "t'choupi", "tchoupi", "petit ours brun", "p'tit loup", "trotro", "peppa", "mes p'tits", "première lecture", "premières lectures"]
BABY_WORDS = ["tout-carton", "tout carton", "board book", "cartonné", "livre bain", "livre de bain", "livre tissu", "imagier", "à toucher", "mes premiers", "bébé", "baby", "sonore", "0-3 ans", "dès 6 mois", "dès 1 an"]
BD_PUBLISHERS = ["dupuis", "dargaud", "casterman", "le lombard", "lombard", "soleil", "bamboo", "delcourt",
                 "urban comics", "panini comics", "futuropolis", "glénat bd", "fluide glacial", "rue de sèvres"]


def services_status():
    return {
        "discogs": bool(cfg("DISCOGS_TOKEN")),
        "ebay": bool(cfg("EBAY_CLIENT_ID") and cfg("EBAY_CLIENT_SECRET")), "gemini": bool(cfg("GEMINI_API_KEY")),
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
def book_category(txt: str, pages: int = 0) -> str:
    t = (txt or "").lower()
    if any(p in t for p in MANGA_PUBLISHERS) or "manga" in t:
        return "manga"
    if any(w in t for w in BABY_WORDS) or (0 < pages <= 16 and any(p in t for p in KIDS_PUBLISHERS)):
        return "livre_bebe"
    if any(w in t for w in KIDS_WORDS) or any(p in t for p in KIDS_PUBLISHERS):
        return "livre_enfant"
    if any(p in t for p in BD_PUBLISHERS) or "comic" in t or "bande dessinée" in t or "bandes dessinées" in t:
        return "bd"
    return "livre"


def is_periodical(code: str) -> bool:
    """EAN des magazines : 977 (ISSN), 377 (presse française, codes Presstalis / MLP)."""
    c = re.sub(r"\D", "", code)
    return len(c) in (13, 15, 18) and (c.startswith("977") or c.startswith("377"))


def isbn_variants(code: str):
    """Renvoie (isbn13, isbn10) à partir d'un ISBN-10 ou -13."""
    c = re.sub(r"[^\dX]", "", code.upper())
    if len(c) == 10:
        core = "978" + c[:9]
        s = sum(int(d) * (1 if i % 2 == 0 else 3) for i, d in enumerate(core))
        return core + str((10 - s % 10) % 10), c
    if len(c) == 13 and c.startswith("978"):
        core = c[3:12]
        s = sum(int(d) * (10 - i) for i, d in enumerate(core))
        chk = (11 - s % 11) % 11
        return c, core + ("X" if chk == 10 else str(chk))
    return c, ""


def _clean_person(name: str) -> str:
    """« Asimov, Isaac (1920-1992). Auteur du texte » -> « Isaac Asimov »"""
    n = re.sub(r"\(.*?\)|\..*$", "", name or "").strip(" .,")
    if "," in n:
        last, first = [x.strip() for x in n.split(",", 1)]
        n = f"{first} {last}".strip()
    return n


async def _ol_books(c, isbns):
    keys = ",".join(f"ISBN:{i}" for i in isbns if i)
    r = await c.get("https://openlibrary.org/api/books", params={"bibkeys": keys, "format": "json", "jscmd": "data"}, timeout=18)
    data = r.json()
    for i in isbns:
        d = data.get(f"ISBN:{i}")
        if d and d.get("title"):
            return {"title": d["title"] + (f" — {d['subtitle']}" if d.get("subtitle") else ""),
                    "subtitle": ", ".join(a.get("name", "") for a in d.get("authors", [])),
                    "publisher": ", ".join(p.get("name", "") for p in d.get("publishers", [])),
                    "year": (re.findall(r"\d{4}", d.get("publish_date", "")) or [""])[0],
                    "cover_url": (d.get("cover") or {}).get("large") or (d.get("cover") or {}).get("medium", ""),
                    "_subjects": " ".join(s.get("name", "") for s in d.get("subjects", [])),
                    "extra": {"pages": d.get("number_of_pages") or ""}, "source": "openlibrary"}
    return None


async def _ol_search(c, isbns):
    for i in isbns:
        if not i:
            continue
        r = await c.get("https://openlibrary.org/search.json", params={"isbn": i, "fields": "title,author_name,publisher,first_publish_year,cover_i,subject", "limit": 1}, timeout=18)
        docs = r.json().get("docs") or []
        if docs:
            d = docs[0]
            return {"title": d.get("title", ""), "subtitle": ", ".join((d.get("author_name") or [])[:3]),
                    "publisher": ", ".join((d.get("publisher") or [])[:1]), "year": str(d.get("first_publish_year") or ""),
                    "cover_url": f"https://covers.openlibrary.org/b/id/{d['cover_i']}-L.jpg" if d.get("cover_i") else "",
                    "_subjects": " ".join((d.get("subject") or [])[:10]), "source": "openlibrary"}
    return None


async def gbooks(c, params, **kw):
    """Appel Google Books avec la clé des Réglages ; si la clé est refusée (mal copiée, API non activée),
    on réessaie sans clé pour ne pas perdre la source."""
    key = cfg("GOOGLE_BOOKS_API_KEY").strip() if cfg("GOOGLE_BOOKS_API_KEY") else ""
    url = "https://www.googleapis.com/books/v1/volumes"
    if key:
        r = await c.get(url, params={**params, "key": key}, **kw)
        if r.status_code not in (400, 401, 403):
            return r
    return await c.get(url, params=params, **kw)


async def _google(c, isbns):
    for i in isbns:
        if not i:
            continue
        r = await gbooks(c, {"q": f"isbn:{i}"})
        items = r.json().get("items") or []
        if items:
            v = items[0]["volumeInfo"]
            return {"title": v.get("title", "") + (f" — {v['subtitle']}" if v.get("subtitle") else ""),
                    "subtitle": ", ".join(v.get("authors", [])), "publisher": v.get("publisher", ""),
                    "year": (v.get("publishedDate") or "")[:4],
                    "cover_url": (v.get("imageLinks") or {}).get("thumbnail", "").replace("http://", "https://"),
                    "_subjects": " ".join(v.get("categories", [])), "source": "googlebooks",
                    "extra": {"summary": re.sub(r"<[^>]+>", "", v.get("description", "")), "pages": v.get("pageCount") or "",
                              "genres": ", ".join(v.get("categories", [])), "language": {"fr": "Français", "en": "Anglais", "ja": "Japonais"}.get(v.get("language", ""), ""),
                              "g_rating": v.get("averageRating") or "", "g_rating_count": v.get("ratingsCount") or ""}}
    return None


async def ol_rating(c, isbn: str):
    """Note moyenne (sur 5) des lecteurs d'Open Library pour l'œuvre de cet ISBN : gratuit, sans clé."""
    try:
        r = await c.get(f"https://openlibrary.org/isbn/{isbn}.json", timeout=12)
        w = ((r.json().get("works") or [{}])[0]).get("key", "") if r.status_code == 200 else ""
        if not w:
            return None
        s = (await c.get(f"https://openlibrary.org{w}/ratings.json", timeout=12)).json().get("summary") or {}
        if s.get("average") and s.get("count"):
            return {"value": round(float(s["average"]), 2), "scale": 5, "count": s["count"], "source": "Open Library"}
    except Exception:
        pass
    return None


async def _bnf(c, isbns):
    """Catalogue de la Bibliothèque nationale de France : excellent pour les livres français, sans clé."""
    for i in isbns:
        if not i:
            continue
        title, x = None, ""
        for q in (f'bib.isbn adj "{i}"', f'bib.anywhere all "{i}"'):
            r = await c.get("https://catalogue.bnf.fr/api/SRU", params={"version": "1.2", "operation": "searchRetrieve",
                            "query": q, "recordSchema": "dublincore", "maximumRecords": "1"}, timeout=15,
                            headers={"Accept": "application/xml"})
            x = r.text
            title = re.search(r"<dc:title>(.*?)</dc:title>", x, re.S)
            if title:
                break
        if not title:
            continue
        get = lambda tag: [html.unescape(m.strip()) for m in re.findall(rf"<dc:{tag}>(.*?)</dc:{tag}>", x, re.S)]
        t = html.unescape(title.group(1)).split(" / ")[0].split(" : ")[0].strip()
        creators = [_clean_person(p) for p in get("creator")]
        pub = (get("publisher") or [""])[0]
        pub = re.sub(r"\s*\(.*?\)", "", pub).split(" : ")[0].strip()
        year = (re.findall(r"\d{4}", " ".join(get("date"))) or [""])[0]
        desc = " ".join(d for d in get("description") if len(d) > 60)
        return {"title": t, "subtitle": ", ".join(dict.fromkeys(p for p in creators if p))[:120], "publisher": pub, "year": year,
                "_subjects": " ".join(get("subject")) + " " + " ".join(get("description")), "source": "bnf",
                "extra": {"summary": desc[:1500]} if desc else {}}
    return None


# ---- préfixes ISBN des éditeurs français courants (indice quand aucune base ne connaît le livre)
ISBN_PUBLISHERS = {
    "9782723": "Glénat", "9782344": "Glénat", "9782505": "Kana / Dargaud", "9782845": "Pika",
    "9782355": "Ki-oon", "9782351": "Kurokawa", "9782368": "Kurokawa", "9782840": "Delcourt / Tonkam", "9782756": "Delcourt",
    "9782877": "Soleil", "9782302": "Soleil", "9782203": "Casterman", "9782800": "Dupuis", "9782803": "Le Lombard",
    "9782070": "Gallimard", "9782075": "Gallimard Jeunesse", "9782092": "Nathan", "9782010": "Hachette", "9782012": "Hachette",
    "9782253": "Le Livre de Poche", "9782266": "Pocket", "9782290": "J'ai lu", "9782226": "Albin Michel", "9782020": "Seuil",
    "9782246": "Grasset", "9782080": "Flammarion", "9782081": "Flammarion", "9782211": "L'École des loisirs", "9782747": "Bayard Jeunesse",
}


def publisher_from_isbn(isbn13: str) -> str:
    for n in (7, 6):
        if isbn13[:n] in ISBN_PUBLISHERS:
            return ISBN_PUBLISHERS[isbn13[:n]]
    return ""


async def _sudoc(c, isbns):
    """SUDOC (catalogue des bibliothèques universitaires françaises, ABES) : gratuit, sans clé, très complet en manga/BD
    (série, n° de tome, sous-titre, collection, prix éditeur)."""
    for i in isbns:
        if not i:
            continue
        r = await c.get(f"https://www.sudoc.fr/services/isbn2ppn/{i}&format=text/json", timeout=12)
        if r.status_code != 200:
            continue
        res = (r.json().get("sudoc") or {}).get("query", {}).get("result")
        if isinstance(res, list):
            res = res[0] if res else None
        ppn = (res or {}).get("ppn")
        if not ppn:
            continue
        x = (await c.get(f"https://www.sudoc.fr/{ppn}.xml", timeout=12, headers={"Accept": "application/xml"})).text
        root = ET.fromstring(x.encode("utf-8") if isinstance(x, str) else x)

        def sub(tag, code, ind1=None, first=True):
            vals = []
            for df in root.iter("datafield"):
                if df.get("tag") != tag or (ind1 and df.get("ind1") != ind1):
                    continue
                for sf in df.iter("subfield"):
                    if sf.get("code") == code and (sf.text or "").strip():
                        vals.append(sf.text.strip())
            return (vals[0] if vals else "") if first else vals

        series, num, part, sub_e = sub("200", "a"), sub("200", "h"), sub("200", "i"), sub("200", "e")
        if not series:
            continue
        title = series
        if num:
            title += f" — Tome {num}"
        if part or sub_e:
            title += f" : {part or sub_e}"
        authors = []
        for tag in ("700", "701", "702"):
            for df in root.iter("datafield"):
                if df.get("tag") == tag:
                    d = {sf.get("code"): (sf.text or "").strip() for sf in df.iter("subfield")}
                    if d.get("a") and d.get("4", "070") in ("070", "440", "") or tag == "700":
                        authors.append(f"{d.get('b', '')} {d.get('a', '')}".strip())
        pub = sub("214", "c") or sub("210", "c")
        date = sub("214", "d") or sub("210", "d")
        colls = [v for v in sub("225", "a", first=False) if v.lower() != series.lower()]
        pages = re.search(r"(\d+)\s*p", sub("215", "a") or "")
        price = re.search(r"([\d,.]+)\s*(?:EUR|€)", sub("010", "d") or "")
        extra = {"series": sub("461", "t") or sub("225", "a") or series, "pages": pages.group(1) if pages else "",
                 "summary": sub("330", "a"), "collection": ", ".join(colls), "language": "Français" if sub("101", "a") == "fre" else ""}
        if price:
            extra["retail_price"] = price.group(1).replace(",", ".")
        return {"title": title, "subtitle": ", ".join(dict.fromkeys(a for a in authors if a))[:120], "publisher": pub,
                "year": (re.findall(r"\d{4}", date) or [""])[0], "volume": num,
                "_subjects": f"{' '.join(colls)} {sub('676', 'a')} {sub('606', 'a')}" + (" manga" if "741.5" in sub("676", "a") and ("manga" in " ".join(colls).lower() or "japonais" in sub("200", "g").lower()) else ""),
                "source": "sudoc", "extra": {k: v for k, v in extra.items() if v}}
    return None


INV = "https://inventaire.io"


async def _inventaire(c, isbns):
    """Inventaire.io (base libre et collaborative, liée à Wikidata) : beaucoup de mangas et BD en français."""
    i13 = isbns[0]
    r = await c.get(f"{INV}/api/entities/by-uris", params={"uris": f"isbn:{i13}"}, timeout=12)
    ents = (r.json().get("entities") or {})
    ed = next(iter(ents.values()), None)
    if not ed:
        return None
    cl = ed.get("claims") or {}
    one = lambda k: (cl.get(k) or [""])[0]
    title = one("wdt:P1476") or next(iter((ed.get("labels") or {}).values()), "")
    if not title:
        return None
    work_uri, pub_uri = one("wdt:P629"), one("wdt:P123")
    labels, work = {}, {}
    uris = [u for u in (work_uri, pub_uri) if u]
    if uris:
        r2 = await c.get(f"{INV}/api/entities/by-uris", params={"uris": "|".join(uris)}, timeout=12)
        got = r2.json().get("entities") or {}
        work = got.get(work_uri) or next((e for u, e in got.items() if u == (r2.json().get("redirects") or {}).get(work_uri)), {}) or {}
        for u, e in got.items():
            labels[u] = (e.get("labels") or {}).get("fr") or next(iter((e.get("labels") or {}).values()), "")
    wcl = work.get("claims") or {}
    more = [u for u in (wcl.get("wdt:P50") or [])[:3] + (wcl.get("wdt:P179") or [])[:1]]
    if more:
        r3 = await c.get(f"{INV}/api/entities/by-uris", params={"uris": "|".join(more), "attributes": "labels"}, timeout=12)
        for u, e in (r3.json().get("entities") or {}).items():
            labels[u] = (e.get("labels") or {}).get("fr") or next(iter((e.get("labels") or {}).values()), "")
    img = one("invp:P2")
    series = labels.get((wcl.get("wdt:P179") or [""])[0], "")
    return {"title": title + (f" — {one('wdt:P1680')}" if one("wdt:P1680") else ""),
            "subtitle": ", ".join(labels.get(a, "") for a in (wcl.get("wdt:P50") or [])[:3] if labels.get(a)),
            "publisher": labels.get(pub_uri, ""), "year": (one("wdt:P577") or "")[:4],
            "volume": (wcl.get("wdt:P1545") or [""])[0],
            "cover_url": f"{INV}/img/entities/{img}" if img else "",
            "_subjects": " ".join(labels.values()) + (" manga" if "wd:Q21198342" in (wcl.get("wdt:P31") or []) + (wcl.get("wdt:P136") or []) or "wd:Q8274" in (wcl.get("wdt:P136") or []) else ""),
            "source": "inventaire", "extra": {"series": series} if series else {}}


def series_name(title: str) -> str:
    """« Bleach — Tome 8 : The blade and me » -> « Bleach »"""
    t = re.split(r"\s+[—–-]\s+|\s*:\s*|,?\s*(?:tome|t\.|vol\.?|volume)\s*\d+", title or "", flags=re.I)[0]
    return re.sub(r"\s+\d{1,3}$", "", t).strip(" -–—,")


async def manga_info(c, series: str):
    """Fiche de la série : AniList (GraphQL, gratuit, sans clé), puis MangaDex en secours (résumé souvent en français)."""
    if not series:
        return None
    q = """query($s:String){Media(search:$s,type:MANGA,sort:SEARCH_MATCH){id title{romaji english native} description(asHtml:false)
      genres status volumes chapters averageScore startDate{year} coverImage{extraLarge large} siteUrl}}"""
    try:
        r = await c.post("https://graphql.anilist.co", json={"query": q, "variables": {"s": series}}, timeout=10)
        m = (r.json().get("data") or {}).get("Media")
        if m:
            st = {"FINISHED": "Terminée", "RELEASING": "En cours", "HIATUS": "En pause", "CANCELLED": "Arrêtée", "NOT_YET_RELEASED": "À paraître"}
            return {"series": (m.get("title") or {}).get("romaji") or series, "original_title": (m.get("title") or {}).get("native", ""),
                    "summary_en": re.sub(r"<[^>]+>|\(Source:.*?\)", "", m.get("description") or "").strip(),
                    "genres": ", ".join(m.get("genres") or []), "status": st.get(m.get("status"), ""),
                    "volumes_total": m.get("volumes") or "", "score": f"{m['averageScore']}/100" if m.get("averageScore") else "",
                    "series_year": (m.get("startDate") or {}).get("year") or "", "cover": (m.get("coverImage") or {}).get("extraLarge", ""),
                    "anilist": m.get("siteUrl", ""), "source": "anilist"}
    except Exception:
        pass
    try:
        r = await c.get("https://api.mangadex.org/manga", params={"title": series, "limit": 1, "includes[]": "cover_art"}, timeout=10)
        d = (r.json().get("data") or [None])[0]
        if d:
            a = d["attributes"]
            cov = next((x for x in d.get("relationships", []) if x.get("type") == "cover_art"), None)
            return {"series": (a.get("title") or {}).get("en") or series, "summary": (a.get("description") or {}).get("fr", ""),
                    "summary_en": (a.get("description") or {}).get("en", ""),
                    "genres": ", ".join(t["attributes"]["name"].get("en", "") for t in a.get("tags", []) if t["attributes"].get("group") == "genre"),
                    "status": {"completed": "Terminée", "ongoing": "En cours", "hiatus": "En pause", "cancelled": "Arrêtée"}.get(a.get("status"), ""),
                    "volumes_total": a.get("lastVolume") or "", "series_year": a.get("year") or "",
                    "cover": f"https://uploads.mangadex.org/covers/{d['id']}/{cov['attributes']['fileName']}" if cov and cov.get("attributes") else "",
                    "source": "mangadex"}
    except Exception:
        pass
    return None


def apply_manga_info(res: dict, mi: dict):
    ex = res.setdefault("extra", {})
    if not ex.get("summary"):
        ex["summary"] = mi.get("summary") or mi.get("summary_en", "")
    for k in ("genres", "status", "volumes_total", "score", "original_title", "series_year"):
        if mi.get(k) and not ex.get(k):
            ex[k] = str(mi[k])
    ex.setdefault("series", mi.get("series", ""))
    if not res.get("cover_url") and mi.get("cover"):
        res["cover_url"] = mi["cover"]


async def _cover_for(c, isbn13, isbn10):
    for url in ([f"https://covers.openlibrary.org/b/isbn/{isbn13}-L.jpg?default=false"] +
                ([f"https://images-na.ssl-images-amazon.com/images/P/{isbn10}.08.LZZZZZZZ.jpg"] if isbn10 else [])):
        try:
            r = await c.get(url, timeout=8)
            if r.status_code == 200 and len(r.content) > 2000 and r.headers.get("content-type", "").startswith("image"):
                return url.replace("?default=false", "")
        except Exception:
            pass
    return ""


LAST_DIAG: dict = {}


async def gather_fast(coros, grace=1.5, hard=7.0):
    """Lance toutes les sources en parallèle et rend la main dès qu'un résultat est là (+ un court délai de grâce pour les autres),
    au lieu d'attendre la source la plus lente : une source en panne ne ralentit plus le scan."""
    tasks = [asyncio.ensure_future(x) for x in coros]
    pending = set(tasks)
    loop = asyncio.get_event_loop()
    start, first = loop.time(), None
    while pending:
        now = loop.time()
        left = hard - (now - start) if first is None else min(hard - (now - start), grace - (now - first))
        if left <= 0:
            break
        done, pending = await asyncio.wait(pending, timeout=left, return_when=asyncio.FIRST_COMPLETED)
        if first is None and any(not t.cancelled() and t.exception() is None and isinstance(t.result(), dict) and t.result().get("title") for t in done):
            first = loop.time()
    for t in pending:
        t.cancel()
    out = []
    for t in tasks:
        if t.cancelled() or not t.done():
            out.append(asyncio.TimeoutError())
        else:
            out.append(t.exception() or t.result())
    return out


async def book_candidates(c, isbn):
    """Les fiches de chaque source pour cet ISBN (liste) et l'état de chaque source (dict)."""
    isbn13, isbn10 = isbn_variants(isbn)
    isbns = [isbn13, isbn10]
    names = ("Open Library", "Open Library (recherche)", "Google Books", "BnF", "SUDOC", "Inventaire")
    results = await gather_fast([_ol_books(c, isbns), _ol_search(c, isbns), _google(c, isbns), _bnf(c, isbns), _sudoc(c, isbns), _inventaire(c, isbns)])
    diag = {}
    for n, r in zip(names, results):
        diag[n] = "trouvé" if isinstance(r, dict) else ("rien" if r is None else f"erreur ({type(r).__name__})")
    LAST_DIAG[isbn13] = diag
    return [r for r in results if isinstance(r, dict) and r.get("title")], diag


async def books_by_isbn(c, isbn):
    isbn13, isbn10 = isbn_variants(isbn)
    found, diag = await book_candidates(c, isbn)
    results = found
    if not found:
        return None
    # le titre et l'auteur de la 1re source fiable, le reste complété par les autres
    order = {"sudoc": 0, "googlebooks": 1, "bnf": 2, "inventaire": 3, "openlibrary": 4}
    found.sort(key=lambda r: order.get(r["source"], 9))
    res = dict(found[0])
    res["extra"] = dict(res.get("extra") or {})
    for other in found[1:]:
        for k, v in other.items():
            if k == "extra":
                for ek, ev in (v or {}).items():
                    if ev and not res["extra"].get(ek):
                        res["extra"][ek] = ev
            elif v and not res.get(k):
                res[k] = v
        res["_subjects"] = f"{res.get('_subjects', '')} {other.get('_subjects', '')}"
    from . import bookcheck as _bk
    votes = _bk.consensus(found)  # vote pondéré : l'éditeur, l'auteur, l'année… confirmés par plusieurs sources l'emportent
    for k in ("subtitle", "publisher", "year"):
        if votes.get(k) and (votes[k]["agree"] >= 2 or not res.get(k)):
            res[k] = votes[k]["value"]
    if votes.get("pages") and votes["pages"]["agree"] >= 2:
        res["extra"]["pages"] = votes["pages"]["value"]
    if votes.get("title") and votes["title"]["agree"] >= 2 and votes["title"]["sources"][0] != found[0]["source"]:
        res["title"] = next((f["title"] for f in found if f["source"] == votes["title"]["sources"][0]), res["title"])
    res["confidence"] = _bk.confidence(votes, len(found), _bk.isbn_valid(isbn13))
    big = await _cover_for(c, isbn13, isbn10)
    if big:
        res["cover_url"] = big
    txt = f"{res.get('publisher', '')} {res.get('_subjects', '')} {res.get('title', '')} {res.get('extra', {}).get('genres', '')}".lower()
    res["category"] = book_category(txt, int(res.get("extra", {}).get("pages") or 0))
    for t in ([] if res.get("volume") else [res["title"]] + [f["title"] for f in found[1:]]):  # le n° de tome est souvent dans le titre d'une seule source
        m = re.search(r"(?:tome|t\.|vol\.?|volume)\s*(\d+)", t, re.I) or re.search(r"\b(\d{1,3})$", t)
        if m:
            res["volume"] = m.group(1)
            break
    if not res.get("publisher"):
        res["publisher"] = publisher_from_isbn(isbn13)
    if res["category"] == "livre" and publisher_from_isbn(isbn13) in ("Glénat", "Kana / Dargaud", "Pika", "Ki-oon", "Kurokawa", "Delcourt / Tonkam") \
            and re.search(r"(?i)manga|shonen|shōnen|seinen|shojo|shôjo|741\.5", txt):
        res["category"] = "manga"
    if res["category"] == "manga":
        try:
            mi = await manga_info(c, res.get("extra", {}).get("series") or series_name(res["title"]))
            if mi:
                apply_manga_info(res, mi)
                res["sources_found"] = [f["source"] for f in found] + [mi["source"]]
                diag["Fiche série (AniList/MangaDex)"] = "trouvé"
        except Exception:
            pass
    res.pop("_subjects", None)
    res["barcode"] = isbn13
    res.setdefault("sources_found", [f["source"] for f in found])
    return res


async def books_by_text(c, q):
    out = []
    try:
        r = await gbooks(c, {"q": q, "maxResults": 12, "langRestrict": "fr"})
        for it in r.json().get("items") or []:
            v = it["volumeInfo"]
            ids = {i["type"]: i["identifier"] for i in v.get("industryIdentifiers", [])}
            out.append({
                "title": v.get("title", ""), "subtitle": ", ".join(v.get("authors", [])),
                "publisher": v.get("publisher", ""), "year": (v.get("publishedDate") or "")[:4],
                "cover_url": (v.get("imageLinks") or {}).get("thumbnail", "").replace("http://", "https://"),
                "barcode": ids.get("ISBN_13", ids.get("ISBN_10", "")), "source": "googlebooks",
                "category": book_category(f"{v.get('publisher', '')} {' '.join(v.get('categories', []))} {v.get('title', '')}", v.get("pageCount") or 0),
            })
    except Exception:
        pass
    if not out:  # secours : Open Library (gratuit, sans clé)
        try:
            r = await c.get("https://openlibrary.org/search.json", params={"q": q, "limit": 8, "fields": "title,author_name,publisher,first_publish_year,cover_i,isbn,subject"}, timeout=15)
            for d in r.json().get("docs") or []:
                isb = next((i for i in d.get("isbn") or [] if len(i) == 13 and i.startswith("978")), "")
                out.append({"title": d.get("title", ""), "subtitle": ", ".join((d.get("author_name") or [])[:2]),
                            "publisher": ", ".join((d.get("publisher") or [])[:1]), "year": str(d.get("first_publish_year") or ""),
                            "cover_url": f"https://covers.openlibrary.org/b/id/{d['cover_i']}-M.jpg" if d.get("cover_i") else "",
                            "barcode": isb, "source": "openlibrary",
                            "category": book_category(f"{' '.join((d.get('publisher') or [])[:3])} {' '.join((d.get('subject') or [])[:8])} {d.get('title', '')}")})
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


def _simil(a, b):
    na = set(re.findall(r"[a-z0-9]+", re.sub(r"[àâä]", "a", re.sub(r"[éèêë]", "e", (a or "").lower()))))
    nb = set(re.findall(r"[a-z0-9]+", re.sub(r"[àâä]", "a", re.sub(r"[éèêë]", "e", (b or "").lower()))))
    return len(na & nb) / max(1, len(na | nb))


async def itunes_movie(c, title: str, year: str = ""):
    """Fiche d'un film (ou d'une saison de série) sur l'iTunes Store : gratuit, sans clé, affiches en haute définition
    (ce sont les mêmes qu'Apple TV)."""
    t = clean_title(re.sub(r"(?i)\b(version longue|édition longue|extended|director'?s cut|4k|hd)\b", " ", title or ""))
    if not t:
        return None
    serie = re.search(r"(?i)\b(saison|season|intégrale|integrale|série|serie)\b", title or "")
    params = {"term": t, "country": "fr", "lang": "fr_fr", "limit": 15}
    params.update({"media": "tvShow", "entity": "tvSeason"} if serie else {"media": "movie", "entity": "movie"})
    try:
        r = await c.get("https://itunes.apple.com/search", params=params, timeout=12)
        res = r.json().get("results") or []
    except Exception:
        return None
    best, bs = None, 0.0
    for x in res:
        name = x.get("trackName") or x.get("collectionName") or ""
        sc = _simil(t, name)
        y = (x.get("releaseDate") or "")[:4]
        if year and y == str(year):
            sc += 0.35
        elif year and y and y.isdigit() and str(year).isdigit() and abs(int(y) - int(year)) <= 1:
            sc += 0.15
        if sc > bs:
            best, bs = x, sc
    if not best or bs < 0.34:
        return None
    art = (best.get("artworkUrl100") or "").replace("100x100bb", "600x900bb").replace("100x100", "600x900")
    return {"title": best.get("trackName") or best.get("collectionName") or t, "year": (best.get("releaseDate") or "")[:4],
            "cover_url": art, "summary": best.get("longDescription") or best.get("description") or "",
            "genres": best.get("primaryGenreName", ""), "director": best.get("artistName", ""),
            "duration": round((best.get("trackTimeMillis") or 0) / 60000) or "", "store_url": best.get("trackViewUrl") or best.get("collectionViewUrl") or ""}


GENRES_FR = {"Action": "Action", "Adventure": "Aventure", "Animation": "Animation", "Biography": "Biopic", "Comedy": "Comédie", "Crime": "Policier",
             "Documentary": "Documentaire", "Drama": "Drame", "Family": "Famille", "Fantasy": "Fantastique", "History": "Histoire", "Horror": "Horreur",
             "Music": "Musique", "Musical": "Comédie musicale", "Mystery": "Mystère", "Romance": "Romance", "Sci-Fi": "Science-fiction", "Sport": "Sport",
             "Thriller": "Thriller", "War": "Guerre", "Western": "Western", "Short": "Court métrage", "Reality-TV": "Téléréalité", "Talk-Show": "Talk-show",
             "Supernatural": "Surnaturel", "Psychological": "Psychologique", "Slice of Life": "Tranche de vie", "Mecha": "Mecha", "Sports": "Sport",
             "Science Fiction": "Science-fiction", "Fiction": "Fiction", "Comics & Graphic Novels": "BD & romans graphiques", "Juvenile Fiction": "Jeunesse"}


def genres_fr(txt: str) -> str:
    parts = [p.strip() for p in re.split(r"[,/|]", txt or "") if p.strip()]
    return ", ".join(dict.fromkeys(GENRES_FR.get(p, p) for p in parts))


OMDB_STATE = {"error": ""}


async def omdb(c, title: str = "", year: str = "", imdb_id: str = "", kind: str = ""):
    """Notes IMDb / Metacritic / Rotten Tomatoes (OMDb, clé gratuite). kind : film | serie (aide à départager les homonymes)."""
    key = (cfg("OMDB_API_KEY") or "").strip()
    if not key:
        return None
    base = {"apikey": key, "plot": "short"}
    tries = []
    if imdb_id:
        tries.append({**base, "i": imdb_id})
    t = clean_title(re.sub(r"(?i)\b(version longue|édition longue|extended|saison \d+|season \d+|intégrale|integrale|coffret)\b", "", title or ""))
    if t:
        tp = {"movie": "movie", "film": "movie", "serie": "series"}.get(kind, "")
        if year:
            tries.append({**base, "t": t, "y": str(year), **({"type": tp} if tp else {})})
        tries.append({**base, "t": t, **({"type": tp} if tp else {})})
        if tp:
            tries.append({**base, "t": t})
    d = {}
    for params in tries:
        try:
            r = await c.get("https://www.omdbapi.com/", params=params, timeout=12)
            d = r.json()
        except Exception:
            return None
        if d.get("Response") == "True":
            OMDB_STATE["error"] = ""
            # garde-fou : une recherche par titre ne doit pas ramener une autre œuvre (titre sans rapport, film pour une série…)
            if "i" not in params and d.get("Title") and _simil(t, d["Title"]) < 0.34 and _simil(title or "", d["Title"]) < 0.34:
                d = {}
                continue
            break
        err = str(d.get("Error") or "")
        if "API key" in err or "limit" in err.lower():
            OMDB_STATE["error"] = "clé OMDb refusée" if "API key" in err else "limite quotidienne OMDb atteinte (1 000/jour)"
            return {"_error": OMDB_STATE["error"]}
    if d.get("Response") != "True":
        return None
    rt = next((r["Value"] for r in d.get("Ratings") or [] if r.get("Source") == "Rotten Tomatoes"), "")
    na = lambda v: "" if v in (None, "N/A") else v
    return {"imdb_id": na(d.get("imdbID")), "imdb_rating": na(d.get("imdbRating")), "imdb_votes": na(d.get("imdbVotes")),
            "metascore": na(d.get("Metascore")), "rt_rating": rt, "genres_en": na(d.get("Genre")), "rated": na(d.get("Rated")),
            "director": na(d.get("Director")), "actors": na(d.get("Actors")), "runtime": re.sub(r"\D", "", (na(d.get("Runtime")) or "").split(" ")[0]),
            "plot_en": na(d.get("Plot")), "awards": na(d.get("Awards")), "year": (na(d.get("Year")) or "")[:4], "type": na(d.get("Type")),
            "writer": na(d.get("Writer")), "country": na(d.get("Country")), "language": na(d.get("Language")), "seasons": na(d.get("totalSeasons")),
            "released": na(d.get("Released")), "poster": na(d.get("Poster")), "title": na(d.get("Title"))}


async def films_by_text(c, q):
    if not cfg("TMDB_API_KEY"):
        f = await itunes_movie(c, q)
        return [{"title": f["title"], "year": f["year"], "cover_url": f["cover_url"], "subtitle": f["director"], "category": "film", "source": "itunes"}] if f else []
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
    """Bases ouvertes Open*Facts : objets, alimentaire, cosmétiques, animaux (interrogées ensemble)."""
    hosts = ["world.openproductsfacts.org", "world.openfoodfacts.org", "world.openbeautyfacts.org", "world.openpetfoodfacts.org"]

    async def one(h):
        r = await c.get(f"https://{h}/api/v2/product/{code}.json", params={"fields": "product_name,product_name_fr,brands,image_front_url,image_url,categories,quantity"}, timeout=10)
        d = r.json()
        if d.get("status") == 1:
            p = d.get("product") or {}
            name = p.get("product_name_fr") or p.get("product_name")
            if name:
                return {"title": name + (f" ({p['quantity']})" if p.get("quantity") else ""), "subtitle": (p.get("brands") or "").split(",")[0],
                        "cover_url": p.get("image_front_url") or p.get("image_url", ""), "category": guess_category(f"{p.get('categories', '')} {name}"),
                        "source": h.split(".")[1], "barcode": code}
        return None

    for res in await asyncio.gather(*[one(h) for h in hosts], return_exceptions=True):
        if isinstance(res, dict):
            return res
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
    elif category in ("livre", "manga", "bd", "livre_enfant", "livre_bebe", "film", "jeu_video", "cd"):
        links.append({"id": "momox", "label": "Momox (rachat)", "url": f"https://www.momox.fr/offer/{q}" if query.isdigit() else f"https://www.momox-shop.fr/angebote?searchparam={q}"})
    links.append({"id": "rakuten", "label": "Rakuten", "url": f"https://fr.shopping.rakuten.com/search/{q}"})
    return links


# ---------------------------------------------------------------- API haut niveau
# ---------------------------------------------------------------- recherche web de secours (tous objets)
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
_NOISE = re.compile(r"(?i)^(amazon(\.fr)?|fnac|cultura|e\.?leclerc|decitre|babelio|rakuten|ebay|leboncoin|vinted|cdiscount|momox.*|recyclivre|label emma[uü]s|gibert.*|"
                    r"chasse aux livres|abebooks|google (books|livres)|open library|carrefour|auchan|micromania|boulanger|darty|king jouet|joueclub|la grande récré|"
                    r"philibert|bol\.com|walmart|target|ean.*|isbn.*|gtin.*|upc.*|code[- ]barre.*|barcode.*|prix.*|achat.*|acheter.*|livraison.*|neuf.*|occasion.*|"
                    r"livre|livres|poche|broché|book|books|dvd|blu-?ray|jeux vidéo|jeu vidéo|jouets?|cd|vinyle|.*\.(com|fr|de|co\.uk|net|org))$")


def _web_titles_to_name(titles, code):
    from collections import Counter
    names = []
    for t in titles:
        t = re.sub(r"\b\d{8,14}\b|\b\d{1,2}-\d{2}-\d{5,6}-[\dX]\b", " ", t)
        parts = [re.sub(r":\s*$", "", p.split(": 97")[0]).strip(" .,;-–—|·") for p in re.split(r"\s+[-|–—·]\s+|\s*\|\s*", t)]
        parts = [p for p in parts if len(p) >= 3 and not _NOISE.match(p) and not re.fullmatch(r"[\d\s\W]+", p)]
        if parts:
            names.append(parts)
    if not names:
        return None, None
    norm_ = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    cnt = Counter(norm_(p[0]) for p in names)
    best_key, _ = cnt.most_common(1)[0]
    best = next(p for p in names if norm_(p[0]) == best_key)
    # deuxième segment le plus fréquent (souvent l'auteur / la marque)
    sub = Counter(norm_(p[1]) for p in names if len(p) > 1 and norm_(p[0]) == best_key)
    second = ""
    if sub:
        k = sub.most_common(1)[0][0]
        second = next(p[1] for p in names if len(p) > 1 and norm_(p[1]) == k)
    return best[0], second


async def web_identify(c, code):
    """Cherche le code sur plusieurs moteurs (Bing, DuckDuckGo, Mojeek, Yahoo), déduit le nom de l'objet des titres,
    puis ouvre la page d'un magasin pour récupérer le vrai nom, la photo, la marque et le prix neuf."""
    from urllib.parse import unquote, urlparse, parse_qs
    h = {"User-Agent": BROWSER_UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.6"}
    strip = lambda t: html.unescape(re.sub(r"<[^>]+>", "", t or "")).strip()

    async def bing():
        r = await c.get("https://www.bing.com/search", params={"q": code, "setlang": "fr", "cc": "FR"}, timeout=12,
                        headers={**h, "Cookie": "SRCHHPGUSR=SRCHLANG=fr; _EDGE_CD=m=fr-fr; BCP=AD=1&AL=1&SM=1"})
        return [(strip(t), u) for u, t in re.findall(r'<li class="b_algo".*?<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>', r.text, re.S)]

    async def ddg():
        r = await c.get("https://html.duckduckgo.com/html/", params={"q": code, "kl": "fr-fr"}, headers=h, timeout=12)
        out = []
        for u, t in re.findall(r'class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', r.text, re.S) + [(u, t) for t, u in []]:
            q = parse_qs(urlparse(html.unescape(u)).query).get("uddg")
            out.append((strip(t), unquote(q[0]) if q else html.unescape(u)))
        if not out:  # l'ordre des attributs varie
            out = [(strip(t), "") for t in re.findall(r'class="result__a"[^>]*>(.*?)</a>', r.text, re.S)]
        return out

    async def ddg_lite():
        r = await c.post("https://lite.duckduckgo.com/lite/", data={"q": code, "kl": "fr-fr"}, headers=h, timeout=12)
        return [(strip(t), html.unescape(u)) for u, t in re.findall(r'<a[^>]+href="([^"]+)"[^>]*class=.result-link.[^>]*>(.*?)</a>', r.text, re.S)]

    async def mojeek():
        r = await c.get("https://www.mojeek.com/search", params={"q": code}, headers=h, timeout=12)
        out = re.findall(r'<a[^>]*class="title"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', r.text, re.S) or re.findall(r'<a[^>]*href="([^"]+)"[^>]*class="title"[^>]*>(.*?)</a>', r.text, re.S)
        return [(strip(t), html.unescape(u)) for u, t in out]

    async def yahoo():
        r = await c.get("https://search.yahoo.com/search", params={"p": code}, headers=h, timeout=12)
        out = []
        for u, t in re.findall(r'<h3[^>]*class="[^"]*title[^"]*"[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>', r.text, re.S):
            m = re.search(r"/RU=([^/]+)/", u)
            out.append((strip(re.sub(r"<span[^>]*>.*?</span>", " ", t, flags=re.S)) or strip(t), unquote(m.group(1)) if m else html.unescape(u)))
        return out

    results = []
    for res in await asyncio.gather(bing(), ddg(), ddg_lite(), mojeek(), yahoo(), return_exceptions=True):
        if isinstance(res, list):
            results += [(t, u) for t, u in res[:8] if t]
    titles = [t for t, _ in results]
    # on ne garde que les résultats qui parlent vraiment de ce code (ou dont le titre revient ailleurs)
    if not titles:
        return None
    name, second = _web_titles_to_name(titles, code)
    item = {"title": name or "", "subtitle": second if second and len(second) < 60 else "", "category": guess_category(" ".join(titles)),
            "source": "web", "barcode": code, "extra": {"web_titles": titles[:6]}}
    # page produit d'un magasin : vrai nom, photo, marque, prix neuf (balises og: et JSON-LD)
    skip = ("bing.", "duckduckgo.", "yahoo.", "mojeek.", "google.", "youtube.", "facebook.", "pinterest.", "wikipedia.", "barcodelookup", "upcitemdb", "ean-search", "openfoodfacts")
    tried = 0
    for t, u in results:
        if tried >= 3 or not u.startswith("http") or any(s in u for s in skip):
            continue
        tried += 1
        try:
            r = await c.get(u, headers=h, timeout=8, follow_redirects=True)
            if r.status_code >= 400 or "html" not in r.headers.get("content-type", ""):
                continue
            page = r.text[:400000]
            meta = lambda prop: (re.search(rf'<meta[^>]+(?:property|name)=["\']{prop}["\'][^>]+content=["\']([^"\']+)', page, re.I)
                                 or re.search(rf'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\']{prop}["\']', page, re.I))
            prod = None
            for block in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', page, re.S | re.I):
                try:
                    data = json.loads(block.strip())
                except Exception:
                    continue
                stack = data if isinstance(data, list) else [data]
                while stack:
                    d = stack.pop()
                    if isinstance(d, dict):
                        if "@graph" in d:
                            stack += d["@graph"]
                        typ = d.get("@type")
                        if typ == "Product" or (isinstance(typ, list) and "Product" in typ):
                            prod = d
                            break
                if prod:
                    break
            title = (prod or {}).get("name") or (meta("og:title").group(1) if meta("og:title") else "")
            img = (prod or {}).get("image") or (meta("og:image").group(1) if meta("og:image") else "")
            if isinstance(img, list):
                img = img[0] if img else ""
            if isinstance(img, dict):
                img = img.get("url", "")
            brand = (prod or {}).get("brand")
            brand = brand.get("name", "") if isinstance(brand, dict) else (brand or "")
            offers = (prod or {}).get("offers") or {}
            if isinstance(offers, list):
                offers = offers[0] if offers else {}
            price = offers.get("price") or offers.get("lowPrice") if isinstance(offers, dict) else None
            if title:
                title = html.unescape(title).split(" | ")[0].split(" - Achat")[0].strip()
                if not item["title"] or len(title) < 140:
                    item["title"] = title
                if img and img.startswith("http"):
                    item["cover_url"] = img
                if brand and not item.get("subtitle"):
                    item["subtitle"] = html.unescape(str(brand))
                if price:
                    try:
                        item["extra"]["retail_price"] = round(float(str(price).replace(",", ".")), 2)
                        item["extra"]["retail_source"] = urlparse(u).netloc.replace("www.", "")
                    except ValueError:
                        pass
                # le maximum d'informations de la fiche produit
                desc = (prod or {}).get("description") or (meta("og:description").group(1) if meta("og:description") else "") \
                    or (meta("description").group(1) if meta("description") else "")
                if desc:
                    item["extra"]["summary"] = html.unescape(re.sub(r"<[^>]+>", " ", str(desc))).strip()[:1500]
                p_ = prod or {}
                val = lambda v: (f"{v.get('value', '')} {v.get('unitText') or v.get('unitCode') or ''}".strip() if isinstance(v, dict) else str(v or "")).strip()
                for src, dst in (("color", "color"), ("material", "material"), ("weight", "weight"), ("model", "model"), ("mpn", "model"),
                                 ("sku", "sku"), ("category", "genres"), ("size", "size")):
                    v = p_.get(src)
                    if isinstance(v, list):
                        v = ", ".join(val(x) for x in v[:4])
                    v = val(v) if v else ""
                    if v and not item["extra"].get(dst):
                        item["extra"][dst] = html.unescape(v)[:160]
                dims = [val(p_.get(k)) for k in ("width", "height", "depth") if p_.get(k)]
                if dims and not item["extra"].get("size"):
                    item["extra"]["size"] = " × ".join(dims)
                rating = p_.get("aggregateRating") or {}
                if isinstance(rating, dict) and rating.get("ratingValue"):
                    item["extra"]["rating"] = f"{rating.get('ratingValue')}/5 ({rating.get('reviewCount') or rating.get('ratingCount') or '?'} avis)"
                item["extra"]["product_url"] = u
                item["category"] = guess_category(f"{title} {' '.join(titles)}")
                break
        except Exception:
            continue
    if not item["title"]:
        return None
    if is_isbn(code):
        item["category"] = book_category(" ".join(titles).lower())
    return item


async def _probe(coro):
    try:
        r = await coro
        return r, ("trouvé" if r else "rien")
    except Exception as e:
        return None, f"erreur ({type(e).__name__})"


async def identify_barcode(code: str):
    code = re.sub(r"[^\dXx]", "", code).upper()
    addon = ""
    if re.fullmatch(r"\d{15}|\d{18}", code):   # EAN + supplément : prix (livres US) ou n° du numéro (magazines)
        code, addon = code[:13], code[13:]
    isbn = is_isbn(code)
    diag = {}
    async with client() as c:
        jobs = {"Livres": books_by_isbn(c, code)} if isbn else {}
        if not isbn:
            jobs["Musique (Discogs/MusicBrainz)"] = music_by_barcode(c, code)
        jobs.update({"UPCitemdb": upcitemdb(c, code), "Open Facts (objets, alimentaire, beauté)": openproductsfacts(c, code), "eBay": ebay_identify(c, code)})
        res = dict(zip(jobs, await asyncio.gather(*[_probe(j) for j in jobs.values()])))
        for k, (r, s) in res.items():
            if k == "Livres":
                diag.update(LAST_DIAG.get(isbn_variants(code)[0], {"Livres": s}))
            elif k == "eBay" and not services_status()["ebay"]:
                diag[k] = "pas de clé"
            else:
                diag[k] = s
        get = lambda k: res.get(k, (None, ""))[0]
        best = get("Livres")
        music = get("Musique (Discogs/MusicBrainz)")
        if not best and music and music.get("category") in ("cd", "vinyle"):
            best = music
        for cand in (get("UPCitemdb"), get("eBay"), get("Open Facts (objets, alimentaire, beauté)"), music):
            if not best and cand:
                best = cand
        if not best:  # dernier recours : le web
            best, s = await _probe(web_identify(c, code))
            diag["Recherche web"] = s
            if best and best["category"] in ("livre", "manga", "bd", "livre_enfant", "livre_bebe"):
                more = await books_by_text(c, f"{best['title']} {best.get('subtitle', '')}".strip())
                if more:
                    m = more[0]
                    for k in ("subtitle", "publisher", "year", "cover_url"):
                        if m.get(k) and not best.get(k):
                            best[k] = m[k]
        if not best and isbn:  # aucune base ne connaît ce livre : on garde au moins l'ISBN et l'éditeur probable
            i13 = isbn_variants(code)[0]
            pub = publisher_from_isbn(i13)
            best = {"title": "", "publisher": pub, "category": "manga" if pub in ("Pika", "Ki-oon", "Kurokawa") else "livre",
                    "source": "isbn", "barcode": i13, "_partial": True}
        if best and isbn and best.get("source") not in ("isbn",) and best.get("category") not in ("livre", "manga", "bd", "livre_enfant", "livre_bebe"):
            i13 = isbn_variants(code)[0]   # trouvé par eBay / UPCitemdb / le web : c'est quand même un livre
            best.setdefault("publisher", publisher_from_isbn(i13))
            if not best.get("publisher"):
                best["publisher"] = publisher_from_isbn(i13)
            best["category"] = book_category(f"{best.get('title', '')} {best.get('publisher', '')}")
        if is_periodical(code):  # un magazine reste un magazine, quel que soit le nom trouvé
            if best:
                best["category"] = "magazine"
            else:
                best = {"title": "", "category": "magazine", "source": "", "barcode": code}
        if best:
            if best.get("category") == "magazine":
                m = re.search(r"(?:n[°o.]?|numéro|#)\s*(\d+)", best.get("title", ""), re.I)
                if m and not best.get("volume"):
                    best["volume"] = m.group(1)
                if addon and not best.get("volume") and 0 < int(addon) < 1000:
                    best["volume"] = str(int(addon))
                if addon:
                    best.setdefault("extra", {})["issue_code"] = addon
            for cand in (get("UPCitemdb"), get("eBay"), get("Open Facts (objets, alimentaire, beauté)")):
                if cand and best.get("category") == "autre" and cand.get("category") != "autre":
                    best["category"] = cand["category"]
                if cand and not best.get("cover_url") and cand.get("cover_url"):
                    best["cover_url"] = cand["cover_url"]
            if best.get("category") == "film":
                best = await tmdb_enrich(c, best)
            best["barcode"] = code
    LAST_DIAG[code] = diag
    return best


# ---------------------------------------------------------------- diagnostic des sources (depuis le serveur)
async def diagnostic():
    tests = [
        ("Open Library", "GET", "https://openlibrary.org/api/books", {"bibkeys": "ISBN:9782070422647", "format": "json", "jscmd": "data"}, {}, lambda r: "ISBN:9782070422647" in r.text),
        ("Google Books" + (" (avec ta clé)" if cfg("GOOGLE_BOOKS_API_KEY") else " (sans clé)"), "GET", "https://www.googleapis.com/books/v1/volumes", {"q": "isbn:9782070422647", **({"key": cfg("GOOGLE_BOOKS_API_KEY").strip()} if cfg("GOOGLE_BOOKS_API_KEY") else {})}, {}, lambda r: '"items"' in r.text),
        ("BnF", "GET", "https://catalogue.bnf.fr/api/SRU", {"version": "1.2", "operation": "searchRetrieve", "query": 'bib.isbn adj "207042264X"', "recordSchema": "dublincore", "maximumRecords": "1"}, {"Accept": "application/xml"}, lambda r: "dc:title" in r.text),
        ("SUDOC (bibliothèques FR)", "GET", "https://www.sudoc.fr/services/isbn2ppn/9782723448505&format=text/json", {}, {}, lambda r: "ppn" in r.text),
        ("Inventaire.io", "GET", "https://inventaire.io/api/entities/by-uris", {"uris": "isbn:9782723448505"}, {}, lambda r: '"entities"' in r.text),
        ("AniList (mangas)", "POST", "https://graphql.anilist.co", {"query": "{Media(search:\"bleach\",type:MANGA){id}}"}, {}, lambda r: '"Media"' in r.text),
        ("MangaDex", "GET", "https://api.mangadex.org/manga", {"title": "bleach", "limit": 1}, {}, lambda r: '"data"' in r.text),
        ("MusicBrainz", "GET", "https://musicbrainz.org/ws/2/release/", {"query": "barcode:724384960650", "fmt": "json"}, {}, lambda r: '"releases"' in r.text and '"count":0' not in r.text),
        ("UPCitemdb", "GET", "https://api.upcitemdb.com/prod/trial/lookup", {"upc": "045496590420"}, {}, lambda r: '"items"' in r.text and '"items":[]' not in r.text),
        ("Open Products Facts", "GET", "https://world.openproductsfacts.org/api/v2/product/3017620422003.json", {}, {}, lambda r: '"status"' in r.text),
        ("DuckDuckGo", "GET", "https://html.duckduckgo.com/html/", {"q": "9782070422647"}, {"User-Agent": BROWSER_UA}, lambda r: "result__a" in r.text),
        ("Bing", "GET", "https://www.bing.com/search", {"q": "9782070422647", "setlang": "fr"}, {"User-Agent": BROWSER_UA, "Cookie": "BCP=AD=1&AL=1&SM=1"}, lambda r: 'class="b_algo"' in r.text),
        ("Mojeek", "GET", "https://www.mojeek.com/search", {"q": "9782070422647"}, {"User-Agent": BROWSER_UA}, lambda r: 'class="title"' in r.text),
        ("Yahoo", "GET", "https://search.yahoo.com/search", {"p": "9782070422647"}, {"User-Agent": BROWSER_UA}, lambda r: "<h3" in r.text),
        ("Open Food Facts", "GET", "https://world.openfoodfacts.org/api/v2/product/3017620422003.json", {}, {}, lambda r: '"status":1' in r.text.replace(" ", "")),
        ("TCGdex (Pokémon)", "GET", "https://api.tcgdex.net/v2/fr/cards", {"name": "dracaufeu", "pagination:itemsPerPage": "1"}, {}, lambda r: '"id"' in r.text),
        ("Scryfall (Magic)", "GET", "https://api.scryfall.com/cards/named", {"fuzzy": "lightning bolt"}, {}, lambda r: '"name"' in r.text),
    ]
    if cfg("GEMINI_API_KEY"):
        tests.append(("Google Gemini (photos d'étagère)", "GET", "https://generativelanguage.googleapis.com/v1beta/models", {"key": cfg("GEMINI_API_KEY").strip()}, {}, lambda r: '"models"' in r.text))
    else:
        tests.append(("Google Gemini (photos d'étagère)", "SKIP", "", {}, {}, None))
    if cfg("TMDB_API_KEY"):
        tests.append(("TMDB (films)", "GET", "https://api.themoviedb.org/3/configuration", {"api_key": cfg("TMDB_API_KEY")}, {}, lambda r: '"images"' in r.text))
    if cfg("REBRICKABLE_API_KEY"):
        tests.append(("Rebrickable (LEGO)", "GET", "https://rebrickable.com/api/v3/lego/sets/75192-1/", {}, {"Authorization": f"key {cfg('REBRICKABLE_API_KEY')}"}, lambda r: '"set_num"' in r.text))
    if cfg("BGG_TOKEN"):
        tests.append(("BoardGameGeek", "GET", "https://boardgamegeek.com/xmlapi2/thing", {"id": "13"}, {"Authorization": f"Bearer {cfg('BGG_TOKEN')}"}, lambda r: "<item" in r.text))
    if cfg("DISCOGS_TOKEN"):
        tests.append(("Discogs", "GET", "https://api.discogs.com/database/search", {"barcode": "724384960650"}, {"Authorization": f"Discogs token={cfg('DISCOGS_TOKEN')}"}, lambda r: '"results"' in r.text))

    async def one(c, t):
        name, method, url, params, hdr, check = t
        if method == "SKIP":
            return {"name": name, "ok": False, "status": 0, "ms": 0, "detail": "pas de clé (facultatif : lecture des photos bien meilleure)"}
        import time as _t
        t0 = _t.time()
        try:
            r = (await c.post(url, json=params, headers=hdr, timeout=15)) if method == "POST" else await c.request(method, url, params=params, headers=hdr, timeout=15)
            ok = (r.status_code < 400 or (r.status_code == 404 and "openproductsfacts" in url)) and check(r)  # 404 = produit inconnu : la base répond
            if not ok and r.status_code >= 500:
                return {"name": name, "ok": False, "status": r.status_code, "ms": int((_t.time() - t0) * 1000), "transient": True,
                        "detail": f"panne passagère chez eux (HTTP {r.status_code}) : les autres sources prennent le relais"}
            if not ok and "googleapis" in url and r.status_code in (400, 403):
                msg = ""
                try:
                    msg = (r.json().get("error") or {}).get("message", "")
                except Exception:
                    pass
                why = ("clé invalide : recopie-la sans espace" if "not valid" in msg.lower() or r.status_code == 400 else
                       "l'API Books n'est pas activée pour cette clé (ou clé limitée à une autre API)" if "disabled" in msg.lower() or "not been used" in msg.lower() or "blocked" in msg.lower() else
                       "accès refusé par Google")
                return {"name": name, "ok": False, "status": r.status_code, "ms": int((_t.time() - t0) * 1000), "detail": why}
            return {"name": name, "ok": ok, "status": r.status_code, "ms": int((_t.time() - t0) * 1000),
                    "detail": "OK" if ok else (f"HTTP {r.status_code}" + (" (quota / trop de requêtes)" if r.status_code == 429 else " (accès refusé)" if r.status_code in (401, 403) else "") if r.status_code >= 400 else "répond, mais résultat inattendu")}
        except Exception as e:
            return {"name": name, "ok": False, "status": 0, "ms": int((_t.time() - t0) * 1000), "detail": f"injoignable ({type(e).__name__})"}

    async with client() as c:
        out = await asyncio.gather(*[one(c, t) for t in tests])
        if services_status()["ebay"]:
            try:
                tok = await ebay_token(c)
                out.append({"name": "eBay", "ok": bool(tok), "status": 200 if tok else 401, "ms": 0, "detail": "OK" if tok else "clés refusées"})
            except Exception as e:
                out.append({"name": "eBay", "ok": False, "status": 0, "ms": 0, "detail": f"erreur ({type(e).__name__})"})
        else:
            out.append({"name": "eBay", "ok": False, "status": 0, "ms": 0, "detail": "pas de clé (facultatif, conseillé pour les prix)"})
    # serveurs perso : Komga et Plex
    from . import komga, plex
    for name, mod in (("Komga (ton serveur)", komga), ("Plex (ton serveur)", plex)):
        if not mod.configured():
            out.append({"name": name, "ok": False, "status": 0, "ms": 0, "detail": "non configuré"})
            continue
        import time as _t
        t0 = _t.time()
        try:
            st = await mod.status()
            n = len(st.get("libraries") or st.get("sections") or [])
            out.append({"name": name, "ok": bool(st.get("ok")), "status": 200 if st.get("ok") else 0, "ms": int((_t.time() - t0) * 1000),
                        "detail": f"OK · {n} bibliothèque{'s' if n > 1 else ''}" if st.get("ok") else (st.get("error") or "ne répond pas")})
        except Exception as e:
            out.append({"name": name, "ok": False, "status": 0, "ms": 0, "detail": f"erreur ({type(e).__name__})"})
    # moteurs de recherche web : ils bloquent parfois les serveurs (anti-robot) ; un seul qui marche suffit
    engines = ("DuckDuckGo", "Bing", "Mojeek", "Yahoo")
    web_ok = any(o["ok"] for o in out if o["name"] in engines)
    for o in out:
        if o["name"] in engines and not o["ok"] and web_ok:
            o["detail"] = "bloqué pour l'instant (anti-robot) : les autres moteurs prennent le relais"
            o["optional"] = True
    for o in out:  # les clés non renseignées et les pannes passagères ne bloquent rien
        o["optional"] = o.get("optional") or o.get("transient") or o["detail"].startswith(("pas de clé", "non configuré"))
    return out


async def itunes_movies(c, q):
    """Plusieurs films de l'iTunes Store pour une recherche (choix de la bonne fiche)."""
    out = []
    for media, ent in (("movie", "movie"), ("tvShow", "tvSeason")):
        try:
            r = await c.get("https://itunes.apple.com/search", params={"term": q, "country": "fr", "lang": "fr_fr", "media": media, "entity": ent, "limit": 8}, timeout=12)
            for x in r.json().get("results") or []:
                out.append({"title": x.get("trackName") or x.get("collectionName") or "", "subtitle": x.get("artistName", ""), "year": (x.get("releaseDate") or "")[:4],
                            "cover_url": (x.get("artworkUrl100") or "").replace("100x100bb", "600x900bb"), "category": "film", "source": "itunes",
                            "extra": {"summary": x.get("longDescription") or x.get("description") or "", "genres": x.get("primaryGenreName", "")}})
        except Exception:
            pass
    return out


async def objects_by_text(c, q):
    """Objets, jeux, jouets… : annonces eBay (titre + photo), si la clé eBay est renseignée."""
    out = []
    for it in (await ebay_search(c, q=q, limit=12))[:12]:
        t = clean_title(it.get("title", ""))
        out.append({"title": t, "cover_url": ((it.get("image") or {}).get("imageUrl") or ""), "category": guess_category(t) or "autre", "source": "ebay"})
    return out


async def search_text(q: str, category: str = ""):
    async with client() as c:
        tasks = []
        if category in ("", "livre", "manga", "bd", "livre_enfant", "livre_bebe", "magazine"):
            tasks.append(books_by_text(c, q))
        if category in ("", "cd", "vinyle"):
            tasks.append(music_by_text(c, q))
        if category in ("", "film"):
            from . import series as _sr
            tasks.append(films_by_text(c, q) if cfg("TMDB_API_KEY") else itunes_movies(c, q))
            tasks.append(_sr.search(c, q))
        if category not in ("", "livre", "manga", "bd", "livre_enfant", "livre_bebe", "magazine", "cd", "vinyle", "film"):
            tasks.append(objects_by_text(c, q))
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
