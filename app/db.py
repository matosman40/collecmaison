"""Base SQLite de CollecMaison."""
import json
import os
import sqlite3
import threading
from contextlib import contextmanager

DATA_DIR = os.environ.get("DATA_DIR", "/data")
DB_PATH = os.path.join(DATA_DIR, "collecmaison.db")
PHOTOS_DIR = os.path.join(DATA_DIR, "photos")
COVERS_DIR = os.path.join(DATA_DIR, "covers")

_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL DEFAULT 'autre',
    title TEXT NOT NULL,
    subtitle TEXT DEFAULT '',          -- auteur, artiste, plateforme, marque...
    barcode TEXT DEFAULT '',
    source TEXT DEFAULT '',            -- openlibrary, discogs, scryfall...
    ref_external TEXT DEFAULT '',      -- id chez la source (release discogs, carte scryfall...)
    -- cartes à collectionner
    game TEXT DEFAULT '',              -- pokemon, magic, yugioh, autre
    set_name TEXT DEFAULT '',
    number TEXT DEFAULT '',
    rarity TEXT DEFAULT '',
    language TEXT DEFAULT '',
    finish TEXT DEFAULT '',            -- normale, holo, reverse, foil...
    grading TEXT DEFAULT '',           -- ex: PSA 9, PCA 8.5
    -- infos générales
    year TEXT DEFAULT '',
    publisher TEXT DEFAULT '',
    platform TEXT DEFAULT '',
    volume TEXT DEFAULT '',
    cover_url TEXT DEFAULT '',
    cover_local TEXT DEFAULT '',
    condition TEXT DEFAULT '',
    completeness TEXT DEFAULT '',      -- complet, sans notice, loose...
    quantity INTEGER DEFAULT 1,
    status TEXT DEFAULT 'owned',       -- owned, wishlist, for_sale, sold
    purchase_price REAL,
    purchase_date TEXT DEFAULT '',
    sale_price REAL,
    estimated_value REAL,              -- valeur unitaire ajustée à l'état
    market_value REAL,                 -- valeur marché brute
    value_source TEXT DEFAULT '',
    value_updated_at TEXT DEFAULT '',
    location TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    extra TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_items_barcode ON items(barcode);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category);

CREATE TABLE IF NOT EXISTS photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    market_value REAL,
    estimated_value REAL,
    source TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    title TEXT DEFAULT '',
    category TEXT DEFAULT '',
    cover_url TEXT DEFAULT '',
    market_value REAL,
    asked_price REAL,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS snapshots (
    day TEXT PRIMARY KEY,
    total_value REAL,
    total_items INTEGER
);

CREATE TABLE IF NOT EXISTS book_analysis (
    item_id INTEGER PRIMARY KEY,
    data TEXT,
    confidence REAL,
    ts TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ratings_cache (
    key TEXT PRIMARY KEY,
    data TEXT,
    fetched TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reading_log (
    day TEXT NOT NULL,
    book_id TEXT NOT NULL,
    series_id TEXT DEFAULT '',
    series TEXT DEFAULT '',
    number TEXT DEFAULT '',
    pages INTEGER DEFAULT 0,
    seconds INTEGER DEFAULT 0,
    finished INTEGER DEFAULT 0,
    PRIMARY KEY (day, book_id)
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);
"""


def init():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(PHOTOS_DIR, exist_ok=True)
    os.makedirs(COVERS_DIR, exist_ok=True)
    with connect() as c:
        c.executescript(SCHEMA)
        # migrations douces
        cols = {r[1] for r in c.execute("PRAGMA table_info(scans)")}
        for col, typ in (("kind", "TEXT DEFAULT 'barcode'"), ("item_json", "TEXT DEFAULT ''"), ("estimate_json", "TEXT DEFAULT ''"),
                         ("added_item_id", "INTEGER"), ("condition", "TEXT DEFAULT ''"), ("subtitle", "TEXT DEFAULT ''")):
            if col not in cols:
                c.execute(f"ALTER TABLE scans ADD COLUMN {col} {typ}")


@contextmanager
def connect():
    with _lock:
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()


def row_to_dict(row):
    if row is None:
        return None
    d = dict(row)
    if "extra" in d:
        try:
            d["extra"] = json.loads(d["extra"] or "{}")
        except Exception:
            d["extra"] = {}
    return d


ITEM_FIELDS = [
    "category", "title", "subtitle", "barcode", "source", "ref_external", "game",
    "set_name", "number", "rarity", "language", "finish", "grading", "year",
    "publisher", "platform", "volume", "cover_url", "cover_local", "condition",
    "completeness", "quantity", "status", "purchase_price", "purchase_date",
    "sale_price", "estimated_value", "market_value", "value_source",
    "value_updated_at", "location", "notes", "extra",
]


def clean_item(data: dict) -> dict:
    out = {}
    for k in ITEM_FIELDS:
        if k in data:
            v = data[k]
            if k == "extra" and not isinstance(v, str):
                v = json.dumps(v or {}, ensure_ascii=False)
            if k in ("purchase_price", "sale_price", "estimated_value", "market_value"):
                v = None if v in ("", None) else float(v)
            if k == "quantity":
                try:
                    v = max(1, int(v or 1))
                except Exception:
                    v = 1
            if v is None and k not in ("purchase_price", "sale_price", "estimated_value", "market_value"):
                v = ""
            out[k] = v
    return out


def get_setting(key, default=None):
    with connect() as c:
        r = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r["value"] if r else default


def set_setting(key, value):
    with connect() as c:
        c.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))
