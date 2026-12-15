"""Justesse des fiches livres : recoupement des sources, contrôles de cohérence et proposition à valider.

Principes
  • chaque source (BnF, SUDOC, Google Books, Inventaire, Open Library) donne sa version de chaque champ ;
  • les versions « qui se ressemblent » sont regroupées et votent, avec un poids selon la fiabilité de la source
    (BnF / SUDOC : catalogues de bibliothèque, très sûrs pour le français ; Open Library : plus bruité) ;
  • la version gagnante est proposée avec le nombre de sources qui la confirment et les autres versions possibles ;
  • des contrôles détectent les erreurs probables : ISBN invalide, n° de tome incohérent, édition étrangère,
    couverture partagée par deux tomes, image trop petite…
  • rien n'est modifié sans validation : l'utilisateur coche ce qu'il accepte, puis « verrouille » la fiche (✔ vérifiée),
    qui n'est plus touchée par les mises à jour automatiques.
"""
import re
import unicodedata

WEIGHT = {"bnf": 1.0, "sudoc": 1.0, "googlebooks": 0.85, "inventaire": 0.7, "openlibrary": 0.55, "anilist": 0.6, "mangadex": 0.5}
SRC_LABEL = {"bnf": "BnF", "sudoc": "SUDOC", "googlebooks": "Google Books", "inventaire": "Inventaire", "openlibrary": "Open Library", "anilist": "AniList", "mangadex": "MangaDex"}
FIELD_LABEL = {"title": "Titre", "subtitle": "Auteur(s)", "publisher": "Éditeur", "year": "Année", "volume": "Tome", "series": "Série", "pages": "Pages",
               "language": "Langue", "genres": "Genres", "summary": "Résumé", "barcode": "ISBN / code-barres"}


# ------------------------------------------------------------------ ISBN
def isbn_clean(code: str) -> str:
    return re.sub(r"[^\dXx]", "", code or "").upper()


def isbn_valid(code: str):
    """True / False si c'est un ISBN-10 ou 13 (clé de contrôle), None si ce n'est pas un ISBN (autre code-barres)."""
    c = isbn_clean(code)
    if len(c) == 10:
        if not re.fullmatch(r"\d{9}[\dX]", c):
            return False
        s = sum((10 - i) * (10 if ch == "X" else int(ch)) for i, ch in enumerate(c))
        return s % 11 == 0
    if len(c) == 13 and c[:3] in ("978", "979"):
        s = sum(int(ch) * (1 if i % 2 == 0 else 3) for i, ch in enumerate(c[:12]))
        return (10 - s % 10) % 10 == int(c[12])
    return None


def is_french_isbn(c: str) -> bool:
    c = isbn_clean(c)
    return len(c) == 13 and (c.startswith("9782") or c.startswith("97910"))


