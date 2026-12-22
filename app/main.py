"""CollecMaison — gestion de collection + estimation de valeur."""
import asyncio
import csv
import hashlib
import hmac
import io
import json
from urllib.parse import quote
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta

import httpx
from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from . import covers, plex, shelf
from . import cards, catalog, config, db, enrich, komga, providers, tunnel
from . import series as tvs
from . import kids
from . import bookcheck
from .config import get as cfg

STATIC = os.path.join(os.path.dirname(__file__), "static")
VERSION = "3.5.0"
BUILD = os.environ.get("BUILD_SHA", "")[:7]
BUILD_DATE = os.environ.get("BUILD_DATE", "")  # ex : 2026-12-15T13:20 (heure de Paris), posé par GitHub Actions


def build_label() -> str:
    d = BUILD_DATE
    if not d:  # lancement hors image (dev) : date des fichiers
        d = time.strftime("%Y-%m-%dT%H:%M", time.localtime(os.path.getmtime(__file__)))
    try:
        y, m, rest = d.split("-", 2)
        day, hm = rest.split("T")
        return f"{day}/{m}/{y} {hm}"
    except Exception:
        return d

app = FastAPI(title="CollecMaison", version=VERSION)
db.init()

# ---------------------------------------------------------------- authentification (optionnelle)
SECRET = db.get_setting("secret") or secrets.token_hex(32)
db.set_setting("secret", SECRET)


def _token():
    return hmac.new(SECRET.encode(), cfg("APP_PASSWORD").encode(), hashlib.sha256).hexdigest()


from starlette.middleware.gzip import GZipMiddleware  # noqa: E402

app.add_middleware(GZipMiddleware, minimum_size=700, compresslevel=5)  # JSON, JS, CSS : 3 à 8 fois plus léger à travers le tunnel

PUBLIC = ("/login", "/static/", "/manifest.webmanifest", "/sw.js", "/api/health")


