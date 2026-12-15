"""Cartes à collectionner : Pokémon (TCGdex, noms FR + prix Cardmarket), Magic (Scryfall),
Yu-Gi-Oh! (YGOPRODeck). Toutes gratuites et sans clé."""
import re

from .providers import client
from .config import get as cfg


def _parse(q: str):
    """'Dracaufeu 4/102' -> ('Dracaufeu', '4')"""
    m = re.search(r"\b0*(\d+)\s*/\s*\d+\b", q) or re.search(r"#\s*0*(\d+)\b", q)
    if m:
        return (q[:m.start()] + q[m.end():]).strip(), m.group(1)
    return q.strip(), None


def _f(v):
    try:
        return round(float(v), 2) if v not in (None, "", 0, "0", "0.00") else None
    except Exception:
        return None


# ------------------------------------------------------------- Pokémon
async def pokemon_search(q):
    name, num = _parse(q)
    out = []
    async with client() as c:
        params = {"name": name, "pagination:itemsPerPage": 60}
        if num:
            params["localId"] = num
        try:
            r = await c.get("https://api.tcgdex.net/v2/fr/cards", params=params)
            data = r.json() if r.status_code == 200 else []
        except Exception:
            data = []
        for x in data[:60]:
            img = x.get("image")
            out.append({
                "game": "pokemon", "id": x["id"], "title": x.get("name", ""), "number": x.get("localId", ""),
                "set_name": x["id"].rsplit("-", 1)[0], "image": f"{img}/low.webp" if img else "",
                "image_large": f"{img}/high.webp" if img else "", "prices": None,
            })
    return out


async def pokemon_detail(card_id):
    async with client() as c:
        r = await c.get(f"https://api.tcgdex.net/v2/fr/cards/{card_id}")
        x = r.json()
        img = x.get("image")
        st = x.get("set") or {}
        cm = ((x.get("pricing") or {}).get("cardmarket")) or {}
        prices = {
            "normal": {"low": _f(cm.get("low")), "trend": _f(cm.get("trend")), "avg30": _f(cm.get("avg30")), "avg": _f(cm.get("avg"))},
            "foil": {"low": _f(cm.get("low-holo")), "trend": _f(cm.get("trend-holo")), "avg30": _f(cm.get("avg30-holo")), "avg": _f(cm.get("avg-holo"))},
            "source": "Cardmarket (via TCGdex)", "updated": cm.get("updated", ""),
        }
        # secours : pokemontcg.io (noms anglais, prix Cardmarket aussi)
        if not any(prices["normal"].values()) and not any(prices["foil"].values()) and st.get("id"):
            try:
                h = {"X-Api-Key": cfg("POKEMONTCG_API_KEY")} if cfg("POKEMONTCG_API_KEY") else {}
                r2 = await c.get("https://api.pokemontcg.io/v2/cards",
                                 params={"q": f"set.id:{st['id']} number:{x.get('localId')}"}, headers=h)
                d = (r2.json().get("data") or [])
                if d:
                    p = (d[0].get("cardmarket") or {}).get("prices") or {}
                    prices["normal"] = {"low": _f(p.get("lowPrice")), "trend": _f(p.get("trendPrice")), "avg30": _f(p.get("avg30")), "avg": _f(p.get("averageSellPrice"))}
                    prices["foil"] = {"low": None, "trend": _f(p.get("reverseHoloTrend")), "avg30": _f(p.get("reverseHoloAvg30")), "avg": _f(p.get("reverseHoloSell"))}
                    prices["source"] = "Cardmarket (via pokemontcg.io)"
            except Exception:
                pass
        total = (st.get("cardCount") or {}).get("official")
        return {
            "game": "pokemon", "id": x["id"], "title": x.get("name", ""),
            "number": f"{x.get('localId', '')}/{total}" if total else x.get("localId", ""),
            "set_name": st.get("name", ""), "rarity": x.get("rarity", ""), "language": "FR",
            "image": f"{img}/high.webp" if img else "", "subtitle": x.get("illustrator", ""),
            "year": "", "prices": prices,
        }


# ------------------------------------------------------------- Magic
def _scry_img(x, size="normal"):
    if x.get("image_uris"):
        return x["image_uris"].get(size, "")
    faces = x.get("card_faces") or []
    if faces and faces[0].get("image_uris"):
        return faces[0]["image_uris"].get(size, "")
    return ""