# ------------------------------------------------------------------ normalisation
def fold(t: str) -> str:
    t = unicodedata.normalize("NFKD", (t or "").lower())
    t = "".join(ch for ch in t if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


_VOL = re.compile(r"(?i)[\s,.:;\-–—(]*\b(?:tome|t\.?|vol(?:ume)?\.?|n[°o]|#)\s*0*\d+\b\)?|[\s,.:;\-–—]+\d{1,3}$")


def title_core(t: str) -> str:
    t = re.sub(r"(?i)\s+[—–-]\s+tome\s+\d+", "", t or "")
    t = _VOL.sub("", t)
    return fold(t)


_PUB_NOISE = {"editions", "edition", "ed", "eds", "les", "la", "le", "l", "sa", "sas", "groupe", "publishing", "books", "livre", "livres", "de", "du", "des", "et", "co", "cie"}


def pub_tokens(p: str) -> frozenset:
    return frozenset(w for w in fold(p).split() if w not in _PUB_NOISE)


def author_tokens(a: str) -> frozenset:
    a = re.sub(r"(?i)\b(auteur|illustrateur|dessinateur|traducteur|scénariste|scenariste|adaptateur|préfacier|preface|dir\.?)\b", " ", a or "")
    return frozenset(w for w in fold(a).split() if len(w) > 1)


def _tokens(field: str, v: str) -> frozenset:
    if field == "publisher":
        return pub_tokens(v)
    if field in ("subtitle",):
        return author_tokens(v)
    if field in ("title", "series"):
        return frozenset(title_core(v).split())
    return frozenset([fold(v)])


def _same(field: str, a: frozenset, b: frozenset) -> bool:
    if not a or not b:
        return False
    if a == b:
        return True
    if field in ("publisher", "subtitle"):  # « Glénat » ⊂ « Glénat Manga », « Eiichiro Oda » ⊂ « Oda Eiichiro, Pierre Dupont »
        if a <= b or b <= a:
            return True
    j = len(a & b) / len(a | b)
    return j >= (0.6 if field in ("title", "series") else 0.5)


def vote(field: str, cands: list) -> dict | None:
    """cands : [(valeur, source)] → {value, sources, agree, of, confidence, alternatives}."""
    groups = []  # {tokens, items:[(v, src)], w}
    for v, src in cands:
        v = str(v).strip() if v not in (None, "") else ""
        if not v:
            continue
        tk = _tokens(field, v)
        for g in groups:
            if _same(field, g["tok"], tk):
                g["items"].append((v, src))
                g["tok"] = g["tok"] | tk if field in ("publisher", "subtitle") else g["tok"]
                break
        else:
            groups.append({"tok": tk, "items": [(v, src)]})
    if not groups:
        return None
    for g in groups:
        g["w"] = sum(WEIGHT.get(s, 0.5) for _, s in {(v, s) for v, s in g["items"]})
        g["srcs"] = sorted({s for _, s in g["items"]}, key=lambda s: -WEIGHT.get(s, 0.5))
    groups.sort(key=lambda g: -g["w"])
    tot = sum(g["w"] for g in groups) or 1
    best = groups[0]
    # représentant : la version de la source la plus fiable du groupe gagnant
    rep = max(best["items"], key=lambda it: (WEIGHT.get(it[1], 0.5), -len(it[0]) if field in ("subtitle", "publisher") else len(it[0])))[0]
    return {"value": rep, "sources": best["srcs"], "agree": len(best["srcs"]), "of": len({s for g in groups for s in g["srcs"]}),
            "confidence": round(best["w"] / tot, 2),
            "alternatives": [{"value": max(g["items"], key=lambda it: WEIGHT.get(it[1], 0.5))[0], "sources": g["srcs"]} for g in groups[1:4]]}


# ------------------------------------------------------------------ consensus
def consensus(found: list) -> dict:
    """found : fiches des sources (providers._google, _bnf…) → champs gagnants + méta (confiance, désaccords)."""
    def col(get):
        return [(get(f), f["source"]) for f in found if get(f)]
    ex = lambda k: (lambda f: (f.get("extra") or {}).get(k))
    fields = {
        "title": vote("title", [(f["title"], f["source"]) for f in found if f.get("title")]),
        "subtitle": vote("subtitle", col(lambda f: f.get("subtitle"))),
        "publisher": vote("publisher", col(lambda f: f.get("publisher"))),
        "year": vote("year", col(lambda f: f.get("year"))),
        "pages": vote("pages", col(ex("pages"))),
        "volume": vote("volume", col(lambda f: f.get("volume"))),
        "series": vote("series", col(ex("series"))),
        "language": vote("language", col(ex("language"))),
    }
    # résumé et genres : pas de vote, on prend la source la plus fiable qui en donne un
    for k, minlen in (("summary", 40), ("genres", 2)):
        c = sorted([(f.get("extra") or {}).get(k) and (WEIGHT.get(f["source"], 0.5), f["source"], f["extra"][k]) for f in found if (f.get("extra") or {}).get(k)], reverse=True)
        c = [x for x in c if len(str(x[2])) >= minlen]
        if c:
            fields[k] = {"value": c[0][2], "sources": [c[0][1]], "agree": 1, "of": len(c), "confidence": 0.6, "alternatives": []}
    fields = {k: v for k, v in fields.items() if v}
    return fields


def confidence(fields: dict, n_sources: int, isbn_ok) -> float:
    """Note globale 0-1 : accord sur le titre, l'auteur et l'éditeur, nombre de sources, ISBN valide."""
    if not fields:
        return 0.0
    parts = [(0.40, fields.get("title")), (0.25, fields.get("subtitle")), (0.15, fields.get("publisher"))]
    s = 0.0
    for w, f in parts:
        if f:
            s += w * (f["confidence"] * 0.7 + min(1.0, f["agree"] / 2) * 0.3)
    s += 0.12 * min(1.0, n_sources / 3)
    s += 0.08 if isbn_ok else 0
    return round(min(1.0, s), 2)


# ------------------------------------------------------------------ contrôles hors ligne (rapides, sans réseau)
def quick_flags(it: dict, others: list | None = None) -> list:
    """Anomalies détectables sans appeler internet. others : autres livres (même base) pour détecter doublons et couvertures partagées."""
    x = it.get("extra") or {}
    fl = []
    add = lambda code, level, text: fl.append({"code": code, "level": level, "text": text})
    bc = it.get("barcode") or ""
    v = isbn_valid(bc) if bc else None
    if bc and v is False:
        add("isbn_invalid", "error", f"Le code {bc} n'est pas un ISBN valide (clé de contrôle fausse) : probablement mal lu.")
    if not bc:
        add("no_barcode", "info", "Pas de code-barres / ISBN.")
    if not (it.get("cover_url") or it.get("cover_local")):
        add("no_cover", "warn", "Pas de jaquette.")
    if not (it.get("subtitle") or "").strip():
        add("no_author", "warn", "Auteur manquant.")
    if not (it.get("publisher") or "").strip():
        add("no_publisher", "warn", "Éditeur manquant.")
    if not str(it.get("year") or "").strip():
        add("no_year", "info", "Année manquante.")
    vol = str(it.get("volume") or "").strip()
    m = re.search(r"(?i)\b(?:tome|t\.?|vol\.?|volume)\s*0*(\d+)\b", it.get("title", "") or "")
    if vol and m and m.group(1).lstrip("0") != vol.lstrip("0"):
        add("volume_mismatch", "warn", f"Le titre parle du tome {m.group(1)} mais la fiche indique le tome {vol}.")
    elif m and not vol:
        add("volume_missing", "info", f"Le titre contient « tome {m.group(1)} » mais le champ Tome est vide.")
    lang = (x.get("language") or "").lower()
    if lang and lang not in ("français", "francais", "fr", "french") and is_french_isbn(bc):
        add("language", "warn", f"Langue « {x['language']} » alors que l'ISBN est français : édition étrangère ?")
    if others:
        same = [o for o in others if o["id"] != it["id"] and bc and isbn_clean(o.get("barcode") or "") == isbn_clean(bc)]
        if same:
            add("duplicate", "info", f"Même ISBN que « {same[0]['title']} » : doublon ou exemplaire en double ?")
        if it.get("cover_url") and vol:
            sh = [o for o in others if o["id"] != it["id"] and o.get("cover_url") == it["cover_url"] and str(o.get("volume") or "") != vol and o.get("category") == it.get("category")]
            if sh:
                add("shared_cover", "warn", "La même jaquette est utilisée par un autre tome.")
    return fl


def status_of(it: dict) -> str:
    x = it.get("extra") or {}
    return "verified" if x.get("verified") else "unverified"


# ------------------------------------------------------------------ proposition
FIELD_ORDER = ["title", "subtitle", "publisher", "year", "volume", "series", "pages", "language", "genres", "summary"]


def _cur(it: dict, k: str) -> str:
    x = it.get("extra") or {}
    if k in ("series", "pages", "language", "genres", "summary"):
        return str(x.get(k) or "")
    return str(it.get(k) or "")


def propose(it: dict, fields: dict) -> list:
    """Compare la fiche actuelle aux valeurs gagnantes : même / à compléter / à changer, avec une case cochée par défaut."""
    rows = []
    vol = str(it.get("volume") or "") or str((fields.get("volume") or {}).get("value") or "")
    for k in FIELD_ORDER:
        f = fields.get(k)
        if not f:
            continue
        cur, new = _cur(it, k), str(f["value"])
        if k == "title":
            serie = (fields.get("series") or {}).get("value") or ""
            if vol and serie:
                new = f"{serie} — Tome {vol}"
            elif vol and not re.search(rf"\b{re.escape(vol)}\b", new):
                new = f"{re.sub(_VOL, '', new).strip() or new} — Tome {vol}"
        if k == "language":
            new = {"fr": "Français", "fre": "Français", "en": "Anglais", "ja": "Japonais"}.get(new.lower(), new)
        if k == "pages" and not str(new).isdigit():
            continue
        if k == "summary":
            same = fold(cur)[:80] == fold(new)[:80]
        elif k == "title":
            same = title_core(cur) == title_core(new) and (not vol or str(vol) in cur or not cur)
        elif k in ("publisher", "subtitle"):
            same = _same(k, _tokens(k, cur), _tokens(k, new)) if cur else False
        else:
            same = fold(cur) == fold(new)
        status = "same" if same else "fill" if not cur.strip() else "change"
        strong = f["agree"] >= 2 and f["confidence"] >= 0.7 or f["sources"][0] in ("bnf", "sudoc") and f["confidence"] >= 0.8
        rows.append({"key": k, "label": FIELD_LABEL[k], "current": cur, "proposed": new, "status": status, "sources": f["sources"], "agree": f["agree"], "of": f["of"],
                     "confidence": f["confidence"], "alternatives": f["alternatives"],
                     "checked": status == "fill" or (status == "change" and strong), "strong": bool(strong)})
    return rows


# ------------------------------------------------------------------ analyse complète (réseau)
async def cover_check(c, it: dict):
    """Dimensions de la jaquette actuelle : trop petite ou au mauvais format = signe d'une mauvaise image."""
    import io
    import os
    from . import db
    data = b""
    try:
        if it.get("cover_local") and os.path.exists(os.path.join(db.COVERS_DIR, it["cover_local"])):
            data = open(os.path.join(db.COVERS_DIR, it["cover_local"]), "rb").read()
        elif (it.get("cover_url") or "").startswith("http"):
            data = (await c.get(it["cover_url"], timeout=10)).content
        if not data:
            return None
        from PIL import Image
        w, h = Image.open(io.BytesIO(data)).size
        return {"w": w, "h": h}
    except Exception:
        return None


async def analyse(c, it: dict, others: list | None = None) -> dict:
    """Réanalyse un livre auprès de toutes les sources : proposition champ par champ, contrôles, autres éditions, notes."""
    from . import providers as P
    x = it.get("extra") or {}
    bc = isbn_clean(it.get("barcode") or "")
    valid = isbn_valid(bc) if bc else None
    found, diag = [], {}
    if valid is not False and len(bc) in (10, 13):
        found, diag = await P.book_candidates(c, bc)
    serie = x.get("series") or P.series_name(it.get("title", "")) or it.get("title", "")
    vol = str(it.get("volume") or "")
    q = " ".join(t for t in (serie, f"tome {vol}" if vol else "", (it.get("subtitle") or "").split(",")[0]) if t).strip()
    editions = []
    try:
        for e in await P.books_by_text(c, q):
            if not e.get("barcode") or isbn_clean(e["barcode"]) == bc or any(isbn_clean(o["barcode"]) == isbn_clean(e["barcode"]) for o in editions):
                continue
            if _sim_loose(serie, e.get("title", "")) < 0.34:
                continue
            editions.append(e)
    except Exception:
        pass
    editions = editions[:8]
    text_only = False
    if not found and editions:  # ISBN absent / invalide / inconnu : la meilleure édition trouvée par le titre sert de base (confiance réduite)
        e = editions[0]
        found = [{"title": e["title"], "subtitle": e.get("subtitle", ""), "publisher": e.get("publisher", ""), "year": e.get("year", ""), "source": e.get("source") or "googlebooks",
                  "cover_url": e.get("cover_url", ""), "extra": {}}]
        text_only = True
    fields = consensus(found)
    if text_only and "barcode" not in fields and editions[0].get("barcode"):
        fields["barcode"] = {"value": editions[0]["barcode"], "sources": [found[0]["source"]], "agree": 1, "of": 1, "confidence": 0.5, "alternatives": []}
    rows = propose(it, fields)
    if "barcode" in fields and not bc:
        rows.append({"key": "barcode", "label": FIELD_LABEL["barcode"], "current": "", "proposed": fields["barcode"]["value"], "status": "fill", "sources": fields["barcode"]["sources"],
                     "agree": 1, "of": 1, "confidence": 0.5, "alternatives": [], "checked": False, "strong": False})
    conf = confidence(fields, len(found), valid)
    if text_only:
        conf = round(min(conf, 0.55), 2)
    flags = quick_flags(it, others)
    add = lambda code, level, text: flags.append({"code": code, "level": level, "text": text})
    if not found:
        add("no_source", "error", "Aucune base de données ne connaît ce livre : vérifie l'ISBN ou le titre.")
    elif text_only:
        add("text_only", "warn", "Livre retrouvé par son titre seulement (ISBN absent ou inconnu) : vérifie que c'est la bonne édition.")
    for k, lab in (("title", "le titre"), ("subtitle", "l'auteur"), ("publisher", "l'éditeur")):
        f = fields.get(k)
        if f and f["of"] >= 2 and f["confidence"] < 0.6 and f["alternatives"]:
            add(f"conflict_{k}", "warn", f"Les sources ne sont pas d'accord sur {lab} : {', '.join(a['value'] for a in [{'value': f['value']}] + f['alternatives'][:2])}.")
    pi = P.publisher_from_isbn(bc) if len(bc) == 13 else ""
    pf = fields.get("publisher")
    if pi and pf and not any(_same("publisher", pub_tokens(pi), pub_tokens(t)) or pub_tokens(t) <= pub_tokens(pi) for t in pi.split(" / ") + [pf["value"]] if t) and pub_tokens(pf["value"]).isdisjoint(pub_tokens(pi)):
        add("publisher_isbn", "info", f"Le préfixe de l'ISBN correspond à « {pi} », les bases disent « {pf['value']} » (rachat ou changement de marque possible).")
    fr = [t for t in found if (t.get("extra") or {}).get("language")]
    if is_french_isbn(bc) and fr and all(str(t["extra"]["language"]).lower() not in ("français", "francais") for t in fr):
        add("language", "warn", "Les bases décrivent une édition non française pour un ISBN français.")
    # jaquette
    ci = await cover_check(c, it)
    if ci:
        if ci["w"] < 240 or ci["h"] < 340:
            add("cover_small", "warn", f"Jaquette trop petite ({ci['w']}×{ci['h']} px) : cherche une meilleure image.")
        elif not 0.5 <= ci["w"] / ci["h"] <= 0.9:
            add("cover_aspect", "info", f"Jaquette au format inhabituel ({ci['w']}×{ci['h']}) : image de livre ?")
    # notes des lecteurs (Metacritic ne note pas les livres : Google Books, Open Library, AniList pour les mangas)
    ratings = []
    for f in found:
        g = (f.get("extra") or {}).get("g_rating")
        if g:
            ratings.append({"value": float(g), "scale": 5, "count": (f["extra"].get("g_rating_count") or ""), "source": "Google Books"})
    if len(bc) in (10, 13):
        r = await P.ol_rating(c, bc)
        if r:
            ratings.append(r)
    if x.get("score"):
        try:
            ratings.append({"value": float(str(x["score"]).split("/")[0]), "scale": 100 if float(str(x["score"]).split("/")[0]) > 10 else 10, "count": "", "source": "AniList"})
        except ValueError:
            pass
    order = {"error": 0, "warn": 1, "info": 2}
    flags.sort(key=lambda f: order[f["level"]])
    return {"confidence": conf, "flags": flags, "rows": rows, "isbn": {"code": bc, "valid": valid, "french": is_french_isbn(bc)},
            "sources": [{"source": f["source"], "label": SRC_LABEL.get(f["source"], f["source"]), "title": f["title"]} for f in found], "diag": diag,
            "editions": editions, "ratings": ratings, "cover": ci, "text_only": text_only, "verified": bool(x.get("verified"))}


def _sim_loose(a: str, b: str) -> float:
    sa, sb = set(title_core(a).split()), set(title_core(b).split())
    return len(sa & sb) / max(1, min(len(sa), len(sb))) if sa and sb else 0.0