@app.middleware("http")
async def no_stale_ui(request: Request, call_next):
    """L'interface est toujours revérifiée : après une mise à jour, le navigateur ne garde pas d'anciens fichiers."""
    resp = await call_next(request)
    p = request.url.path
    if p.startswith("/static/js/") or p.startswith("/static/css/") or p in ("/", "/sw.js", "/manifest.webmanifest"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.middleware("http")
async def auth(request: Request, call_next):
    if cfg("APP_PASSWORD") and not request.url.path.startswith(PUBLIC):
        if not hmac.compare_digest(request.cookies.get("cm_auth", ""), _token()):
            if request.url.path.startswith("/api/") or request.url.path.startswith("/media/"):
                return JSONResponse({"detail": "Non connecté"}, status_code=401)
            return RedirectResponse("/login")
    return await call_next(request)


@app.get("/login", response_class=HTMLResponse)
async def login_page():
    return FileResponse(os.path.join(STATIC, "login.html"))


@app.post("/login")
async def login(request: Request):
    form = await request.form()
    pw = cfg("APP_PASSWORD")
    if pw and hmac.compare_digest(str(form.get("password", "")), pw):
        r = RedirectResponse("/", status_code=303)
        r.set_cookie("cm_auth", _token(), max_age=3600 * 24 * 180, httponly=True, samesite="lax", secure=False)
        return r
    return RedirectResponse("/login?err=1", status_code=303)


@app.get("/logout")
async def logout():
    r = RedirectResponse("/login")
    r.delete_cookie("cm_auth")
    return r


# ---------------------------------------------------------------- pages
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/", response_class=HTMLResponse)
async def index():
    return FileResponse(os.path.join(STATIC, "index.html"), headers={"Cache-Control": "no-cache"})


@app.get("/manifest.webmanifest")
async def manifest():
    return FileResponse(os.path.join(STATIC, "manifest.webmanifest"), media_type="application/manifest+json")


@app.get("/sw.js")
async def sw():
    return FileResponse(os.path.join(STATIC, "sw.js"), media_type="application/javascript", headers={"Cache-Control": "no-cache"})


@app.get("/media/photos/{name}")
async def media_photo(name: str):
    path = os.path.join(db.PHOTOS_DIR, os.path.basename(name))
    if not os.path.exists(path):
        raise HTTPException(404)
    return FileResponse(path, headers={"Cache-Control": "max-age=31536000"})


@app.get("/media/covers/{name}")
async def media_cover(name: str):
    path = os.path.join(db.COVERS_DIR, os.path.basename(name))
    if not os.path.exists(path):
        raise HTTPException(404)
    return FileResponse(path, headers={"Cache-Control": "max-age=31536000"})


@app.get("/api/health")
async def health():
    return {"ok": True, "version": VERSION}


@app.get("/api/meta")
async def meta():
    return {
        "version": VERSION + (f" ({BUILD})" if BUILD else ""), "version_short": VERSION, "build_date": build_label(), "categories": catalog.CATEGORIES, "conditions": catalog.CONDITIONS_GENERAL,
        "conditions_cards": catalog.CONDITIONS_CARDS, "completeness": catalog.COMPLETENESS,
        "statuses": catalog.STATUSES, "card_games": catalog.CARD_GAMES,
        "services": providers.services_status(), "auth": bool(cfg("APP_PASSWORD")),
        "auto_refresh_days": config.num("AUTO_REFRESH_DAYS", 7), "komga": komga.configured(), "komga_public_url": komga.KPUB(),
        "fields": catalog.FIELDS, "resale_fees": config.num("RESALE_FEES", 12), "target_margin": config.num("TARGET_MARGIN", 50),
    }


# ---------------------------------------------------------------- objets
def _item_full(c, item_id):
    it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
    if not it:
        return None
    it["photos"] = [dict(r) for r in c.execute("SELECT id, filename, created_at FROM photos WHERE item_id=? ORDER BY id", (item_id,))]
    it["history"] = [dict(r) for r in c.execute(
        "SELECT market_value, estimated_value, source, created_at FROM price_history WHERE item_id=? ORDER BY id", (item_id,))]
    return it


SORTS = {
    "recent": "created_at DESC, id DESC", "title": "title COLLATE NOCASE ASC",
    "value": "COALESCE(estimated_value,0)*quantity DESC", "value_asc": "COALESCE(estimated_value,0)*quantity ASC",
    "updated": "updated_at DESC", "gain": "(COALESCE(estimated_value,0) - COALESCE(purchase_price,0))*quantity DESC",
}


@app.get("/api/items")
async def list_items(q: str = "", category: str = "", status: str = "", condition: str = "", game: str = "",
                     location: str = "", sort: str = "recent", limit: int = 60, offset: int = 0):
    limit = max(1, min(limit, 10000))
    where, args = [], []
    if q:
        where.append("(title LIKE ? OR subtitle LIKE ? OR barcode LIKE ? OR set_name LIKE ? OR notes LIKE ? OR publisher LIKE ? OR location LIKE ?)")
        args += [f"%{q}%"] * 7
    if status == "active":
        where.append("status IN ('owned','for_sale')")
        status = ""
    for field, val in (("category", category), ("status", status), ("condition", condition), ("game", game), ("location", location)):
        if val:
            where.append(f"{field}=?")
            args.append(val)
    w = ("WHERE " + " AND ".join(where)) if where else ""
    order = SORTS.get(sort, SORTS["recent"])
    with db.connect() as c:
        total = c.execute(f"SELECT COUNT(*) n, COALESCE(SUM(quantity),0) q, COALESCE(SUM(COALESCE(estimated_value,0)*quantity),0) v FROM items {w}", args).fetchone()
        rows = c.execute(f"""SELECT i.*, (SELECT filename FROM photos p WHERE p.item_id=i.id ORDER BY id LIMIT 1) AS photo
                             FROM items i {w} ORDER BY {order} LIMIT ? OFFSET ?""", args + [limit, offset]).fetchall()
    return {"total": total["n"], "quantity": total["q"], "value": round(total["v"], 2),
            "items": [db.row_to_dict(r) for r in rows]}


@app.get("/api/locations")
async def locations():
    with db.connect() as c:
        return [r[0] for r in c.execute("SELECT DISTINCT location FROM items WHERE location<>'' ORDER BY location")]


async def _download_cover(item_id: int, url: str):
    if not url or not url.startswith("http"):
        return
    try:
        async with providers.client() as c:
            r = await c.get(url)
        if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/") and len(r.content) > 500:
            ext = {"image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}.get(r.headers["content-type"].split(";")[0], ".jpg")
            name = f"{item_id}_{uuid.uuid4().hex[:8]}{ext}"
            with open(os.path.join(db.COVERS_DIR, name), "wb") as f:
                f.write(r.content)
            with db.connect() as c:
                c.execute("UPDATE items SET cover_local=? WHERE id=?", (name, item_id))
    except Exception:
        pass


@app.post("/api/items")
async def create_item(request: Request, bg: BackgroundTasks):
    data = await request.json()
    d = db.clean_item(data)
    if not d.get("title"):
        raise HTTPException(400, "Titre obligatoire")
    if d.get("category") not in catalog.CATEGORY_IDS:
        d["category"] = "autre"
    cols = ",".join(d.keys())
    with db.connect() as c:
        cur = c.execute(f"INSERT INTO items ({cols}) VALUES ({','.join('?' * len(d))})", list(d.values()))
        item_id = cur.lastrowid
        if d.get("market_value") is not None or d.get("estimated_value") is not None:
            c.execute("INSERT INTO price_history(item_id, market_value, estimated_value, source) VALUES (?,?,?,?)",
                      (item_id, d.get("market_value"), d.get("estimated_value"), d.get("value_source", "")))
        it = _item_full(c, item_id)
    bg.add_task(_after_create, item_id, d.get("estimated_value") is None and data.get("auto_estimate", True), bool(d.get("cover_url")))
    return it


async def _after_create(item_id: int, estimate: bool, had_cover: bool = True):
    try:
        await enrich_item(item_id)
    except Exception:
        pass
    try:  # un tome ajouté sans image : la recherche générale a pu prendre la jaquette d'un autre tome -> on vérifie
        with db.connect() as c:
            r = c.execute("SELECT volume, category FROM items WHERE id=?", (item_id,)).fetchone()
        await fix_cover(item_id, force=bool(r and r["volume"] and r["category"] in BOOKISH and not had_cover))
    except Exception:
        pass
    with db.connect() as c:
        r = c.execute("SELECT cover_url, cover_local FROM items WHERE id=?", (item_id,)).fetchone()
    if r and r["cover_url"] and not r["cover_local"]:
        await _download_cover(item_id, r["cover_url"])
    if estimate:
        await refresh_item(item_id)


async def enrich_item(item_id: int, force_cover=False):
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
    if not it:
        return None
    upd, extra = await enrich.enrich(it, force_cover)
    upd["extra"] = json.dumps(extra, ensure_ascii=False)
    with db.connect() as c:
        sets = ",".join(f"{k}=?" for k in upd)
        c.execute(f"UPDATE items SET {sets}, updated_at=datetime('now') WHERE id=?", list(upd.values()) + [item_id])
    return upd


@app.post("/api/items/{item_id}/enrich")
async def enrich_endpoint(item_id: int):
    upd = await enrich_item(item_id, force_cover=True)
    if upd is None:
        raise HTTPException(404)
    if upd.get("cover_url"):
        with db.connect() as c:
            c.execute("UPDATE items SET cover_local='' WHERE id=?", (item_id,))
        await _download_cover(item_id, upd["cover_url"])
    with db.connect() as c:
        return _item_full(c, item_id)


@app.get("/api/items/{item_id}")
async def get_item(item_id: int):
    with db.connect() as c:
        it = _item_full(c, item_id)
    if not it:
        raise HTTPException(404)
    return it


@app.get("/api/items/{item_id}/links")
async def item_links(item_id: int):
    """Ce qu'on peut faire depuis la fiche : lire ce tome sur Komga, compléter la série."""
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
        if not it:
            raise HTTPException(404)
        if it["category"] not in BOOKISH or it.get("status") == "sold":
            return {}
        rows = [db.row_to_dict(r) for r in c.execute("SELECT * FROM items WHERE category=? AND status IN ('owned','for_sale','wishlist') ORDER BY title", (it["category"],))]
    kids.assign(rows)
    key = next((_series_key(r) for r in rows if r["id"] == item_id), "")
    if not key:
        return {}
    g = await biblio_group(it["category"], key)
    out, vol = {}, komga.vol_number(it.get("volume"))
    if g["komga_kind"] == "volumes":
        ks = [t["komga"] for t in g["tomes"] if t["komga"]]
        out["book"] = next((b for b in ks if b["number"] == vol), None) if vol else ks[0] if len(ks) == 1 else None
    if len(g["tomes"]) > 1 or g["missing_physical"]:
        out["series"] = {"title": g["title"], "category": it["category"], "key": key, "owned": g["physical_count"], "missing": len(g["missing_physical"]), "ranges": g["missing_ranges"]}
    return out


@app.put("/api/items/{item_id}")
async def update_item(item_id: int, request: Request, bg: BackgroundTasks):
    data = await request.json()
    d = db.clean_item(data)
    d.pop("cover_local", None)
    with db.connect() as c:
        old = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
        if not old:
            raise HTTPException(404)
        if isinstance(data.get("extra"), dict):
            merged = {**(old.get("extra") or {}), **data["extra"]}
            d["extra"] = json.dumps({k: v for k, v in merged.items() if v not in (None, "")}, ensure_ascii=False)
        # changement d'état / finition => on recalcule la valeur ajustée
        if old.get("market_value") and ("condition" in d or "completeness" in d or "finish" in d) and "estimated_value" not in data:
            cat = d.get("category", old["category"])
            coef = catalog.condition_coef(cat, d.get("condition", old["condition"]), d.get("completeness", old["completeness"]))
            d["estimated_value"] = round(old["market_value"] * coef, 2)
        if d:
            sets = ",".join(f"{k}=?" for k in d)
            c.execute(f"UPDATE items SET {sets}, updated_at=datetime('now') WHERE id=?", list(d.values()) + [item_id])
        it = _item_full(c, item_id)
    if d.get("cover_url") and d["cover_url"] != old.get("cover_url"):
        bg.add_task(_download_cover, item_id, d["cover_url"])
    if "finish" in d and d["finish"] != old.get("finish") and old["category"] == "carte":
        bg.add_task(refresh_item, item_id)
    return it


@app.delete("/api/items/{item_id}")
async def delete_item(item_id: int):
    with db.connect() as c:
        for r in c.execute("SELECT filename FROM photos WHERE item_id=?", (item_id,)).fetchall():
            try:
                os.remove(os.path.join(db.PHOTOS_DIR, r["filename"]))
            except OSError:
                pass
        c.execute("DELETE FROM items WHERE id=?", (item_id,))
    return {"ok": True}


@app.post("/api/items/{item_id}/duplicate")
async def duplicate_item(item_id: int):
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
        if not it:
            raise HTTPException(404)
        d = db.clean_item(it)
        cols = ",".join(d.keys())
        cur = c.execute(f"INSERT INTO items ({cols}) VALUES ({','.join('?' * len(d))})", list(d.values()))
        return _item_full(c, cur.lastrowid)


@app.post("/api/items/{item_id}/spine")
async def add_spine(item_id: int, file: UploadFile = File(...)):
    """Photo de la vraie tranche d'un livre : elle remplace la tranche dessinée automatiquement."""
    content = await file.read()
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(413, "Photo trop lourde (25 Mo max)")
    name = f"{item_id}_spine_{uuid.uuid4().hex[:8]}.jpg"
    with open(os.path.join(db.PHOTOS_DIR, name), "wb") as f:
        f.write(content)
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT extra FROM items WHERE id=?", (item_id,)).fetchone())
        if not it:
            raise HTTPException(404)
        extra = it["extra"] or {}
        old = extra.get("spine")
        extra["spine"] = name
        c.execute("UPDATE items SET extra=? WHERE id=?", (json.dumps(extra, ensure_ascii=False), item_id))
        if old:
            try:
                os.remove(os.path.join(db.PHOTOS_DIR, os.path.basename(old)))
            except OSError:
                pass
        return _item_full(c, item_id)


@app.delete("/api/items/{item_id}/spine")
async def del_spine(item_id: int):
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT extra FROM items WHERE id=?", (item_id,)).fetchone())
        extra = (it or {}).get("extra") or {}
        if extra.pop("spine", None):
            c.execute("UPDATE items SET extra=? WHERE id=?", (json.dumps(extra, ensure_ascii=False), item_id))
    return {"ok": True}


@app.post("/api/items/{item_id}/photos")
async def add_photo(item_id: int, file: UploadFile = File(...)):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp", ".heic", ".gif"):
        ext = ".jpg"
    name = f"{item_id}_{uuid.uuid4().hex[:10]}{ext}"
    content = await file.read()
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(413, "Photo trop lourde (25 Mo max)")
    with open(os.path.join(db.PHOTOS_DIR, name), "wb") as f:
        f.write(content)
    with db.connect() as c:
        c.execute("INSERT INTO photos(item_id, filename) VALUES (?,?)", (item_id, name))
        return _item_full(c, item_id)


@app.delete("/api/photos/{photo_id}")
async def delete_photo(photo_id: int):
    with db.connect() as c:
        r = c.execute("SELECT * FROM photos WHERE id=?", (photo_id,)).fetchone()
        if r:
            try:
                os.remove(os.path.join(db.PHOTOS_DIR, r["filename"]))
            except OSError:
                pass
            c.execute("DELETE FROM photos WHERE id=?", (photo_id,))
    return {"ok": True}


# ---------------------------------------------------------------- estimation
def is_digital(item: dict) -> bool:
    return item.get("category") == "film" and str(item.get("platform", "")).startswith("Numérique")


async def compute_estimate(item: dict):
    """Renvoie {market, adjusted, coef, sources, links}."""
    cat = item.get("category", "autre")
    if is_digital(item):  # un film acheté sur Apple TV & co ne se revend pas
        return {"market": None, "adjusted": None, "coef": 1, "sources": [], "resale_net": None, "max_buy": None,
                "fees": 0, "margin": 0, "links": [], "note": "Achat numérique : lié à ton compte, non revendable"}
    market, sources = None, []
    if cat == "carte" and item.get("game") in cards.DETAIL and item.get("ref_external"):
        try:
            det = await cards.DETAIL[item["game"]](item["ref_external"])
            market = cards.card_market((det or {}).get("prices"), item.get("finish", ""))
            if market:
                sources.append(market)
        except Exception:
            pass
    else:
        res = await providers.estimate(item)
        market, sources = res["market"], res["sources"]
    coef = catalog.condition_coef(cat, item.get("condition", ""), item.get("completeness", ""))
    adjusted = round(market["median"] * coef, 2) if market and market.get("median") else None
    query = item.get("title", "")
    if cat == "carte":
        query = f"{item.get('title', '')} {item.get('number', '')}".strip()
    elif cat in ("cd", "vinyle") and item.get("subtitle"):
        query = f"{item['subtitle']} {item['title']}"
    elif cat in ("manga", "bd") and item.get("volume") and item["volume"] not in query:
        query = f"{query} tome {item['volume']}"
    elif cat == "jeu_video" and item.get("platform"):
        query = f"{query} {item['platform']}"
    fees = config.num("RESALE_FEES", 12) / 100
    margin = config.num("TARGET_MARGIN", 50) / 100
    resale_net = round(adjusted * (1 - fees), 2) if adjusted else None
    max_buy = round(resale_net / (1 + margin), 2) if resale_net else None
    return {"market": market, "adjusted": adjusted, "coef": coef, "sources": sources, "resale_net": resale_net, "max_buy": max_buy,
            "fees": fees, "margin": margin,
            "links": providers.quick_links(providers.clean_title(query) or query, cat, item.get("game", "")),
            "barcode_links": providers.quick_links(item["barcode"], cat) if item.get("barcode") else []}


async def refresh_item(item_id: int):
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
    if not it:
        return None
    est = await compute_estimate(it)
    now = datetime.now().strftime("%Y-%m-%d %H:%M")
    with db.connect() as c:
        if est["market"] and est["market"].get("median"):
            c.execute("""UPDATE items SET market_value=?, estimated_value=?, value_source=?, value_updated_at=? WHERE id=?""",
                      (est["market"]["median"], est["adjusted"], est["market"]["source"], now, item_id))
            c.execute("INSERT INTO price_history(item_id, market_value, estimated_value, source) VALUES (?,?,?,?)",
                      (item_id, est["market"]["median"], est["adjusted"], est["market"]["source"]))
        else:
            c.execute("UPDATE items SET value_updated_at=? WHERE id=?", (now, item_id))
    return est


@app.post("/api/items/{item_id}/refresh")
async def refresh_endpoint(item_id: int):
    est = await refresh_item(item_id)
    if est is None:
        raise HTTPException(404)
    with db.connect() as c:
        return {"item": _item_full(c, item_id), "estimate": est}


@app.get("/api/items/{item_id}/estimate")
async def item_estimate(item_id: int):
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
    if not it:
        raise HTTPException(404)
    return await compute_estimate(it)


@app.post("/api/estimate")
async def estimate_any(request: Request, log: int = 0):
    body = await request.json()
    est = await compute_estimate(body)
    if log:
        est["scan_id"] = log_scan("titre", body.get("title", ""), body, est)
    return est


_refresh_state = {"running": False, "done": 0, "total": 0}


async def refresh_all(older_than_days: float = 0):
    if _refresh_state["running"]:
        return
    _refresh_state.update(running=True, done=0)
    try:
        limit = (datetime.now() - timedelta(days=older_than_days)).strftime("%Y-%m-%d %H:%M")
        with db.connect() as c:
            ids = [r[0] for r in c.execute(
                "SELECT id FROM items WHERE status IN ('owned','for_sale','wishlist') AND (value_updated_at='' OR value_updated_at<?) ORDER BY value_updated_at",
                (limit,))]
        _refresh_state["total"] = len(ids)
        for i in ids:
            try:
                await refresh_item(i)
            except Exception:
                pass
            _refresh_state["done"] += 1
            await asyncio.sleep(1.5)  # on reste poli avec les API gratuites
    finally:
        _refresh_state["running"] = False


@app.post("/api/refresh-all")
async def refresh_all_endpoint(bg: BackgroundTasks):
    bg.add_task(refresh_all, 0)
    return {"started": True}


@app.get("/api/refresh-status")
async def refresh_status():
    return _refresh_state


@app.on_event("startup")
async def _startup():
    async def loop():
        await asyncio.sleep(60)
        while True:
            days = config.num("AUTO_REFRESH_DAYS", 7)
            if days > 0:
                try:
                    await refresh_all(days)
                except Exception:
                    pass
            await asyncio.sleep(6 * 3600)
    asyncio.create_task(loop())


# ---------------------------------------------------------------- recherche / scan
def _owned_matches(barcode="", title="", ref=""):
    with db.connect() as c:
        rows = []
        if barcode:
            rows = c.execute("SELECT id,title,condition,quantity,estimated_value,status FROM items WHERE barcode=?", (barcode,)).fetchall()
        if not rows and ref:
            rows = c.execute("SELECT id,title,condition,quantity,estimated_value,status FROM items WHERE ref_external=?", (ref,)).fetchall()
        return [dict(r) for r in rows]


@app.get("/api/lookup/barcode/{code}")
async def lookup_barcode(code: str, condition: str = "", asked: float | None = None):
    code = "".join(ch for ch in code if ch.isalnum())
    owned = _owned_matches(barcode=code)
    found = await providers.identify_barcode(code)
    if not found:
        found = {"title": "", "barcode": code, "category": "autre", "source": ""}
    found.setdefault("barcode", code)
    found["condition"] = condition
    est = await compute_estimate(found) if found.get("title") or code else None
    if est and not found.get("title"):
        est["links"] = providers.quick_links(code)
    diag = providers.LAST_DIAG.get(code.upper())
    scan_id = log_scan("barcode", code, found, est, asked)
    return {"found": bool(found.get("title")), "item": found, "owned": owned, "estimate": est, "diag": diag, "scan_id": scan_id}


def log_scan(kind, query, item, est, asked=None):
    with db.connect() as c:
        cur = c.execute("""INSERT INTO scans(query,title,subtitle,category,cover_url,market_value,asked_price,kind,item_json,estimate_json,condition)
                           VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                        (query, (item or {}).get("title", ""), (item or {}).get("subtitle", ""), (item or {}).get("category", ""), (item or {}).get("cover_url", ""),
                         ((est or {}).get("market") or {}).get("median"), asked, kind, json.dumps(item or {}, ensure_ascii=False),
                         json.dumps(est or {}, ensure_ascii=False), (item or {}).get("condition", "")))
        return cur.lastrowid


@app.get("/api/lookup/text")
async def lookup_text(q: str, category: str = ""):
    return {"results": await providers.search_text(q, category)}


@app.get("/api/cards/search")
async def cards_search(game: str, q: str):
    if game not in cards.SEARCH:
        raise HTTPException(400, "Jeu non géré pour la recherche automatique")
    return {"results": await cards.SEARCH[game](q)}


@app.get("/api/cards/{game}/{card_id:path}")
async def card_detail(game: str, card_id: str, finish: str = "", condition: str = "NM", log: int = 0):
    if game not in cards.DETAIL:
        raise HTTPException(400)
    det = await cards.DETAIL[game](card_id)
    if not det:
        raise HTTPException(404)
    det["owned"] = _owned_matches(ref=card_id)
    item = {"category": "carte", "game": game, "ref_external": card_id, "title": det["title"],
            "number": det.get("number", ""), "finish": finish, "condition": condition}
    market = cards.card_market(det.get("prices"), finish)
    coef = catalog.condition_coef("carte", condition)
    det["estimate"] = {"market": market, "adjusted": round(market["median"] * coef, 2) if market else None, "coef": coef,
                       "sources": [market] if market else [],
                       "links": providers.quick_links(f"{det['title']} {det.get('number', '')}".strip(), "carte", game)}
    if log:
        det["scan_id"] = log_scan("carte", det["title"], {**item, "cover_url": det.get("image", ""), "set_name": det.get("set_name", ""),
                                                          "subtitle": det.get("set_name", ""), "rarity": det.get("rarity", "")}, det["estimate"])
    return det


@app.get("/api/scans")
async def scans(limit: int = 50, offset: int = 0, q: str = "", full: int = 0):
    where, args = "", []
    if q:
        where, args = "WHERE title LIKE ? OR query LIKE ? OR subtitle LIKE ?", [f"%{q}%"] * 3
    with db.connect() as c:
        rows = [dict(r) for r in c.execute(f"SELECT * FROM scans {where} ORDER BY id DESC LIMIT ? OFFSET ?", args + [min(limit, 2000), offset])]
        total = c.execute(f"SELECT COUNT(*) FROM scans {where}", args).fetchone()[0]
    for r in rows:
        for k in ("item_json", "estimate_json"):
            v = r.pop(k, "") or ""
            if full:
                try:
                    r[k.replace("_json", "")] = json.loads(v) if v else None
                except Exception:
                    r[k.replace("_json", "")] = None
    return rows if not full else {"total": total, "scans": rows}


@app.get("/api/scans/{scan_id}")
async def scan_one(scan_id: int):
    with db.connect() as c:
        r = c.execute("SELECT * FROM scans WHERE id=?", (scan_id,)).fetchone()
    if not r:
        raise HTTPException(404)
    r = dict(r)
    item = json.loads(r.get("item_json") or "{}") or {"title": r["title"], "barcode": r["query"], "category": r["category"]}
    est = json.loads(r.get("estimate_json") or "{}") or None
    owned = _owned_matches(barcode=item.get("barcode", ""), ref=item.get("ref_external", ""))
    return {"found": bool(item.get("title")), "item": item, "estimate": est, "owned": owned, "scan_id": scan_id, "scan": {k: r[k] for k in ("created_at", "asked_price", "added_item_id", "kind")}}


@app.patch("/api/scans/{scan_id}")
async def scan_update(scan_id: int, request: Request):
    body = await request.json()
    with db.connect() as c:
        for k in ("asked_price", "added_item_id", "condition"):
            if k in body:
                c.execute(f"UPDATE scans SET {k}=? WHERE id=?", (body[k], scan_id))
    return {"ok": True}


@app.delete("/api/scans/{scan_id}")
async def scan_delete(scan_id: int):
    with db.connect() as c:
        c.execute("DELETE FROM scans WHERE id=?", (scan_id,))
    return {"ok": True}


@app.delete("/api/scans")
async def clear_scans():
    with db.connect() as c:
        c.execute("DELETE FROM scans")
    return {"ok": True}


# ---------------------------------------------------------------- statistiques
@app.get("/api/stats")
async def stats():
    with db.connect() as c:
        active = "status IN ('owned','for_sale')"
        g = c.execute(f"""SELECT COUNT(*) refs, COALESCE(SUM(quantity),0) qty,
                COALESCE(SUM(COALESCE(estimated_value,0)*quantity),0) value,
                COALESCE(SUM(COALESCE(purchase_price,0)*quantity),0) spent,
                SUM(CASE WHEN estimated_value IS NULL THEN 1 ELSE 0 END) unvalued
                FROM items WHERE {active}""").fetchone()
        by_cat = [dict(r) for r in c.execute(f"""SELECT category, COUNT(*) refs, SUM(quantity) qty,
                ROUND(COALESCE(SUM(COALESCE(estimated_value,0)*quantity),0),2) value
                FROM items WHERE {active} GROUP BY category ORDER BY value DESC""")]
        by_cond = [dict(r) for r in c.execute(f"SELECT condition, COUNT(*) n FROM items WHERE {active} GROUP BY condition ORDER BY n DESC")]
        top = [db.row_to_dict(r) for r in c.execute(f"""SELECT id,title,category,cover_url,cover_local,estimated_value,quantity,condition
                FROM items WHERE {active} AND estimated_value IS NOT NULL ORDER BY estimated_value DESC LIMIT 10""")]
        sold = c.execute("""SELECT COUNT(*) n, COALESCE(SUM(sale_price),0) revenue,
                COALESCE(SUM(sale_price - COALESCE(purchase_price,0)),0) profit FROM items WHERE status='sold'""").fetchone()
        wish = c.execute("SELECT COUNT(*) n, COALESCE(SUM(estimated_value),0) v FROM items WHERE status='wishlist'").fetchone()
        today = datetime.now().strftime("%Y-%m-%d")
        c.execute("INSERT INTO snapshots(day,total_value,total_items) VALUES (?,?,?) ON CONFLICT(day) DO UPDATE SET total_value=excluded.total_value, total_items=excluded.total_items",
                  (today, round(g["value"], 2), g["qty"]))
        snaps = [dict(r) for r in c.execute("SELECT * FROM snapshots ORDER BY day DESC LIMIT 365")][::-1]
    return {"refs": g["refs"], "qty": g["qty"], "value": round(g["value"], 2), "spent": round(g["spent"], 2),
            "unvalued": g["unvalued"] or 0, "by_category": by_cat, "by_condition": by_cond, "top": top,
            "sold": dict(sold), "wishlist": dict(wish), "history": snaps}


# ---------------------------------------------------------------- export / sauvegarde
@app.get("/api/export.csv")
async def export_csv():
    with db.connect() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM items ORDER BY category, title")]
    buf = io.StringIO()
    if rows:
        w = csv.DictWriter(buf, fieldnames=list(rows[0].keys()), delimiter=";")
        w.writeheader()
        w.writerows(rows)
    return Response("﻿" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f"attachment; filename=collecmaison_{datetime.now():%Y%m%d}.csv"})


@app.get("/api/backup.json")
async def backup():
    with db.connect() as c:
        data = {t: [dict(r) for r in c.execute(f"SELECT * FROM {t}")] for t in ("items", "photos", "price_history", "scans")}
    return Response(json.dumps({"version": VERSION, "date": datetime.now().isoformat(), **data}, ensure_ascii=False),
                    media_type="application/json",
                    headers={"Content-Disposition": f"attachment; filename=collecmaison_{datetime.now():%Y%m%d}.json"})


@app.post("/api/import.json")
async def import_backup(file: UploadFile = File(...)):
    data = json.loads(await file.read())
    n = 0
    with db.connect() as c:
        existing = {r[0] for r in c.execute("SELECT id FROM items")}
        for it in data.get("items", []):
            if it.get("id") in existing:
                continue
            d = db.clean_item(it)
            d["id"] = it.get("id")
            cols = ",".join(d.keys())
            c.execute(f"INSERT INTO items ({cols}) VALUES ({','.join('?' * len(d))})", list(d.values()))
            n += 1
        for t in ("price_history",):
            for r in data.get(t, []):
                if r.get("item_id") in existing:
                    continue
                c.execute("INSERT INTO price_history(item_id,market_value,estimated_value,source,created_at) VALUES (?,?,?,?,?)",
                          (r["item_id"], r.get("market_value"), r.get("estimated_value"), r.get("source", ""), r.get("created_at")))
    return {"imported": n}


# ---------------------------------------------------------------- bibliothèque (étagères) & Komga
BOOKISH = ("manga", "bd", "livre", "livre_enfant", "livre_bebe", "magazine")


def _series_key(it):
    """Les tomes d'une même série se rangent ensemble, même si chaque tome a son sous-titre
    (« One Piece, Tome 47 : Nuageux… » et « ONE PIECE T.46 » -> « one piece »)."""
    if it["category"] not in BOOKISH:
        return f"item-{it['id']}"
    if it.get("_sk"):
        return it["_sk"]
    x = it.get("extra")
    if isinstance(x, str):
        try:
            x = json.loads(x or "{}")
        except Exception:
            x = {}
    if (x or {}).get("series"):
        return komga.norm(x["series"])
    if it.get("volume") or re.search(r"(?i)\b(tome|t\.|vol\.?|volume)\s*\d", it.get("title", "")):
        return komga.norm(providers.series_name(it["title"]))
    return komga.norm(it["title"])


def _physical_groups(rows):
    shelves = {}
    for it in rows:
        sh = shelves.setdefault(it["category"], {})
        key = _series_key(it)
        g = sh.get(key)
        cover = (f"/media/covers/{it['cover_local']}" if it.get("cover_local") else
                 f"/media/photos/{it['photo']}" if it.get("photo") else it.get("cover_url") or "")
        vol = komga.vol_number(it.get("volume"))
        if not g:
            g = sh[key] = {"key": key, "category": it["category"], "title": it["title"], "subtitle": it.get("subtitle") or it.get("platform") or "", "platform": it.get("platform") or "",
                           "cover": cover, "first_vol": vol, "count": 0, "qty": 0, "volumes": [], "value": 0.0,
                           "item_id": it["id"], "condition": it.get("condition", "")}
        g["count"] += 1
        g["qty"] += it.get("quantity") or 1
        x = it.get("extra") or {}
        try:
            g["total"] = max(g.get("total", 0), int(float(x.get("volumes_total") or 0)))
        except Exception:
            pass
        g["value"] += (it.get("estimated_value") or 0) * (it.get("quantity") or 1)
        if vol:
            g["volumes"].append(vol)
            try:
                if not g["first_vol"] or float(vol) < float(g["first_vol"]):
                    g["first_vol"], g["cover"] = vol, cover or g["cover"]
            except ValueError:
                pass
        if not g["cover"] and cover:
            g["cover"] = cover
        if it.get("_sname") and g["count"] > 1:
            g["title"] = it["_sname"]
        elif g["count"] > 1 and it["category"] in BOOKISH:  # titre de série sans le numéro
            g["title"] = providers.series_name(g["title"]) or re.sub(r"(?i)\s*[-–—:,]?\s*(tome|t\.|vol\.?|volume)?\s*\d+\s*$", "", g["title"]).strip(" -–—:,") or g["title"]

    for sh in shelves.values():  # tomes manquants, pour les mettre en évidence sur les étagères
        for g in sh.values():
            vols = sorted({int(v) for v in g.get("volumes", []) if isinstance(v, (int, float)) or str(v).isdigit()})
            if g["count"] > 1 and vols and vols[-1] < 400:
                top = max(vols[-1], g.get("total", 0))
                g["missing"] = len([n for n in range(1, top + 1) if n not in vols])
                g["gaps"] = len([n for n in range(1, vols[-1] + 1) if n not in vols])
    return shelves


def _lib_category(name: str) -> str:
    n = (name or "").lower()
    if any(k in n for k in ("bd", "comic", "bande")):
        return "bd"
    if any(k in n for k in ("livre", "book", "roman", "ebook", "novel")):
        return "livre"
    return "manga"


@app.get("/api/series/loose")
def series_loose():
    """Livres qui ne font partie d'aucune série (pour les regrouper à la main) + séries existantes."""
    with db.connect() as c:
        rows = [db.row_to_dict(r) for r in c.execute("SELECT * FROM items WHERE status IN ('owned','for_sale','wishlist') AND category IN (%s)" % ",".join("?" * len(BOOKISH)), BOOKISH)]
    kids.assign(rows)
    count, name = {}, {}
    for r in rows:
        k = (r["category"], _series_key(r))
        count[k] = count.get(k, 0) + 1
        name[k] = r.get("_sname") or ""
    loose = [{"id": r["id"], "title": r["title"], "category": r["category"], "subtitle": r.get("subtitle") or "",
              "cover": f"/media/covers/{r['cover_local']}" if r.get("cover_local") else r.get("cover_url") or ""}
             for r in rows if count[(r["category"], _series_key(r))] == 1 and not r.get("volume")]
    series = sorted({n for n in name.values() if n} | {(db.row_to_dict(r).get("extra") or {}).get("series", "") for r in rows if isinstance(r.get("extra"), dict)} - {""})
    return {"loose": loose, "series": series}


@app.post("/api/series/assign")
async def series_assign(request: Request):
    data = await request.json()
    name = (data.get("series") or "").strip()
    ids = [int(i) for i in data.get("ids", [])]
    if not ids:
        raise HTTPException(400, "Aucun livre choisi")
    with db.connect() as c:
        for i in ids:
            r = c.execute("SELECT extra FROM items WHERE id=?", (i,)).fetchone()
            if not r:
                continue
            x = json.loads(r["extra"] or "{}")
            if name:
                x["series"] = name
            else:
                x.pop("series", None)
            c.execute("UPDATE items SET extra=?, updated_at=datetime('now') WHERE id=?", (json.dumps(x, ensure_ascii=False), i))
    return {"ok": True, "n": len(ids)}


# ---- catalogue d'une série sans numéros (T'choupi, P'tit Loup…) : tous les livres qui existent, ceux que tu as, ceux qui manquent
def _ctitle(t: str, name: str = "") -> str:
    n = kids.norm(re.sub(r"(?i)\s*[-–—(]\s*(edition|édition|nouvelle|ed\.|poche|cartonn).*$", "", t or ""))
    return n


async def _series_catalog_fetch(name: str, author: str = ""):
    key = kids.norm(name)
    out, seen = [], set()
    async with providers.client() as c:
        qs = [f'intitle:"{name}"' + (f' inauthor:"{author}"' if author else "")]
        if author:
            qs.append(f'intitle:"{name}"')
        for q in qs:
            for start in (0, 40, 80):
                try:
                    r = await providers.gbooks(c, {"q": q, "maxResults": 40, "startIndex": start, "langRestrict": "fr", "printType": "books"}, timeout=12)
                    items = r.json().get("items") or []
                except Exception:
                    items = []
                for it in items:
                    v = it.get("volumeInfo") or {}
                    t = v.get("title", "")
                    if key not in kids.norm(t).replace(" ", "") and key not in kids.norm(t):
                        continue
                    nt = _ctitle(t)
                    if not nt or nt in seen:
                        continue
                    seen.add(nt)
                    ids = {i["type"]: i["identifier"] for i in v.get("industryIdentifiers", [])}
                    out.append({"title": t, "author": ", ".join(v.get("authors", [])), "year": (v.get("publishedDate") or "")[:4],
                                "cover_url": (v.get("imageLinks") or {}).get("thumbnail", "").replace("http://", "https://"),
                                "barcode": ids.get("ISBN_13", ids.get("ISBN_10", "")), "publisher": v.get("publisher", "")})
                if len(items) < 40:
                    break
        if not out:
            for b in await providers.books_by_text(c, f"{name} {author}".strip()):
                nt = _ctitle(b["title"])
                if key in kids.norm(b["title"]) and nt not in seen:
                    seen.add(nt)
                    out.append({"title": b["title"], "author": b.get("subtitle", ""), "year": b.get("year", ""), "cover_url": b.get("cover_url", ""),
                                "barcode": b.get("barcode", ""), "publisher": b.get("publisher", "")})
    return sorted(out, key=lambda b: b["title"].lower())


def _catalog_cached(name: str):
    with db.connect() as c:
        r = c.execute("SELECT data FROM ratings_cache WHERE key=? AND fetched > datetime('now','-14 days')", ("serie|" + kids.norm(name),)).fetchone()
    return json.loads(r["data"]) if r else None


def _catalog_view(name: str, books: list):
    with db.connect() as c:
        rows = [db.row_to_dict(r) for r in c.execute("SELECT * FROM items WHERE status IN ('owned','for_sale','wishlist') AND category IN (%s)" % ",".join("?" * len(BOOKISH)), BOOKISH)]
    kids.assign(rows)
    key = kids.norm(name)
    mine = [r for r in rows if r.get("_sk") == key or kids.norm(name) in kids.norm(r["title"])]
    have = {}
    for r in mine:
        have[_ctitle(r["title"])] = r
    out = []
    for b in books:
        nt = _ctitle(b["title"])
        m = have.get(nt)
        if not m:
            m = next((r for k2, r in have.items() if k2 and (shelf.similarity(k2, nt) >= 0.86)), None)
        out.append({**b, "owned_id": m["id"] if m and m["status"] != "wishlist" else None, "wish_id": m["id"] if m and m["status"] == "wishlist" else None})
    return {"name": name, "books": out, "owned": sum(1 for b in out if b["owned_id"]), "missing": sum(1 for b in out if not b["owned_id"]),
            "extra_owned": len([r for r in mine if r["status"] != "wishlist"]) - sum(1 for b in out if b["owned_id"])}


@app.get("/api/series/catalog")
async def series_catalog(name: str, author: str = "", refresh: int = 0):
    name = name.strip()
    if not name:
        raise HTTPException(400, "Nom de série vide")
    books = None if refresh else _catalog_cached(name)
    if books is None:
        books = await _series_catalog_fetch(name, author)
        if books:
            with db.connect() as c:
                c.execute("INSERT OR REPLACE INTO ratings_cache(key, data, fetched) VALUES (?,?,datetime('now'))", ("serie|" + kids.norm(name), json.dumps(books, ensure_ascii=False)))
    return _catalog_view(name, books)


@app.post("/api/series/create")
async def series_create(request: Request, bg: BackgroundTasks):
    """Crée une série qui existe vraiment : les livres choisis deviennent des fiches (possédés ou envies), rattachées à la série."""
    b = await request.json()
    name = (b.get("name") or "").strip()
    cat_ = b.get("category") if b.get("category") in BOOKISH else "livre_enfant"
    made = 0
    with db.connect() as c:
        have = {_ctitle(r["title"]) for r in c.execute("SELECT title FROM items WHERE category=?", (cat_,))}
        for bk in b.get("books", [])[:300]:
            if _ctitle(bk.get("title", "")) in have:
                continue
            d = db.clean_item({"category": cat_, "title": bk["title"], "subtitle": bk.get("author", ""), "publisher": bk.get("publisher", ""), "year": bk.get("year") or None,
                               "barcode": bk.get("barcode", ""), "cover_url": bk.get("cover_url", ""), "status": "owned" if bk.get("status") == "owned" else "wishlist",
                               "condition": "bon", "extra": {"series": name}})
            cols = ",".join(d.keys())
            c.execute(f"INSERT INTO items ({cols}) VALUES ({','.join('?' * len(d))})", list(d.values()))
            made += 1
    return {"created": made}


@app.get("/api/biblio/shelves")
async def biblio_shelves(source: str = "papier"):
    with db.connect() as c:
        rows = [db.row_to_dict(r) for r in c.execute("""SELECT i.*, (SELECT filename FROM photos p WHERE p.item_id=i.id ORDER BY id LIMIT 1) AS photo
                FROM items i WHERE status IN ('owned','for_sale') ORDER BY title COLLATE NOCASE""")]
    kids.assign(rows)
    shelves = _physical_groups(rows)
    for cat_id in ("livre_enfant", "livre_bebe"):
        for g in shelves.get(cat_id, {}).values():
            if g["count"] > 1 and not g.get("volumes"):
                bk = _catalog_cached(g["title"])
                if bk:
                    g["missing"] = _catalog_view(g["title"], bk)["missing"]
    kidx = []
    kst = await komga.status()
    if kst.get("ok"):
        try:
            kidx = await komga.index()
        except Exception:
            kidx = []
    out = []
    for cdef in catalog.CATEGORIES:
        groups = list(shelves.get(cdef["id"], {}).values())
        if not groups:
            continue
        for g in groups:
            g["volumes"] = sorted(set(g["volumes"]), key=lambda v: float(v))
            g["value"] = round(g["value"], 2)
            if kidx and g["category"] in BOOKISH:
                m = komga.match_in(kidx, g["title"])
                if m:
                    g["komga"] = {"id": m["id"], "books": m["books"], "read": m["read"]}
                    if not g["cover"]:
                        g["cover"] = m["thumb"]
        groups.sort(key=lambda g: g["title"].lower())
        out.append({**cdef, "groups": groups})
    if source == "mix" and kidx:
        matched = {g["komga"]["id"] for sh in out for g in sh["groups"] if g.get("komga")}
        libs = {l["id"]: l["name"] for l in kst.get("libraries", [])}
        by_cat = {sh["id"]: sh for sh in out}
        for s in kidx:
            if s["id"] in matched:
                continue
            catid = _lib_category(libs.get(s["library_id"], ""))
            sh = by_cat.get(catid)
            if not sh:
                cdef = next(c for c in catalog.CATEGORIES if c["id"] == catid)
                sh = by_cat[catid] = {**cdef, "groups": []}
                out.append(sh)
            sh["groups"].append({"key": f"komga-{s['id']}", "category": catid, "title": s["title"], "subtitle": s.get("authors", ""),
                                 "cover": s["thumb"], "count": 0, "qty": 0, "volumes": [], "value": 0, "digital_only": True,
                                 "komga": {"id": s["id"], "books": s["books"], "read": s["read"]}})
        for sh in out:
            sh["groups"].sort(key=lambda g: g["title"].lower())
        order = [c["id"] for c in catalog.CATEGORIES]
        out.sort(key=lambda sh: order.index(sh["id"]))
    return {"shelves": out, "komga": kst}


@app.get("/api/biblio/group")
async def biblio_group(category: str, key: str):
    with db.connect() as c:
        rows = [db.row_to_dict(r) for r in c.execute("""SELECT i.*, (SELECT filename FROM photos p WHERE p.item_id=i.id ORDER BY id LIMIT 1) AS photo
                FROM items i WHERE category=? AND status IN ('owned','for_sale','wishlist') ORDER BY title""", (category,))]
    kids.assign(rows)
    items = [r for r in rows if _series_key(r) == key]
    if not items:
        raise HTTPException(404)
    kseries, kbooks = None, []
    if category in BOOKISH and komga.configured():
        try:
            kidx = await komga.index()
            m = komga.match_in(kidx, items[0]["title"])
            if m:
                kseries, kbooks = await komga.series_detail(m["id"])
        except Exception:
            pass
    res = _tome_map(items, kseries, kbooks, await _total_hint(items, kseries))
    if items[0].get("_sname"):
        res["title"] = items[0]["_sname"]
        a = [i.get("subtitle") for i in items if i.get("subtitle")]
        res["authors"] = max(set(a), key=a.count) if a else res["authors"]
    return res


_total_tasks: dict = {}


async def _total_hint(items, kseries=None) -> int:
    """Série en cours sans total connu : estimation du dernier tome paru (Google Books + BnF), mise en cache."""
    if not items or items[0]["category"] not in ("manga", "bd", "livre_enfant"):
        return 0
    try:
        first = items[0]
        x = first.get("extra") or {}
        if isinstance(x, str):
            x = json.loads(x or "{}")
        title = x.get("series") or providers.series_name(first.get("title", "")) or (kseries or {}).get("title", "")
        async def run():
            async with providers.client() as cl:
                return await asyncio.wait_for(covers.series_total(cl, title, first.get("publisher", ""), first["category"]), timeout=40)
        key = f"{title}|{first.get('publisher', '')}"
        task = _total_tasks.get(key)
        if task is None or (task.done() and task.exception()):
            task = _total_tasks[key] = asyncio.ensure_future(run())
        try:
            return await asyncio.wait_for(asyncio.shield(task), timeout=3)
        except asyncio.TimeoutError:
            return 0
    except Exception:
        return 0


def _komga_kind(kbooks) -> str:
    """Les séries Komga téléchargées chapitre par chapitre (scans) ne sont pas des tomes : on ne les mélange pas."""
    if not kbooks:
        return ""
    chap = sum(1 for b in kbooks if re.search(r"(?i)\b(chap(itre|ter)?|ch\.|ep(isode)?)\b", f"{b.get('title', '')}"))
    vols = sum(1 for b in kbooks if re.search(r"(?i)\b(tome|vol(ume)?|t\.?\s*\d)", f"{b.get('title', '')}"))
    if vols >= len(kbooks) * 0.5:
        return "volumes"
    pages = [b.get("pages") or 0 for b in kbooks if b.get("pages")]
    avg = sum(pages) / len(pages) if pages else 0
    if chap >= len(kbooks) * 0.5 or (avg and avg < 70) or len(kbooks) > 160:
        return "chapters"
    return "volumes"


def _ranges(nums):
    """[1,2,3,5,7,8] -> « 1–3 · 5 · 7–8 »"""
    out, run = [], []
    for n in sorted(set(nums)):
        if run and n == run[-1] + 1:
            run.append(n)
        else:
            if run:
                out.append(f"{run[0]}–{run[-1]}" if len(run) > 2 else " · ".join(map(str, run)))
            run = [n]
    if run:
        out.append(f"{run[0]}–{run[-1]}" if len(run) > 2 else " · ".join(map(str, run)))
    return " · ".join(out)


def _tome_map(items, kseries, kbooks, total_hint: int = 0):
    kind = _komga_kind(kbooks)
    tomes = {}

    def slot(n, uid=None):
        key = n or (f"?{uid}" if uid else "?")   # livres sans numéro : une case chacun
        return tomes.setdefault(key, {"number": n or "?", "physical": [], "wish": [], "komga": None})

    owned_items = [it for it in items if it.get("status") != "wishlist"]
    for it in items:
        rec = {"id": it["id"], "condition": it.get("condition", ""), "quantity": it.get("quantity", 1), "status": it.get("status"),
               "value": it.get("estimated_value"), "title": it["title"],
               "cover": (f"/media/covers/{it['cover_local']}" if it.get("cover_local") else it.get("cover_url") or "")}
        slot(komga.vol_number(it.get("volume")), it["id"] if it["category"] in kids.KIDS else None)["wish" if it.get("status") == "wishlist" else "physical"].append(rec)
    if kind == "volumes":
        for bk in kbooks:
            slot(bk["number"])["komga"] = bk

    def sortkey(t):
        try:
            return (0, float(t["number"]))
        except ValueError:
            return (1, 0)
    lst = sorted(tomes.values(), key=sortkey)
    nums = [float(t["number"]) for t in lst if t["number"] != "?" and (t["physical"] or t["komga"]) and float(t["number"]).is_integer()]
    total, sstatus = 0, ""
    for it in items:
        x = it.get("extra") or {}
        if isinstance(x, str):
            try:
                x = json.loads(x or "{}")
            except Exception:
                x = {}
        try:
            total = max(total, int(float(x.get("volumes_total") or 0)))
        except Exception:
            pass
        sstatus = sstatus or x.get("status", "")
    if kind == "volumes":
        try:
            total = max(total, int(((kseries or {}).get("total_books")) or 0))
        except Exception:
            pass
    total_src = "known" if total else ""
    if total_hint and total_hint > total and sstatus != "Terminée":
        total, total_src = total_hint, "estimated"
    sstatus = sstatus or {"ENDED": "Terminée", "ONGOING": "En cours", "HIATUS": "En pause", "ABANDONED": "Arrêtée"}.get((kseries or {}).get("status", ""), "")
    last = int(max(nums + ([float(total)] if 0 < total < 400 else []))) if (nums or total) else 0
    have_phys = {int(float(t["number"])) for t in lst if t["physical"] and t["number"] != "?" and float(t["number"]).is_integer()}
    missing = [n for n in range(1, last + 1) if n not in have_phys]
    wished = {int(float(t["number"])) for t in lst if t["wish"] and t["number"] != "?" and float(t["number"]).is_integer()}
    first = items[0] if items else {}
    chapters = []
    if kind == "chapters":
        chapters = sorted(kbooks, key=lambda bk: float(bk.get("number_sort") or komga.vol_number(bk.get("number")) or 0))
    title = (kseries or {}).get("title") or providers.series_name(first.get("title", "")) or first.get("title", "")
    phys_tomes = [t for t in lst if t["physical"]]
    return {
        "title": title, "category": first.get("category", "manga"),
        "authors": (kseries or {}).get("authors") or first.get("subtitle", ""),
        "publisher": first.get("publisher", "") or (kseries or {}).get("publisher", ""), "summary": (kseries or {}).get("summary", ""),
        "komga": kseries, "komga_kind": kind, "tomes": lst, "chapters": chapters,
        "missing_physical": [str(n) for n in missing], "missing_ranges": _ranges(missing), "wished": sorted(wished),
        "volumes_total": total, "total_source": total_src, "last_known": last, "status": sstatus,
        "physical_count": len(phys_tomes), "copies": sum(p.get("quantity") or 1 for t in phys_tomes for p in t["physical"]),
        "komga_count": len(kbooks), "komga_read": sum(1 for bk in kbooks if bk.get("completed")),
        "value": round(sum((p["value"] or 0) * (p["quantity"] or 1) for t in lst for p in t["physical"]), 2),
        "cover": next((p["cover"] for t in lst for p in t["physical"] if p["cover"]), "") or ((kseries or {}).get("thumb") or ""),
    }


@app.get("/api/komga/status")
async def komga_status():
    return await komga.status()


@app.get("/api/komga/home")
async def komga_home():
    st = await komga.status()
    if not st.get("ok"):
        return {"status": st}
    res = {"status": st}
    try:
        res["in_progress"] = await komga.in_progress()
    except Exception:
        res["in_progress"] = []
    try:
        res["latest"] = await komga.latest_series()
    except Exception:
        res["latest"] = []
    return res


@app.get("/api/komga/series")
async def komga_series(library_id: str = "", search: str = "", page: int = 0, size: int = 60):
    if not komga.configured():
        raise HTTPException(400, "Komga non configuré")
    res = await komga.list_series(library_id, search, page, size)
    with db.connect() as c:
        rows = [dict(r) for r in c.execute("SELECT title, volume FROM items WHERE category IN ('manga','bd','livre','livre_enfant','livre_bebe','magazine') AND status IN ('owned','for_sale')")]
    for s in res["items"]:
        vols = {komga.vol_number(r["volume"]) for r in rows if komga.same_series(r["title"], s["title"])}
        s["physical"] = len(vols) if vols else 0
    return res


@app.get("/api/komga/series/{series_id}")
async def komga_series_detail(series_id: str):
    s, books = await komga.series_detail(series_id)
    with db.connect() as c:
        rows = [db.row_to_dict(r) for r in c.execute(
            "SELECT * FROM items WHERE category IN ('manga','bd','livre','livre_enfant','livre_bebe') AND status IN ('owned','for_sale','wishlist')")]
    items = [r for r in rows if komga.same_series(r["title"], s["title"])]
    return _tome_map(items, s, books, await _total_hint(items, s))


@app.get("/api/komga/thumb/{kind}/{kid}")
async def komga_thumb(kind: str, kid: str):
    data, ctype = await komga.thumbnail(kind, kid)
    if not data:
        raise HTTPException(404)
    return Response(data, media_type=ctype or "image/jpeg", headers={"Cache-Control": "max-age=86400"})


# ---------------------------------------------------------------- actions groupées
@app.post("/api/items/bulk")
async def bulk(request: Request, bg: BackgroundTasks):
    body = await request.json()
    ids = [int(i) for i in body.get("ids", [])][:5000]
    action = body.get("action")
    if not ids:
        return {"ok": True, "n": 0}
    q = ",".join("?" * len(ids))
    with db.connect() as c:
        if action == "delete":
            for r in c.execute(f"SELECT filename FROM photos WHERE item_id IN ({q})", ids).fetchall():
                try:
                    os.remove(os.path.join(db.PHOTOS_DIR, r["filename"]))
                except OSError:
                    pass
            c.execute(f"DELETE FROM items WHERE id IN ({q})", ids)
        elif action == "update":
            d = db.clean_item({k: v for k, v in (body.get("data") or {}).items() if k in ("status", "location", "condition", "category", "completeness")})
            if d:
                c.execute(f"UPDATE items SET {','.join(f'{k}=?' for k in d)}, updated_at=datetime('now') WHERE id IN ({q})", list(d.values()) + ids)
    if action == "refresh":
        async def run():
            for i in ids:
                try:
                    await refresh_item(i)
                except Exception:
                    pass
                await asyncio.sleep(1.2)
        bg.add_task(run)
    if action == "enrich":
        async def run2():
            for i in ids:
                try:
                    await enrich_endpoint(i)
                except Exception:
                    pass
                await asyncio.sleep(1.0)
        bg.add_task(run2)
    return {"ok": True, "n": len(ids)}


# ---------------------------------------------------------------- réglages
@app.get("/api/settings")
async def get_settings():
    return {"settings": config.public()}


@app.put("/api/settings")
async def put_settings(request: Request):
    body = await request.json()
    config.set_many(body.get("values", {}))
    komga.reset()
    plex.reset()
    providers._ebay_token.update(value=None, exp=0)
    r = JSONResponse({"settings": config.public(), "komga": await komga.status(), "plex": await plex.status()})
    if "APP_PASSWORD" in body.get("values", {}) and cfg("APP_PASSWORD"):
        r.set_cookie("cm_auth", _token(), max_age=3600 * 24 * 180, httponly=True, samesite="lax")
    return r


# ---------------------------------------------------------------- liseuse Komga (passe par CollecMaison : rien à exposer)
@app.get("/api/komga/books/{book_id}")
async def komga_book(book_id: str):
    b = await komga.get(f"/api/v1/books/{book_id}", ttl=5)
    pages = await komga.get(f"/api/v1/books/{book_id}/pages", ttl=600)
    out = komga.fmt_book(b)
    out["pages_info"] = [{"n": p.get("number"), "w": p.get("width"), "h": p.get("height")} for p in pages]
    out["media_type"] = (b.get("media") or {}).get("mediaProfile") or (b.get("media") or {}).get("mediaType", "")
    for rel in ("previous", "next"):
        try:
            nb = await komga.get(f"/api/v1/books/{book_id}/{rel}", ttl=60)
            out[rel] = {"id": nb["id"], "number": komga.vol_number((nb.get("metadata") or {}).get("number"))}
        except Exception:
            out[rel] = None
    try:
        s = await komga.get(f"/api/v1/series/{b['seriesId']}", ttl=60)
        out["series_title"] = (s.get("metadata") or {}).get("title") or s.get("name")
        out["reading_direction"] = (s.get("metadata") or {}).get("readingDirection", "")
        out["library_id"] = s.get("libraryId", "")
        out["series_path"] = s.get("url", "")
        md = s.get("metadata") or {}
        out["series_hint"] = " ".join([md.get("publisher", ""), md.get("language", ""), " ".join(md.get("genres") or []), " ".join(md.get("tags") or [])]).lower()
        try:  # la même série dans la collection papier dit si c'est un manga ou une BD
            k = komga.norm(out["series_title"])
            with db.connect() as cx:
                cats = {r["category"] for r in cx.execute("SELECT category, title FROM items WHERE category IN ('manga','bd')") if komga.same_series(r["title"], out["series_title"]) or komga.norm(r["title"]) == k}
            out["paper_category"] = "manga" if "manga" in cats else "bd" if "bd" in cats else ""
        except Exception:
            out["paper_category"] = ""
        st = await komga.status()
        out["library_name"] = next((l["name"] for l in st.get("libraries", []) if l["id"] == out["library_id"]), "")
    except Exception:
        pass
    out["reading"] = resolve_reading(out)
    out["panel_fixes"] = _panel_fixes(book_id)
    return out


# ---------------------------------------------------------------- cases corrigées à la main : {page: [[x, y, w, h, contour?], …]} (fractions de la page)
def _panel_fixes(book_id):
    try:
        return json.loads(db.get_setting(f"pfix:{book_id}") or "{}")
    except Exception:
        return {}


@app.put("/api/panel-fixes/{book_id}/{page}")
async def put_panel_fix(book_id: str, page: int, request: Request):
    """body : {rects: [...]} dans l'ordre de lecture ; null = revenir à la détection automatique"""
    if not re.fullmatch(r"[\w-]+", book_id) or page < 1:
        raise HTTPException(400)
    rects, F, out = (await request.json()).get("rects"), _panel_fixes(book_id), []
    frac = lambda v: round(min(1.0, max(0.0, float(v))), 5)
    try:
        for r in rects or []:
            x, y, w, h = map(frac, r[:4])
            if w < 0.01 or h < 0.005:
                continue
            poly = [[frac(a), frac(b)] for a, b in r[4]][:40] if len(r) > 4 and r[4] else None
            out.append([x, y, w, h] + ([poly] if poly else []))
    except (TypeError, ValueError):
        raise HTTPException(400, "Cases illisibles")
    if len(out) > 80:
        raise HTTPException(400, "Trop de cases sur cette page")
    if out:
        F[str(page)] = out
    else:
        F.pop(str(page), None)
    db.set_setting(f"pfix:{book_id}", json.dumps(F))
    return {"rects": out or None}


# ---------------------------------------------------------------- journal de lecture
@app.post("/api/reading-log")
async def reading_log(request: Request):
    """body : {day, book_id, series_id, series, number, pages, seconds, finished} ; s'ajoute au total du jour"""
    b = await request.json()
    day, bid = str(b.get("day") or ""), str(b.get("book_id") or "")
    if not re.fullmatch(r"\d{4}-\d\d-\d\d", day) or not re.fullmatch(r"[\w-]+", bid):
        raise HTTPException(400)
    pages, secs = max(0, min(3000, int(b.get("pages") or 0))), max(0, min(86400, int(b.get("seconds") or 0)))
    with db.connect() as c:
        c.execute("""INSERT INTO reading_log(day,book_id,series_id,series,number,pages,seconds,finished) VALUES (?,?,?,?,?,?,?,?)
                     ON CONFLICT(day,book_id) DO UPDATE SET pages=pages+excluded.pages, seconds=seconds+excluded.seconds, finished=MAX(finished,excluded.finished)""",
                  (day, bid, str(b.get("series_id") or "")[:80], str(b.get("series") or "")[:200], str(b.get("number") or "")[:20], pages, secs, 1 if b.get("finished") else 0))
    return {"ok": True}


async def _next_reads(size=12):
    """À lire ensuite : la suite des séries commencées, puis des séries jamais ouvertes proches de ce qui est déjà lu."""
    deck, discover = [], []
    try:
        deck = await komga.on_deck(size)
    except Exception:
        pass
    try:
        idx = await komga.index()
        taste = {}
        for s in idx:
            if s["read"] or s["in_progress"]:
                for k in [s["publisher"].lower()] + [a.strip().lower() for a in s["authors"].split(",")]:
                    if k:
                        taste[k] = taste.get(k, 0) + 1 + min(5, s["read"]) / 5
        for s in idx:
            if s["read"] or s["in_progress"] or not s["books"]:
                continue
            au = next((a.strip() for a in s["authors"].split(",") if a.strip().lower() in taste), "")
            sc = (3 * taste[au.lower()] if au else 0) + taste.get(s["publisher"].lower(), 0)
            if sc:
                discover.append((sc, {**s, "why": f"Du même auteur : {au}" if au else f"Aussi chez {s['publisher']}"}))
        discover = [s for _, s in sorted(discover, key=lambda t: -t[0])[:size]]
    except Exception:
        discover = []
    return {"next": deck, "discover": discover}


@app.get("/api/reading-next")
async def reading_next():
    return await _next_reads() if komga.configured() else {"next": [], "discover": []}


@app.get("/api/reading-stats")
async def reading_stats():
    with db.connect() as c:
        days = [dict(r) for r in c.execute("SELECT day, SUM(pages) pages, SUM(seconds) seconds, SUM(finished) finished FROM reading_log WHERE day >= date('now','-400 days') GROUP BY day ORDER BY day")]
        top = [dict(r) for r in c.execute("""SELECT series_id, series, SUM(pages) pages, SUM(seconds) seconds, COUNT(DISTINCT book_id) books FROM reading_log
                WHERE day >= date('now','-90 days') GROUP BY series_id, series HAVING SUM(pages) > 0 ORDER BY pages DESC LIMIT 8""")]
        first = c.execute("SELECT MIN(day) FROM reading_log").fetchone()[0]
    lib = {}
    try:
        idx = await komga.index()
        done = [s for s in idx if s["books"] and s["read"] >= s["books"]]
        lib = {"read": sum(s["read"] for s in idx), "books": sum(s["books"] for s in idx), "finished": len(done), "series": len(idx),
               "started": sum(1 for s in idx if (s["read"] or s["in_progress"]) and s["read"] < s["books"]),
               "finished_list": [{k: s[k] for k in ("id", "title", "books", "thumb")} for s in done[:40]]}
    except Exception:
        pass
    return {"days": days, "top": top, "since": first, "library": lib, **(await reading_next())}


# ---------------------------------------------------------------- mode de lecture par défaut : série > dossier > bibliothèque
def _prefs():
    try:
        return json.loads(db.get_setting("reading_prefs") or "{}")
    except Exception:
        return {}


def _norm_path(p: str) -> str:
    return (p or "").replace("\\", "/").rstrip("/")


def resolve_reading(b: dict) -> dict:
    """Réglage à appliquer : automatique < bibliothèque < dossier < série (chaque niveau ne remplace que ce qu'il définit)."""
    P = _prefs()
    sid, lib, path = b.get("series_id"), b.get("library_id"), _norm_path(b.get("series_path"))
    rd = b.get("reading_direction") or ""
    hint = f"{b.get('library_name', '')} {path}".lower()
    meta = b.get("series_hint", "")
    BD_PUB = ("dargaud", "dupuis", "lombard", "casterman", "albert rené", "albert rene", "soleil", "bamboo", "fluide glacial", "futuropolis", "humanoïdes", "humanoides", "marvel", "dc comics", "urban comics", "hachette")
    MANGA_PUB = ("kana", "pika", "ki-oon", "kioon", "kurokawa", "kazé", "kaze", "tonkam", "akata", "doki-doki", "meian", "mangetsu", "noeve", "shueisha", "kodansha", "shogakukan")
    mode = ("rtl" if "RIGHT_TO_LEFT" in rd else "webtoon" if "WEBTOON" in rd else "vertical" if "VERTICAL" in rd else "ltr" if "LEFT_TO_RIGHT" in rd
            else "webtoon" if any(k in hint for k in ("webtoon", "manhwa", "scan vertical")) or "webtoon" in meta
            else "rtl" if b.get("paper_category") == "manga" or any(k in meta for k in MANGA_PUB) or " ja" in f" {meta}" or "manga" in meta
            else "ltr" if b.get("paper_category") == "bd" or any(k in meta for k in BD_PUB) or any(k in hint for k in ("/bd", " bd", "bande", "comic", "franco", "européen", "europeen", "album"))
            else "rtl" if any(k in hint for k in ("manga", "scan", "japon")) else "")
    out = {"scope": "auto", "scope_label": "automatique"}
    if mode:
        out["mode"] = mode
    clean = lambda d: {k: v for k, v in (d or {}).items() if k in ("mode", "panels", "double", "pdir") and v is not None}
    if lib and lib in P.get("libraries", {}):
        out.update(clean(P["libraries"][lib]), scope="library", scope_label=f"la bibliothèque « {b.get('library_name') or lib} »")
    rules = [r for r in P.get("paths", []) if (pre := _norm_path(r.get("prefix"))) and (path == pre or path.startswith(pre + "/"))]
    for r in sorted(rules, key=lambda r: len(_norm_path(r["prefix"]))):  # du dossier le plus large au plus précis
        out.update(clean(r), scope="path", scope_label=f"le dossier « {r['prefix'].split('/')[-1]} »", prefix=r["prefix"])
    if sid and sid in P.get("series", {}):
        out.update(clean(P["series"][sid]), scope="series", scope_label="cette série")
    return out


@app.get("/api/reading-prefs")
async def reading_prefs():
    return _prefs()


@app.put("/api/reading-prefs")
async def put_reading_prefs(request: Request):
    """body : {scope: series|path|library, key: id ou chemin, label?, prefs: {mode, panels, double}} ; prefs null = supprimer"""
    body = await request.json()
    P = _prefs()
    scope, key, prefs = body.get("scope"), body.get("key"), body.get("prefs")
    if scope == "series":
        P.setdefault("series", {})
        if prefs is None:
            P["series"].pop(key, None)
        else:
            P["series"][key] = prefs
    elif scope == "library":
        P.setdefault("libraries", {})
        if prefs is None:
            P["libraries"].pop(key, None)
        else:
            P["libraries"][key] = prefs
    elif scope == "path":
        rules = [r for r in P.get("paths", []) if _norm_path(r["prefix"]) != _norm_path(key)]
        if prefs is not None:
            rules.append({"prefix": _norm_path(key), **prefs})
        P["paths"] = sorted(rules, key=lambda r: r["prefix"])
    else:
        raise HTTPException(400)
    db.set_setting("reading_prefs", json.dumps(P, ensure_ascii=False))
    return P


@app.get("/api/komga/folders")
async def komga_folders():
    """Dossiers et sous-dossiers des séries Komga (pour régler un mode de lecture par dossier)."""
    st = await komga.status()
    if not st.get("ok"):
        return {"folders": [], "libraries": []}
    idx = await komga.index()
    libs = {l["id"]: l["name"] for l in st.get("libraries", [])}
    count = {}
    lib_of = {}
    for s in idx:
        p = _norm_path(s.get("path"))
        parts = p.split("/")
        for i in range(2, len(parts)):  # tous les dossiers parents de la série
            d = "/".join(parts[:i])
            count[d] = count.get(d, 0) + 1
            lib_of.setdefault(d, libs.get(s.get("library_id"), ""))
    # on garde les dossiers qui regroupent plusieurs séries, ou qui sont juste au-dessus d'une série
    folders = [{"path": d, "series": n, "library": lib_of[d], "name": d.split("/")[-1]} for d, n in count.items() if n >= 1]
    folders.sort(key=lambda f: f["path"])
    return {"folders": folders[:400], "libraries": st.get("libraries", [])}


@app.get("/api/komga/books/{book_id}/pages/{n}")
async def komga_page(book_id: str, n: int):
    if not re.fullmatch(r"[\w-]+", book_id):
        raise HTTPException(400)
    async with komga.client() as c:
        r = await c.get(f"/api/v1/books/{book_id}/pages/{n}", headers={"Accept": "image/jpeg,image/png,image/webp,image/*"})
    if r.status_code != 200:
        raise HTTPException(r.status_code)
    return Response(r.content, media_type=r.headers.get("content-type", "image/jpeg"), headers={"Cache-Control": "private, max-age=86400"})


@app.post("/api/komga/books/{book_id}/progress")
async def komga_progress(book_id: str, request: Request):
    body = await request.json()
    async with komga.client() as c:
        r = await c.patch(f"/api/v1/books/{book_id}/read-progress", json={"page": int(body.get("page", 1)), "completed": bool(body.get("completed", False))})
    komga._json_cache.clear()
    if r.status_code >= 300:
        raise HTTPException(502, "Komga a refusé d'enregistrer la progression")
    return {"ok": True}


@app.delete("/api/komga/books/{book_id}/progress")
async def komga_progress_clear(book_id: str):
    """Tome remis à « non lu » : il disparaît des lectures en cours."""
    return await _read_progress("DELETE", "books", book_id)


@app.put("/api/komga/series/{series_id}/progress")
async def komga_series_progress(series_id: str, request: Request):
    """Toute la série : {completed: true} = lue, false = non lue."""
    done = bool((await request.json()).get("completed"))
    r = await _read_progress("POST" if done else "DELETE", "series", series_id)
    komga.reset()
    return r


async def _read_progress(method: str, kind: str, kid: str):
    if not re.fullmatch(r"[\w-]+", kid):
        raise HTTPException(400)
    async with komga.client() as c:
        r = await c.request(method, f"/api/v1/{kind}/{kid}/read-progress")
    komga._json_cache.clear()
    if r.status_code >= 300:
        raise HTTPException(502, "Komga a refusé la modification")
    return {"ok": True}


@app.get("/api/komga/books/{book_id}/pages/{n}/thumb")
async def komga_page_thumb(book_id: str, n: int):
    if not re.fullmatch(r"[\w-]+", book_id):
        raise HTTPException(400)
    async with komga.client() as c:
        r = await c.get(f"/api/v1/books/{book_id}/pages/{n}/thumbnail", headers={"Accept": "image/*"})
    if r.status_code != 200:
        raise HTTPException(404)
    return Response(r.content, media_type=r.headers.get("content-type", "image/jpeg"), headers={"Cache-Control": "private, max-age=604800"})


# ---------------------------------------------------------------- marque-pages (communs à tous les appareils)
def _marks():
    try:
        return json.loads(db.get_setting("reading_marks") or "{}")
    except Exception:
        return {}


@app.get("/api/reading-marks")
async def reading_marks():
    return _marks()


@app.put("/api/reading-marks/{book_id}")
async def put_reading_mark(book_id: str, request: Request):
    """body : {page, on, title, number}"""
    body = await request.json()
    M, page = _marks(), int(body.get("page") or 0)
    if not re.fullmatch(r"[\w-]+", book_id) or page < 1:
        raise HTTPException(400)
    m = M.get(book_id) or {}
    pages = set(m.get("pages") or [])
    (pages.add if body.get("on") else pages.discard)(page)
    if pages:
        M[book_id] = {"title": str(body.get("title") or m.get("title") or "")[:200], "number": str(body.get("number") or m.get("number") or "")[:20], "pages": sorted(pages)}
    else:
        M.pop(book_id, None)
    db.set_setting("reading_marks", json.dumps(M, ensure_ascii=False))
    return {"pages": sorted(pages)}


@app.get("/api/tunnel")
async def tunnel_status():
    return await tunnel.status()


@app.get("/api/diagnostic")
async def diagnostic():
    return {"version": VERSION, "build": BUILD, "build_date": build_label(), "results": await providers.diagnostic()}


# ---------------------------------------------------------------- lecture de code-barres par le serveur (zxing-cpp)
@app.post("/api/decode")
async def decode_barcode(file: UploadFile = File(...)):
    import zxingcpp
    from PIL import Image, ImageOps
    data = await file.read()
    if len(data) > 15 * 1024 * 1024:
        raise HTTPException(413)
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("L")
    except Exception:
        raise HTTPException(400, "Image illisible")
    F = zxingcpp.BarcodeFormat
    wanted = F.EAN13 | F.EAN8 | F.UPCA | F.UPCE | F.Code128 | F.Code39
    codes = []
    for scale in (1.0, 0.6, 1.6):
        im = img if scale == 1.0 else img.resize((max(1, int(img.width * scale)), max(1, int(img.height * scale))))
        try:
            try:
                res = zxingcpp.read_barcodes(im, formats=wanted, try_rotate=True, try_downscale=True,
                                             ean_add_on_symbol=zxingcpp.EanAddOnSymbol.Read)
            except (TypeError, AttributeError):
                res = zxingcpp.read_barcodes(im, formats=wanted, try_rotate=True, try_downscale=True)
        except TypeError:
            res = zxingcpp.read_barcodes(im)
        for r in res:
            t = (r.text or "").strip()
            if t and t not in codes:
                codes.append(t)
        if codes:
            break
    codes = [c.replace(" ", "") for c in codes]
    codes.sort(key=lambda c: 0 if c[:3] in ("978", "979") else 1)   # l'ISBN avant une étiquette de prix mal lue
    return {"codes": codes}


_upd = {"t": 0, "sha": ""}


@app.get("/api/update-check")
async def update_check():
    """Compare la version qui tourne avec la dernière publiée sur GitHub."""
    if time.time() - _upd["t"] > 1800:
        try:
            async with httpx.AsyncClient(timeout=8) as c:
                r = await c.get("https://api.github.com/repos/matosman40/collecmaison/commits/main", headers={"Accept": "application/vnd.github+json", "User-Agent": "CollecMaison"})
                if r.status_code == 200:
                    _upd.update(t=time.time(), sha=r.json().get("sha", "")[:7])
        except Exception:
            pass
    latest = _upd["sha"]
    return {"current": BUILD, "latest": latest, "version": VERSION, "update": bool(BUILD and latest and BUILD != latest)}


# ================================================================== vidéothèque : DVD / Blu-ray + Plex + achats numériques
@app.get("/api/plex/status")
async def plex_status():
    return await plex.status()


@app.get("/api/plex/thumb")
async def plex_thumb(path: str, w: int = 300, h: int = 450):
    if not plex.configured() or not path.startswith("/library/"):
        raise HTTPException(404)
    r = await plex.image(path, w, h)
    if r.status_code != 200:
        raise HTTPException(404)
    return Response(r.content, media_type=r.headers.get("content-type", "image/jpeg"), headers={"Cache-Control": "public, max-age=604800"})


def _vkey(title, year=""):
    return f"{plex.norm(title)}|{year or ''}"


_poster_tried: set = set()


_posters_running: set = set()


async def _posters_job(ids):
    """L'iTunes Store limite à ~20 requêtes par minute : une affiche toutes les 3 s."""
    _posters_running.update(ids)
    for i in ids:
        try:
            await fix_cover(i)
        except Exception:
            pass
        _posters_running.discard(i)
        await asyncio.sleep(3.2)


_ratings_running: set = set()
_series_tried: set = set()


async def _series_job(ids):
    """Réanalyse les séries déjà enregistrées (jaquette de la bonne saison, infos recoupées), une à une."""
    for i in ids:
        try:
            await enrich_item(i, force_cover=False)
            with db.connect() as c:
                row = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (i,)).fetchone())
            if row and tvs.is_series(row["title"], row.get("extra")) and (row.get("extra") or {}).get("match_confidence", 0) >= 0.6:
                await fix_cover(i, force=True)
        except Exception:
            pass
        await asyncio.sleep(1.0)


def _is_series_item(it: dict) -> bool:
    return tvs.is_series(it.get("title", ""), it.get("extra") or {})


def _series_title(t: str) -> str:
    return tvs.parse(t)["name"]


def _apply_ratings(g: dict, d: dict):
    """Fusionne une fiche OMDb dans un groupe de la vidéothèque (sans écraser ce que Plex ou la fiche ont déjà)."""
    for k_src, k_dst in (("imdb_rating", "imdb"), ("rt_rating", "rt"), ("metascore", "meta"), ("imdb_id", "imdb_id"), ("rated", "rated"), ("imdb_votes", "imdb_votes"),
                         ("awards", "awards"), ("actors", "actors"), ("director", "director"), ("runtime", "duration"), ("country", "country"), ("writer", "writer"),
                         ("language", "language"), ("seasons", "seasons_total"), ("released", "released")):
        if d.get(k_src):
            if k_dst in ("imdb", "rt", "meta"):
                g[k_dst] = str(d[k_src])  # OMDb fait foi pour les notes
            elif not g.get(k_dst):
                g[k_dst] = str(d[k_src])
    if d.get("genres_en"):
        g["genres"] = list(dict.fromkeys(g["genres"] + [x for x in providers.genres_fr(d["genres_en"]).split(", ") if x]))
    if d.get("plot_en") and not g.get("summary"):
        g["summary"] = d["plot_en"]
    if d.get("type") == "series" and not g.get("plex"):
        g["kind"] = "serie"
    if d.get("poster") and not g.get("poster") and d["poster"].startswith("http"):
        g["poster"] = d["poster"]


async def _ratings_job(todo):
    async with httpx.AsyncClient(timeout=15, follow_redirects=True) as c:
        for t in todo:
            if t["rk"] in _ratings_running:
                continue
            _ratings_running.add(t["rk"])
            try:
                o = await providers.omdb(c, t["title"], t["year"], t.get("imdb_id", ""), t["kind"])
                if o and o.get("_error"):
                    break  # clé refusée ou quota : inutile d'insister (l'erreur est signalée à l'écran)
                with db.connect() as cx:
                    cx.execute("INSERT OR REPLACE INTO ratings_cache(key, data, fetched) VALUES (?,?,datetime('now'))", (t["rk"], json.dumps(o or {}, ensure_ascii=False)))
                    if o:  # on recopie aussi les notes dans les fiches physiques, pour la page de chaque objet
                        for iid in t["ids"]:
                            row = cx.execute("SELECT extra FROM items WHERE id=?", (iid,)).fetchone()
                            ex = json.loads(row["extra"] or "{}") if row else {}
                            for k in ("imdb_id", "imdb_rating", "imdb_votes", "metascore", "rt_rating", "rated", "awards", "actors", "writer", "country", "language"):
                                if o.get(k):
                                    ex[k] = o[k]
                            if o.get("genres_en") and not ex.get("genres"):
                                ex["genres"] = providers.genres_fr(o["genres_en"])
                            cx.execute("UPDATE items SET extra=? WHERE id=?", (json.dumps(ex, ensure_ascii=False), iid))
            except Exception:
                pass
            finally:
                _ratings_running.discard(t["rk"])
            await asyncio.sleep(0.3)


@app.get("/api/videotheque")
async def videotheque(bg: BackgroundTasks, source: str = "mix", q: str = "", kind: str = "", refresh: int = 0):
    """source : mix (tout), physique (DVD/Blu-ray), plex, numerique (achats Apple TV, Google…)."""
    with db.connect() as c:
        # films et séries physiques, y compris ceux qu'un scan a rangés ailleurs (« autre ») mais qui sont des DVD / Blu-ray
        rows = [db.row_to_dict(r) for r in c.execute(
            """SELECT * FROM items WHERE status NOT IN ('sold','wishlist') AND (category='film' OR (category IN ('autre','jouet','maison')
               AND (platform IN ('DVD','Blu-ray','Blu-ray 4K UHD','Blu-ray 3D','VHS','Coffret DVD','Coffret Blu-ray','Steelbook')
                    OR lower(title) LIKE '%dvd%' OR lower(title) LIKE '%blu-ray%' OR lower(title) LIKE '%bluray%' OR lower(title) LIKE '%blu ray%')))""")]
        for it in rows:  # on les range dans la bonne catégorie au passage
            if it["category"] != "film":
                c.execute("UPDATE items SET category='film' WHERE id=?", (it["id"],))
                it["category"] = "film"
    try:
        px = await plex.index(force=bool(refresh)) if source in ("mix", "plex") or plex.configured() else []
    except Exception:
        px = []
    groups, order = {}, []

    def grp(title, year, kind="film", sure=False):
        """Un titre = un groupe ; un film et une série homonymes (ex. Dune) restent séparés quand le type est certain."""
        k = plex.norm(title)
        for g in groups.get(k, []):
            if g["year"] and year and abs(int(g["year"]) - int(year)) > 1:
                continue
            if sure and g["sure"] and g["kind"] != kind:
                continue
            if not sure and g["sure"] and g["kind"] == "serie":  # un titre au type incertain ne se glisse pas dans une série
                continue
            if sure and not g["sure"]:
                g["kind"], g["sure"] = kind, True
            g["year"] = g["year"] or year
            return g
        g = {"title": title, "year": year, "physical": [], "digital": [], "plex": None, "poster": "", "summary": "", "genres": [], "kind": kind, "sure": sure}
        groups.setdefault(k, []).append(g)
        order.append(g)
        return g

    for it in rows:
        x = it.get("extra") or {}
        if source == "plex":
            continue
        dig = is_digital(it)
        if source == "physique" and dig or source == "numerique" and not dig:
            continue
        is_tv = _is_series_item(it)
        g = grp(_series_title(it["title"]) if is_tv else it["title"], str(it.get("year") or "") if str(it.get("year") or "").isdigit() else "", "serie" if is_tv else "film", is_tv or bool(x.get("media_type")))
        (g["digital"] if dig else g["physical"]).append({"id": it["id"], "support": it.get("platform", ""), "store": x.get("store", ""),
                                                          "condition": it.get("condition", ""), "value": it.get("estimated_value")})
        g["poster"] = g["poster"] or (f"/media/covers/{it['cover_local']}" if it.get("cover_local") else it.get("cover_url", ""))
        g["summary"] = g["summary"] or x.get("summary", "")
        for k_src, k_dst in (("imdb_rating", "imdb"), ("rt_rating", "rt"), ("metascore", "meta"), ("tmdb_rating", "tmdb"), ("duration", "duration"), ("imdb_id", "imdb_id"), ("rated", "rated")):
            if x.get(k_src) and not g.get(k_dst):
                g[k_dst] = str(x[k_src])
        if x.get("genres"):
            g["genres"] = list(dict.fromkeys(g["genres"] + [s.strip() for s in str(x["genres"]).split(",") if s.strip()]))
        g["added"] = max(g.get("added") or "", it.get("created_at") or "")
        g["director"] = g.get("director") or it.get("subtitle", "")
        for k_src in ("actors", "awards", "imdb_votes", "country", "writer", "language", "network", "status", "seasons_total", "episodes_total", "creators"):
            if x.get(k_src) and not g.get(k_src):
                g[k_src] = str(x[k_src])
        if x.get("match_confidence") is not None:
            g["match"] = min(float(x["match_confidence"]), g.get("match", 1.0))
        if x.get("season"):
            g.setdefault("seasons_owned", [])
            if int(x["season"]) not in g["seasons_owned"]:
                g["seasons_owned"].append(int(x["season"]))
        elif g["kind"] == "serie" and (m_ := tvs.parse(it["title"]))["season"]:
            g.setdefault("seasons_owned", [])
            if m_["season"] not in g["seasons_owned"]:
                g["seasons_owned"].append(m_["season"])
    if source in ("mix", "plex"):
        for p in px:
            g = grp(p["title"], p["year"], p["kind"], True)
            if g["plex"]:  # même titre deux fois dans Plex (versions) : on garde le premier
                continue
            g["plex"] = {**p, "url": plex.web_url(p["id"]), "poster": f"/api/plex/thumb?path={quote(p['thumb'], safe='')}" if p.get("thumb") else ""}
            g["imdb_id"] = g.get("imdb_id") or p.get("imdb_id", "")
            g["actors"] = g.get("actors") or ", ".join(p.get("actors") or [])
            g["country"] = g.get("country") or p.get("country", "")
            g["poster"] = g["poster"] or g["plex"]["poster"]
            g["summary"] = g["summary"] or p.get("summary", "")
            g["genres"] = list(dict.fromkeys(g["genres"] + [providers.genres_fr(x) for x in p.get("genres", [])]))
            g["year"] = g["year"] or p["year"]
            g["duration"] = g.get("duration") or str(p.get("duration") or "")
            if p.get("critic_src") == "rt" and p.get("critic") and not g.get("rt"):
                g["rt"] = f"{round(float(p['critic']) * 10)}%"
            if p.get("audience_src") == "imdb" and p.get("audience") and not g.get("imdb"):
                g["imdb"] = f"{float(p['audience']):.1f}"
            if p.get("critic_src") == "imdb" and p.get("critic") and not g.get("imdb"):
                g["imdb"] = f"{float(p['critic']):.1f}"
            if p.get("added"):
                import datetime as _dt
                g["added"] = max(g.get("added") or "", _dt.datetime.fromtimestamp(p["added"]).strftime("%Y-%m-%d %H:%M:%S"))
    elif plex.configured():  # vue physique / numérique : on signale quand même si le titre est aussi dans Plex
        for g in order:
            p = plex.match(px, g["title"], g["year"])
            if p:
                g["plex"] = {**p, "url": plex.web_url(p["id"]), "poster": f"/api/plex/thumb?path={quote(p['thumb'], safe='')}" if p.get("thumb") else ""}
                g["poster"] = g["poster"] or g["plex"]["poster"]
    if refresh == 2:
        _series_tried.clear()
    todo_s = [it["id"] for it in rows if tvs.is_series(it["title"], it.get("extra")) and "match_confidence" not in (it.get("extra") or {}) and it["id"] not in _series_tried]
    if todo_s:
        _series_tried.update(todo_s)
        bg.add_task(_series_job, todo_s)
    # notes IMDb / Rotten Tomatoes / Metacritic : cache OMDb, complété en arrière-plan (1 titre toutes les 0,3 s)
    omdb_on = bool((cfg("OMDB_API_KEY") or "").strip())
    ratings_todo = []
    if omdb_on:
        with db.connect() as c:
            cache = {r["key"]: r for r in c.execute("SELECT key, data, fetched FROM ratings_cache")}
        for g in order:
            g["rk"] = f"{g['kind']}|{plex.norm(g['title'])}|{g['year']}"
            ent = cache.get(g["rk"])
            d = json.loads(ent["data"]) if ent and ent["data"] else {}
            if d:
                _apply_ratings(g, d)
            has_note = g.get("imdb") or g.get("rt") or g.get("meta")
            stale = (not ent) or (not d and ent["fetched"] < (datetime.utcnow() - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S")) or (refresh == 2 and not has_note)
            if stale and not (has_note and g.get("actors") and g.get("awards") is not None and ent):
                if g["rk"] not in _ratings_running:
                    ratings_todo.append({"rk": g["rk"], "title": g["title"], "year": g["year"], "kind": g["kind"], "imdb_id": g.get("imdb_id", ""),
                                         "ids": [x["id"] for x in g["physical"] + g["digital"]]})
        if ratings_todo:
            bg.add_task(_ratings_job, ratings_todo)
    # affiches manquantes (DVD, achats Apple TV…) : recherchées en arrière-plan, une seule fois par démarrage
    todo = [it["id"] for it in rows if not it.get("cover_url") and not it.get("cover_local") and it["id"] not in _poster_tried
            and not any(g["plex"] and g["plex"].get("poster") and any(x["id"] == it["id"] for x in g["physical"] + g["digital"]) for g in order)]
    if todo:
        _poster_tried.update(todo)
        bg.add_task(_posters_job, todo)
    pending = len(todo) + len([i for i in _posters_running if i not in todo])
    for g in order:
        g.pop("sure", None)
    out = order
    if kind:
        out = [g for g in out if g["kind"] == kind]
    if q:
        nq = plex.norm(q)
        out = [g for g in out if nq in plex.norm(g["title"])]
    out.sort(key=lambda g: plex.norm(g["title"]))
    counts = {"total": len(out), "physical": sum(1 for g in out if g["physical"]), "digital": sum(1 for g in out if g["digital"]),
              "plex": sum(1 for g in out if g["plex"]), "both": sum(1 for g in out if g["plex"] and (g["physical"] or g["digital"]))}
    return {"items": out, "counts": counts, "plex": {"configured": plex.configured(), "count": len(px)}, "posters_pending": pending,
            "ratings": {"configured": omdb_on, "pending": len(ratings_todo) + len(_ratings_running) + len(todo_s), "error": providers.OMDB_STATE["error"]},
            "plex_sections": plex.sections_info()}


def _parse_titles(text: str):
    """Une liste collée (un titre par ligne, « Titre (2010) » accepté) ou un export CSV (Apple, Google…)."""
    import csv
    import io as _io
    lines = [l for l in (text or "").splitlines() if l.strip()]
    if not lines:
        return []
    head = lines[0]
    out = []
    if (head.count(",") >= 1 or head.count(";") >= 1 or head.count("\t") >= 1) and re.search(r"(?i)title|titre|item|description|name|nom", head):
        delim = max([",", ";", "\t"], key=head.count)
        rd = csv.DictReader(_io.StringIO("\n".join(lines)), delimiter=delim)
        cols = rd.fieldnames or []
        tcol = next((c for c in cols if re.search(r"(?i)^(title|titre|item description|item name|content name|nom|name|description)$", c.strip())), None) \
            or next((c for c in cols if re.search(r"(?i)title|titre|description|name", c)), None)
        kcol = next((c for c in cols if re.search(r"(?i)content type|type|kind|catégorie|category", c)), None)
        dcol = next((c for c in cols if re.search(r"(?i)date", c)), None)
        pcol = next((c for c in cols if re.search(r"(?i)price|prix|amount|montant", c)), None)
        for r in rd:
            t = (r.get(tcol) or "").strip() if tcol else ""
            k = (r.get(kcol) or "") if kcol else ""
            if not t or (k and not re.search(r"(?i)movie|film|tv|série|serie|season|saison|video|vidéo", k)):
                continue
            out.append({"title": t, "kind": "Série" if re.search(r"(?i)tv|série|serie|season|saison", k) else "Film",
                        "date": (r.get(dcol) or "")[:10] if dcol else "", "price": (r.get(pcol) or "") if pcol else ""})
    else:
        for l in lines:
            m = re.match(r"\s*(.+?)\s*(?:\((\d{4})\))?\s*$", l)
            out.append({"title": m.group(1), "year": m.group(2) or "", "kind": "Film"})
    seen, res = set(), []
    for o in out:
        o["title"] = re.sub(r"\s+", " ", re.sub(r"(?i)\s*[\(\[](hd|4k|uhd|sd|vf|vost(fr)?|version (française|originale))[\)\]]", "", o["title"])).strip()
        k = plex.norm(o["title"])
        if k and k not in seen:
            seen.add(k)
            res.append(o)
    return res


@app.post("/api/import/numerique")
async def import_digital(request: Request, bg: BackgroundTasks):
    data = await request.json()
    store = data.get("store") or "Autre"
    titles = _parse_titles(data.get("text", ""))
    if not titles:
        raise HTTPException(400, "Aucun titre trouvé")
    with db.connect() as c:
        have = {plex.norm(r["title"]) for r in c.execute("SELECT title, extra FROM items WHERE category='film' AND platform LIKE 'Numérique%'")}
    created, skipped = [], 0
    for t in titles[:1000]:
        if plex.norm(t["title"]) in have:
            skipped += 1
            continue
        price = re.sub(r"[^\d,.]", "", str(t.get("price") or "")).replace(",", ".")
        d = db.clean_item({"title": t["title"], "category": "film", "platform": "Numérique (acheté en ligne)", "year": t.get("year", ""),
                           "status": "owned", "condition": "", "purchase_price": float(price) if re.fullmatch(r"\d+(\.\d+)?", price or "") else None,
                           "purchase_date": t.get("date", ""), "extra": {"store": store, "kind": t.get("kind", "Film")}})
        with db.connect() as c:
            cols = ",".join(d.keys())
            created.append(c.execute(f"INSERT INTO items ({cols}) VALUES ({','.join('?' * len(d))})", list(d.values())).lastrowid)
    for i in created:
        bg.add_task(_after_create, i, False)
    return {"created": len(created), "skipped": skipped, "parsed": len(titles)}


# ================================================================== photo d'étagère : plusieurs livres d'un coup
@app.get("/api/shelf/status")
async def shelf_status():
    return {"available": shelf.available()}


async def _shelf_match(c, cand, sem):
    async with sem:
        q = cand["query"]
        try:
            res = await providers.books_by_text(c, q)
        except Exception:
            res = []
    best, bs = None, 0.0
    for r in res[:6]:
        txt = f"{r.get('title', '')} {r.get('subtitle', '')}"
        sc = shelf.similarity(txt, q) * 0.6 + shelf.similarity(q, txt) * 0.4
        if sc > bs:
            best, bs = r, sc
    out = {**cand, "match": None, "score": round(bs, 2)}
    if best and bs >= 0.3:
        m = dict(best)
        vol = cand.get("volume")
        if vol and (m.get("category") in ("manga", "bd") or bs >= 0.5):
            serie = providers.series_name(m["title"]) or m["title"]
            if not re.search(rf"\b{vol}\b", m["title"]):
                m["barcode"] = ""  # l'ISBN trouvé est celui d'un autre tome
            m["title"] = f"{serie} — Tome {vol}"
            m["volume"] = vol
            m.setdefault("extra", {})["series"] = serie
        out["match"] = m
    return out


@app.post("/api/shelf")
async def shelf_photo(file: UploadFile = File(...)):
    if not shelf.available():
        raise HTTPException(503, "La lecture des tranches (Tesseract) n'est pas installée dans cette image : mets CollecMaison à jour.")
    data = await file.read()
    if len(data) > 25 * 1024 * 1024:
        raise HTTPException(413)
    key = (cfg("GEMINI_API_KEY") or "").strip()
    if key:  # reconnaissance par Gemini : bien meilleure sur les vraies photos
        try:
            found = await shelf.gemini(data, key, cfg("GEMINI_MODEL") or "")
            lines = []
            for i in found:
                cat = i.get("category") or "livre"
                serie = (i.get("series") or "").strip()
                title = (i.get("title") or serie).strip()
                vol = re.sub(r"\D", "", str(i.get("volume") or ""))[:3]
                lines.append({"title": serie if (vol and serie) else title, "own_title": title if (vol and serie and plex.norm(title) != plex.norm(serie)) else "",
                              "author": i.get("author", ""), "volume": vol, "category": cat if cat in catalog.CATEGORY_IDS else "livre",
                              "support": i.get("support", ""), "sure": i.get("sure", True), "publisher": i.get("publisher", "")})
            res = await _match_list(lines)
            res["engine"] = "gemini"
            return res
        except Exception as e:
            gem_err = str(e)[:200]
    else:
        gem_err = ""
    try:
        cands = await shelf.analyse_async(data)
    except Exception as e:
        raise HTTPException(400, f"Photo illisible ({type(e).__name__})")
    cands = [x for x in cands if x["ocr_conf"] >= 55 or len(x["query"]) >= 10]
    sem = asyncio.Semaphore(5)
    async with providers.client() as c:
        books = list(await asyncio.gather(*[_shelf_match(c, x, sem) for x in cands]))
    books = [b for b in books if b["match"] or b["ocr_conf"] >= 75]
    with db.connect() as cx:
        mine = {plex.norm(r["title"]): r["id"] for r in cx.execute("SELECT id, title FROM items")}
    for b in books:
        t = (b["match"] or {}).get("title") or b["raw"]
        b["owned_id"] = mine.get(plex.norm(t))
        b["series"] = providers.series_name(t)
    return {"books": books, "read": len(cands), "engine": "tesseract", "warning": gem_err}


# ---- liste collée (ou dictée) : « Titre ; tomes ; catégorie » par ligne, regroupée et vérifiée comme une photo
_LCATS = {"manga": "manga", "mangas": "manga", "livre": "livre", "roman": "livre", "livres": "livre", "bd": "bd", "comics": "bd",
          "enfant": "livre_enfant", "jeunesse": "livre_enfant", "bebe": "livre_bebe", "bébé": "livre_bebe", "magazine": "magazine",
          "film": "film", "dvd": "film", "blu-ray": "film", "bluray": "film", "série": "film", "serie": "film",
          "jouet": "jouet", "figurine": "jouet", "jeu": "jeu_societe", "console": "console", "jeu video": "jeu_video", "jeu vidéo": "jeu_video", "objet": "autre"}


def _vols(spec: str):
    out = []
    for part in re.split(r"[,\s]+", spec or ""):
        m = re.fullmatch(r"(\d{1,3})\s*[-–à]\s*(\d{1,3})", part)
        if m and int(m.group(2)) - int(m.group(1)) < 300:
            out += [str(i) for i in range(int(m.group(1)), int(m.group(2)) + 1)]
        elif re.fullmatch(r"\d{1,3}", part):
            out.append(part)
    return list(dict.fromkeys(out))


def _parse_list(text: str):
    items = []
    for line in (text or "").splitlines():
        line = line.strip(" -•*\t")
        if not line or line.startswith("#"):
            continue
        parts = [p.strip() for p in re.split(r"\s*[;|]\s*", line)]
        title, vols, cat, support, author, serie = parts[0], "", "", "", "", ""
        for p in parts[1:]:
            pl = p.lower()
            ms = re.match(r"(?i)^s[ée]rie\s*[=:]\s*(.+)$", p)
            if ms:
                serie = ms.group(1).strip()
            elif re.fullmatch(r"[\d\s,\-–à]+", p):
                vols = p
            elif pl in _LCATS:
                cat = _LCATS[pl]
                if pl in ("dvd", "blu-ray", "bluray"):
                    support = "Blu-ray" if "blu" in pl else "DVD"
            elif pl.startswith(("dvd", "blu")):
                cat, support = "film", ("Blu-ray" if "blu" in pl else "DVD")
            elif p:
                author = p
        vs = _vols(vols)
        if vs:
            for v in vs:
                items.append({"title": title, "author": author, "volume": v, "category": cat or "manga", "support": support, "series": serie})
        else:
            items.append({"title": title, "author": author, "volume": "", "category": cat or "livre", "support": support, "series": serie})
    return items


@app.post("/api/shelf/text")
async def shelf_text(request: Request):
    data = await request.json()
    items = _parse_list(data.get("text", ""))[:600]
    if not items:
        raise HTTPException(400, "Aucune ligne lisible")
    return await _match_list(items)


async def _match_list(items):
    """items : [{title, author, volume, category, support, own_title?, publisher?, sure?}] -> fiches vérifiables, regroupées par série."""
    sem = asyncio.Semaphore(5)
    cache = {}

    async def one(c, it):
        if it["category"] not in BOOKISH:
            m = {"title": it.get("own_title") or it["title"], "category": it["category"], "platform": it.get("support") or "", "source": "liste",
                 "subtitle": it.get("author", ""), "publisher": it.get("publisher", "")}
            if it["category"] == "film":
                m["platform"] = m["platform"] or "DVD"
                try:
                    async with sem:
                        f = await providers.films_by_text(c, m["title"])
                    if f:
                        m.update({k: v for k, v in f[0].items() if k in ("year", "cover_url") and v})
                except Exception:
                    pass
            return {"raw": m["title"], "query": m["title"], "volume": "", "ocr_conf": 100, "thumb": "", "match": m,
                    "score": 1.0 if it.get("sure", True) else 0.5}
        q = f"{it['title']} {it.get('author', '')}".strip()
        if q not in cache:
            cache[q] = asyncio.ensure_future(_shelf_match(c, {"raw": q, "query": q, "volume": "", "ocr_conf": 100, "thumb": ""}, sem))
        base = await cache[q]
        b = {**base, "raw": it["title"] + (f" {it['volume']}" if it.get("volume") else ""), "volume": it.get("volume", ""),
             "match": dict(base["match"]) if base["match"] else None}
        m = b["match"] or {"title": it["title"], "subtitle": it.get("author", ""), "category": it["category"], "source": "liste"}
        if not b["match"] or b["score"] < 0.45:  # résultat peu sûr : on garde le titre lu
            m = {**m, "title": it["title"], "subtitle": it.get("author") or m.get("subtitle", ""), "publisher": it.get("publisher") or m.get("publisher", "")}
        if it["category"] in BOOKISH and (it["category"] != "livre" or m.get("category") not in BOOKISH):
            m["category"] = it["category"]
        if it.get("volume"):
            serie = providers.series_name(m["title"]) or it["title"]
            if shelf.similarity(it["title"], serie) < 0.5:
                serie = it["title"]
            m.update(title=f"{serie} — Tome {it['volume']}" + (f" : {it['own_title']}" if it.get("own_title") else ""), volume=it["volume"], barcode="")
            m.setdefault("extra", {})["series"] = serie
        elif it.get("own_title"):
            m["title"] = it["own_title"]
        if it.get("series") and not it.get("volume"):
            m["extra"] = {**(m.get("extra") or {}), "series": it["series"]}
        b["match"] = m
        b["score"] = max(b["score"], 0.6) if it.get("sure", True) else min(b["score"], 0.5)
        return b

    async with providers.client() as c:
        books = list(await asyncio.gather(*[one(c, it) for it in items]))
    with db.connect() as cx:
        mine = {plex.norm(r["title"]): r["id"] for r in cx.execute("SELECT id, title FROM items")}
    for b in books:
        t = b["match"]["title"]
        b["owned_id"] = mine.get(plex.norm(t))
        b["series"] = (b["match"].get("extra") or {}).get("series") or providers.series_name(t)
    return {"books": books, "read": len(items)}


# ================================================================== jaquettes : une image par tome, recherchée sur internet
def _series_of(it):
    x = it.get("extra") or {}
    if isinstance(x, str):
        try:
            x = json.loads(x or "{}")
        except Exception:
            x = {}
    return (x.get("series") or providers.series_name(it.get("title", "")) or it.get("title", "")).strip()


async def fix_cover(item_id: int, force: bool = False) -> bool:
    """Donne au livre sa propre jaquette : un tome de série ne doit pas reprendre l'image de la série ou d'un autre tome."""
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
        if it and it["category"] == "film":
            pass
        elif not it or it["category"] not in BOOKISH:
            return False
        vol = komga.vol_number(it.get("volume")) if it.get("volume") else ""
        shared = False
        if it.get("cover_url") and vol:
            for r in c.execute("SELECT id, volume, title, extra FROM items WHERE cover_url=? AND id!=? AND category=?", (it["cover_url"], item_id, it["category"])):
                if komga.vol_number(r["volume"]) != vol:
                    shared = True
                    break
            if not shared:  # couverture de la série (AniList, MangaDex sans tome) : pas celle du tome
                shared = any(k in it["cover_url"] for k in ("anilist", "s4.anilist.co")) or "mangadex" in it["cover_url"] and ".512." not in it["cover_url"]
    if (it.get("extra") or {}).get("verified") and not force:
        return False
    if it.get("cover_url") and not shared and not force:
        return False
    if it.get("photo") and not force:
        return False
    vol = vol if it["category"] != "film" else ""
    async with providers.client() as cl:
        if it["category"] == "film" and tvs.is_series(it["title"], it.get("extra")):  # série : affiche de la bonne saison
            ex = it.get("extra") or {}
            r = await tvs.identify(cl, it["title"], it.get("year", ""), ex.get("imdb_id", ""), ex.get("tmdb_id", ""), ex.get("season"))
            res = {"url": (r or {}).get("cover_url", ""), "isbn": ""}
        elif it["category"] == "film":  # affiche : iTunes Store (gratuit), sinon le reste de l'enrichissement
            f = await providers.itunes_movie(cl, it["title"], it.get("year", ""))
            res = {"url": (f or {}).get("cover_url", ""), "isbn": ""}
        else:
            res = await covers.find(cl, _series_of(it) if vol else it["title"], vol, it.get("barcode", ""), it.get("publisher", ""), it["category"])
    if not res["url"] or res["url"] == it.get("cover_url"):
        return False
    with db.connect() as c:
        c.execute("UPDATE items SET cover_url=?, cover_local='', barcode=CASE WHEN barcode='' THEN ? ELSE barcode END WHERE id=?",
                  (res["url"], res.get("isbn") or "", item_id))
    await _download_cover(item_id, res["url"])
    return True


_cov = {"running": False, "done": 0, "total": 0, "fixed": 0, "current": ""}


@app.post("/api/covers/run")
async def covers_run(request: Request, bg: BackgroundTasks):
    """Cherche les jaquettes manquantes ou en double (tous les livres, ou une série : {category, key})."""
    body = await request.json() if (await request.body()) else {}
    if _cov["running"]:
        return _cov
    with db.connect() as c:
        rows = [db.row_to_dict(r) for r in c.execute(f"SELECT * FROM items WHERE category IN ({','.join('?' * (len(BOOKISH) + 1))}) AND status!='sold'", BOOKISH + ("film",))]
    kids.assign(rows)
    if body.get("key"):
        rows = [r for r in rows if _series_key(r) == body["key"] and (not body.get("category") or r["category"] == body["category"])]
    count = {}
    for r in rows:
        if r.get("cover_url"):
            count[r["cover_url"]] = count.get(r["cover_url"], 0) + 1
    todo = [r["id"] for r in rows if not r.get("cover_url") or (r.get("volume") and count.get(r["cover_url"], 0) > 1) or body.get("force")]
    _cov.update(running=True, done=0, total=len(todo), fixed=0, current="")

    async def job():
        sem = asyncio.Semaphore(3)

        async def one(i):
            async with sem:
                try:
                    if await fix_cover(i, force=bool(body.get("force"))):
                        _cov["fixed"] += 1
                except Exception:
                    pass
                _cov["done"] += 1
        try:
            await asyncio.gather(*[one(i) for i in todo])
        finally:
            _cov["running"] = False
    bg.add_task(job)
    return _cov


@app.get("/api/covers/status")
async def covers_status():
    return _cov


@app.get("/api/cover/img")
async def cover_img(series: str, vol: str = "", publisher: str = "", category: str = "manga"):
    """Jaquette d'un tome qu'on n'a pas (tomes manquants d'une série) : redirection vers l'image trouvée."""
    async with providers.client() as cl:
        res = await covers.find(cl, series, vol, "", publisher, category)
    if not res["url"]:
        raise HTTPException(404)
    return RedirectResponse(res["url"], status_code=302, headers={"Cache-Control": "public, max-age=86400"})


@app.post("/api/series/wishlist")
async def series_wishlist(request: Request, bg: BackgroundTasks):
    """Met les tomes manquants d'une série dans les envies."""
    b = await request.json()
    made = []
    for v in b.get("volumes", [])[:300]:
        d = db.clean_item({"category": b.get("category", "manga"), "title": f"{b['title']} — Tome {v}", "volume": str(v), "status": "wishlist",
                           "publisher": b.get("publisher", ""), "subtitle": b.get("authors", ""), "extra": {"series": b["title"]}})
        with db.connect() as c:
            cols = ",".join(d.keys())
            made.append(c.execute(f"INSERT INTO items ({cols}) VALUES ({','.join('?' * len(d))})", list(d.values())).lastrowid)
    for i in made:
        bg.add_task(fix_cover, i)
    return {"created": len(made)}


# ---- « ce n'est pas le bon » : on choisit la bonne fiche dans les résultats de recherche, et on la réapplique
@app.post("/api/items/{item_id}/reidentify")
async def reidentify(item_id: int, request: Request):
    ch = (await request.json()).get("item") or {}
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
    if not it:
        raise HTTPException(404)
    upd = {}
    for k in ("title", "subtitle", "publisher", "year", "barcode", "ref_external", "source", "platform", "game", "set_name", "number"):
        v = ch.get(k)
        if v not in (None, ""):
            upd[k] = str(v)
    if ch.get("category") in catalog.CATEGORY_IDS and not (it["category"] in BOOKISH and ch["category"] == "livre" and it["category"] != "livre"):
        upd["category"] = ch["category"]
    if it.get("volume") and upd.get("title") and it["category"] in BOOKISH and not re.search(rf"\b{re.escape(str(it['volume']))}\b", upd["title"]):
        serie = providers.series_name(upd["title"]) or upd["title"]
        upd["title"] = f"{serie} — Tome {it['volume']}"
    x = dict(it.get("extra") or {})
    for k, v in (ch.get("extra") or {}).items():
        if v:
            x[k] = v
    if upd.get("title") and it.get("volume"):
        x["series"] = providers.series_name(upd["title"])
    x.pop("tmdb_id", None) if ch.get("source") != "tmdb" else None
    upd["extra"] = json.dumps(x, ensure_ascii=False)
    upd["cover_url"] = ch.get("cover_url") or ""
    upd["cover_local"] = ""
    with db.connect() as c:
        c.execute(f"UPDATE items SET {','.join(f'{k}=?' for k in upd)}, updated_at=datetime('now') WHERE id=?", list(upd.values()) + [item_id])
    try:
        await enrich_item(item_id, force_cover=not upd["cover_url"])
    except Exception:
        pass
    try:
        await fix_cover(item_id, force=not upd["cover_url"])
    except Exception:
        pass
    with db.connect() as c:
        r = c.execute("SELECT cover_url, cover_local FROM items WHERE id=?", (item_id,)).fetchone()
    if r and r["cover_url"] and not r["cover_local"]:
        await _download_cover(item_id, r["cover_url"])
    with db.connect() as c:
        return _item_full(c, item_id)


# ======================================================================== qualité des fiches livres : réanalyse, validation, verrouillage
def _book_rows(c, only=None):
    q = "SELECT * FROM items WHERE category IN ('livre','manga','bd','livre_enfant','livre_bebe') AND status NOT IN ('sold')"
    return [db.row_to_dict(r) for r in c.execute(q)]


def _slim(it):
    return {k: it.get(k) for k in ("id", "title", "barcode", "cover_url", "volume", "category")}


@app.post("/api/items/{item_id}/analyse")
async def analyse_item(item_id: int):
    """Réanalyse un livre auprès de toutes les sources : ne modifie RIEN, renvoie une proposition à valider."""
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
        others = [_slim(o) for o in _book_rows(c)]
    if not it:
        raise HTTPException(404)
    async with providers.client() as cl:
        res = await asyncio.wait_for(bookcheck.analyse(cl, it, others), timeout=45)
    try:
        imgs = await asyncio.wait_for(item_images(item_id, ""), timeout=20)
        res["covers"] = imgs["images"][:10]
    except Exception:
        res["covers"] = []
    with db.connect() as c:
        c.execute("INSERT OR REPLACE INTO book_analysis(item_id, data, confidence, ts) VALUES (?,?,?,datetime('now'))", (item_id, json.dumps(res, ensure_ascii=False), res["confidence"]))
    return res


@app.post("/api/items/{item_id}/apply")
async def apply_analysis(item_id: int, request: Request):
    """Applique ce que l'utilisateur a coché : {fields:{clé: valeur}, cover_url, ratings, verify}."""
    body = await request.json()
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
    if not it:
        raise HTTPException(404)
    f = body.get("fields") or {}
    upd, x = {}, dict(it.get("extra") or {})
    for k in ("title", "subtitle", "publisher", "year", "volume", "barcode"):
        if k in f and f[k] is not None:
            upd[k] = str(f[k]).strip()
    for k in ("series", "pages", "language", "genres", "summary"):
        if k in f and f[k] not in (None, ""):
            x[k] = f[k]
    if body.get("ratings") is not None:
        x["ratings"] = body["ratings"]
    if body.get("verify") is True:
        x["verified"] = {"at": datetime.now().strftime("%Y-%m-%d %H:%M")}
    elif body.get("verify") is False:
        x.pop("verified", None)
    upd["extra"] = json.dumps(x, ensure_ascii=False)
    new_cover = body.get("cover_url") or ""
    if new_cover and new_cover != it.get("cover_url"):
        upd["cover_url"], upd["cover_local"] = new_cover, ""
    with db.connect() as c:
        c.execute(f"UPDATE items SET {','.join(f'{k}=?' for k in upd)}, updated_at=datetime('now') WHERE id=?", list(upd.values()) + [item_id])
        c.execute("DELETE FROM book_analysis WHERE item_id=?", (item_id,))
    if new_cover:
        with db.connect() as c:
            r = c.execute("SELECT cover_url, cover_local FROM items WHERE id=?", (item_id,)).fetchone()
        if r and r["cover_url"] and not r["cover_local"]:
            await _download_cover(item_id, r["cover_url"])
    with db.connect() as c:
        return _item_full(c, item_id)


@app.post("/api/items/{item_id}/verify")
async def verify_item(item_id: int, request: Request):
    """Verrouille (✔ vérifiée) ou déverrouille une fiche : les mises à jour automatiques n'y touchent plus."""
    on = bool((await request.json()).get("verified", True))
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
        if not it:
            raise HTTPException(404)
        x = dict(it.get("extra") or {})
        if on:
            x["verified"] = {"at": datetime.now().strftime("%Y-%m-%d %H:%M")}
        else:
            x.pop("verified", None)
        c.execute("UPDATE items SET extra=? WHERE id=?", (json.dumps(x, ensure_ascii=False), item_id))
        if on:
            c.execute("DELETE FROM book_analysis WHERE item_id=?", (item_id,))
        return _item_full(c, item_id)


@app.get("/api/quality")
async def quality():
    """Contrôle instantané (sans internet) de toutes les fiches livres : anomalies détectées, fiches vérifiées."""
    with db.connect() as c:
        books = _book_rows(c)
        analysed = {r["item_id"]: r["confidence"] for r in c.execute("SELECT item_id, confidence FROM book_analysis")}
    slim = [_slim(b) for b in books]
    counts, items, verified = {}, [], 0
    for b in books:
        x = b.get("extra") or {}
        if x.get("verified"):
            verified += 1
            continue
        fl = [f for f in bookcheck.quick_flags(b, slim) if f["level"] in ("warn", "error")]
        for f in fl:
            counts[f["code"]] = counts.get(f["code"], 0) + 1
        if fl:
            items.append({"id": b["id"], "title": b["title"], "subtitle": b.get("subtitle", ""), "cover": b.get("cover_local") and f"/media/covers/{b['cover_local']}" or b.get("cover_url", ""),
                          "flags": fl, "analysed": b["id"] in analysed, "confidence": analysed.get(b["id"]), "worst": min(f["level"] for f in fl)})
    items.sort(key=lambda i: (i["worst"] != "error", -len(i["flags"]), i["title"].lower()))
    return {"total": len(books), "verified": verified, "to_check": len(items), "counts": counts, "items": items[:600], "job": _qjob}


_qjob = {"running": False, "done": 0, "total": 0, "filled": 0, "current": "", "auto": False}
AUTO_FIELDS = ("publisher", "subtitle", "year", "pages", "language", "genres", "summary", "series")


async def _quality_run(ids, auto):
    _qjob.update(running=True, done=0, total=len(ids), filled=0, auto=auto)
    for i in ids:
        try:
            with db.connect() as c:
                it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (i,)).fetchone())
            if not it or (it.get("extra") or {}).get("verified"):
                continue
            _qjob["current"] = it["title"]
            res = await analyse_item(i)
            if auto:  # on ne COMPLÈTE que les champs vides confirmés ; on ne change jamais une valeur existante
                f = {r["key"]: r["proposed"] for r in res["rows"] if r["status"] == "fill" and r["key"] in AUTO_FIELDS and (r["strong"] or r["key"] in ("pages", "language", "year"))}
                if f:
                    await apply_analysis_direct(i, f)
                    _qjob["filled"] += len(f)
        except Exception:
            pass
        _qjob["done"] += 1
        await asyncio.sleep(1.0)
    _qjob.update(running=False, current="")


async def apply_analysis_direct(item_id, fields):
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
        x = dict(it.get("extra") or {})
        upd = {}
        for k, v in fields.items():
            if k in ("subtitle", "publisher", "year"):
                upd[k] = str(v)
            else:
                x[k] = v
        upd["extra"] = json.dumps(x, ensure_ascii=False)
        c.execute(f"UPDATE items SET {','.join(f'{k}=?' for k in upd)}, updated_at=datetime('now') WHERE id=?", list(upd.values()) + [item_id])


@app.post("/api/quality/run")
async def quality_run(bg: BackgroundTasks, scope: str = "flagged", auto: int = 0):
    """Réanalyse en arrière-plan les fiches à contrôler (scope=flagged) ou toutes les fiches non vérifiées (scope=all)."""
    if _qjob["running"]:
        return _qjob
    with db.connect() as c:
        books = _book_rows(c)
    slim = [_slim(b) for b in books]
    ids = [b["id"] for b in books if not (b.get("extra") or {}).get("verified")
           and (scope == "all" or any(f["level"] in ("warn", "error") for f in bookcheck.quick_flags(b, slim)))]
    _qjob.update(running=True, done=0, total=len(ids), filled=0, current="", auto=bool(auto))
    bg.add_task(_quality_run, ids, bool(auto))
    return _qjob


@app.get("/api/quality/review")
async def quality_review():
    """Fiches déjà réanalysées qui attendent une décision : changements proposés, compléments, anomalies."""
    out = []
    with db.connect() as c:
        for r in c.execute("SELECT a.item_id, a.data, a.confidence, i.title, i.subtitle, i.cover_url, i.cover_local, i.extra FROM book_analysis a JOIN items i ON i.id=a.item_id"):
            x = json.loads(r["extra"] or "{}")
            if x.get("verified"):
                continue
            d = json.loads(r["data"])
            todo = [row for row in d["rows"] if row["status"] in ("fill", "change")]
            bad = [f for f in d["flags"] if f["level"] in ("warn", "error")]
            if not todo and not bad:
                continue
            out.append({"id": r["item_id"], "title": r["title"], "subtitle": r["subtitle"], "cover": r["cover_local"] and f"/media/covers/{r['cover_local']}" or r["cover_url"],
                        "confidence": r["confidence"], "changes": len([t for t in todo if t["status"] == "change"]), "fills": len([t for t in todo if t["status"] == "fill"]),
                        "flags": bad[:3], "default": {t["key"]: t["proposed"] for t in todo if t["checked"]}})
    out.sort(key=lambda i: (-(i["changes"] > 0), i["confidence"] or 0))
    return {"items": out[:400]}


# ---- propositions d'images trouvées sur internet pour une fiche (on choisit d'un clic)
@app.get("/api/items/{item_id}/images")
async def item_images(item_id: int, q: str = ""):
    with db.connect() as c:
        it = db.row_to_dict(c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone())
    if not it:
        raise HTTPException(404)
    cat_ = it["category"]
    x = it.get("extra") or {}
    vol = komga.vol_number(it.get("volume")) if it.get("volume") else ""
    series = x.get("series") or providers.series_name(it["title"]) or it["title"]
    query = q or (f"{series} tome {vol}" if vol and cat_ in BOOKISH else it["title"])
    out = []

    def add(url, src, label=""):
        if url and url.startswith("http") and url not in {o["url"] for o in out}:
            out.append({"url": url, "source": src, "label": label})

    async with providers.client() as cl:
        jobs = []
        if cat_ in BOOKISH:
            async def gb():
                try:
                    r = await providers.gbooks(cl, {"q": query, "maxResults": 20, "printType": "books"})
                    items = r.json().get("items") or []
                    items.sort(key=lambda i: 0 if (vol and covers._vol_match(i["volumeInfo"].get("title", ""), series, vol)) else 1)
                    for i in items:
                        if i["volumeInfo"].get("imageLinks"):
                            add(covers._gb_img(i["id"]), "Google Books", i["volumeInfo"].get("title", ""))
                except Exception:
                    pass
            async def ol():
                try:
                    r = await cl.get("https://openlibrary.org/search.json", params={"q": query, "limit": 12, "fields": "title,cover_i"}, timeout=15)
                    for d in r.json().get("docs") or []:
                        if d.get("cover_i"):
                            add(f"https://covers.openlibrary.org/b/id/{d['cover_i']}-L.jpg", "Open Library", d.get("title", ""))
                except Exception:
                    pass
            async def isbn():
                b = re.sub(r"[^\dX]", "", (it.get("barcode") or "").upper())
                if len(b) in (10, 13):
                    u = await covers.by_isbn(cl, b)
                    add(u, "ISBN", b)
            async def md():
                if cat_ == "manga" and vol:
                    add(await covers._mangadex(cl, series, vol), "MangaDex", f"Tome {vol}")
            jobs += [gb(), ol(), isbn(), md()]
        elif cat_ == "film":
            async def it_():
                for f in (await providers.itunes_movies(cl, query))[:12]:
                    add(f["cover_url"], "Apple TV / iTunes", f"{f['title']} {f['year']}")
            async def tm():
                key = cfg("TMDB_API_KEY")
                if not key:
                    return
                try:
                    r = await cl.get("https://api.themoviedb.org/3/search/multi", params={"api_key": key, "query": providers.clean_title(query), "language": "fr-FR"})
                    res = [x for x in r.json().get("results") or [] if x.get("media_type") in ("movie", "tv")][:2]
                    for m in res:
                        im = await cl.get(f"https://api.themoviedb.org/3/{m['media_type']}/{m['id']}/images", params={"api_key": key, "include_image_language": "fr,en,null"})
                        for pz in (im.json().get("posters") or [])[:10]:
                            add(f"https://image.tmdb.org/t/p/w780{pz['file_path']}", "TMDB", (pz.get("iso_639_1") or "").upper())
                except Exception:
                    pass
            async def om():
                try:
                    key = (cfg("OMDB_API_KEY") or "").strip()
                    if key:
                        d = (await cl.get("https://www.omdbapi.com/", params={"apikey": key, "t": providers.clean_title(query)}, timeout=10)).json()
                        if d.get("Poster", "N/A") != "N/A":
                            add(d["Poster"].replace("SX300", "SX900"), "IMDb")
                except Exception:
                    pass
            async def tv_():
                for r in (await tvs.search(cl, query))[:8]:
                    add(r["cover_url"], "TVMaze (séries)", f"{r['title']} {r['year']}")
            jobs += [it_(), tm(), om(), tv_()]

        async def eb():
            for e in (await providers.ebay_search(cl, q=query, limit=12))[:12]:
                add(((e.get("image") or {}).get("imageUrl") or "").replace("s-l225", "s-l1600"), "eBay", e.get("title", ""))
        if cat_ not in BOOKISH and cat_ != "film":
            jobs.append(eb())
        await asyncio.gather(*jobs, return_exceptions=True)
        if len(out) < 4 and (cat_ in BOOKISH or cat_ == "film"):  # trop peu d'images : on ajoute eBay en dernier recours
            try:
                await asyncio.wait_for(eb(), timeout=8)
            except Exception:
                pass
    return {"query": query, "images": out[:36]}