def _scry_item(x):
    p = x.get("prices") or {}
    return {
        "game": "magic", "id": x["id"], "title": x.get("printed_name") or x.get("name", ""),
        "subtitle": x.get("name", "") if x.get("printed_name") else x.get("artist", ""),
        "number": x.get("collector_number", ""), "set_name": f"{x.get('set_name', '')} ({x.get('set', '').upper()})",
        "rarity": x.get("rarity", ""), "language": (x.get("lang") or "").upper(),
        "year": (x.get("released_at") or "")[:4],
        "image": _scry_img(x, "small"), "image_large": _scry_img(x, "normal"),
        "prices": {"normal": {"trend": _f(p.get("eur"))}, "foil": {"trend": _f(p.get("eur_foil"))},
                   "source": "Cardmarket (via Scryfall)"},
    }


async def magic_search(q):
    name, num = _parse(q)
    query = name + (f" cn:{num}" if num else "")
    async with client() as c:
        for qq in (query, f"{query} lang:fr", f"{query} lang:any"):
            try:
                r = await c.get("https://api.scryfall.com/cards/search",
                                params={"q": qq, "unique": "prints", "order": "released", "dir": "desc"})
                if r.status_code == 200:
                    return [_scry_item(x) for x in (r.json().get("data") or [])[:60]]
            except Exception:
                pass
    return []


async def magic_detail(card_id):
    async with client() as c:
        r = await c.get(f"https://api.scryfall.com/cards/{card_id}")
        it = _scry_item(r.json())
        it["image"] = it.pop("image_large") or it["image"]
        return it


# ------------------------------------------------------------- Yu-Gi-Oh!
def _ygo_items(x, lang):
    price = _f(((x.get("card_prices") or [{}])[0]).get("cardmarket_price"))
    img = ((x.get("card_images") or [{}])[0])
    base = {
        "game": "yugioh", "title": x.get("name", ""), "subtitle": x.get("type", ""),
        "image": img.get("image_url_small", ""), "image_large": img.get("image_url", ""),
        "language": lang.upper(), "year": "",
        "prices": {"normal": {"trend": price}, "foil": {"trend": None}, "source": "Cardmarket (via YGOPRODeck, toutes éditions)"},
    }
    sets = x.get("card_sets") or []
    if not sets:
        return [dict(base, id=str(x["id"]), number="", set_name="", rarity="")]
    out = []
    for s in sets[:12]:
        out.append(dict(base, id=f"{x['id']}|{s.get('set_code', '')}", number=s.get("set_code", ""),
                        set_name=s.get("set_name", ""), rarity=s.get("set_rarity", "")))
    return out


async def yugioh_search(q):
    out = []
    async with client() as c:
        for lang in ("fr", None):
            params = {"fname": q}
            if lang:
                params["language"] = lang
            try:
                r = await c.get("https://db.ygoprodeck.com/api/v7/cardinfo.php", params=params)
                if r.status_code == 200:
                    for x in (r.json().get("data") or [])[:20]:
                        out.extend(_ygo_items(x, lang or "en"))
                    if out:
                        return out[:60]
            except Exception:
                pass
    return out


async def yugioh_detail(card_id):
    cid, _, set_code = card_id.partition("|")
    async with client() as c:
        for lang in ("fr", None):
            params = {"id": cid}
            if lang:
                params["language"] = lang
            r = await c.get("https://db.ygoprodeck.com/api/v7/cardinfo.php", params=params)
            if r.status_code == 200:
                items = _ygo_items(r.json()["data"][0], lang or "en")
                for it in items:
                    if not set_code or it["number"] == set_code:
                        it["image"] = it.pop("image_large") or it["image"]
                        return it
    return None


SEARCH = {"pokemon": pokemon_search, "magic": magic_search, "yugioh": yugioh_search}
DETAIL = {"pokemon": pokemon_detail, "magic": magic_detail, "yugioh": yugioh_detail}


def card_market(prices: dict, finish: str = ""):
    """Choisit le prix pertinent selon la finition et renvoie des stats {low, median, high}."""
    if not prices:
        return None
    foil = finish in ("holo", "reverse", "foil")
    p = (prices.get("foil") if foil else prices.get("normal")) or {}
    if not any(v for v in p.values() if v):
        p = prices.get("normal") or {}
    trend = p.get("trend") or p.get("avg30") or p.get("avg") or p.get("low")
    if not trend:
        return None
    return {"low": p.get("low"), "median": trend, "high": p.get("avg30") if (p.get("avg30") or 0) > trend else None,
            "count": None, "source": prices.get("source", "Cardmarket"), "kind": "trend"}
