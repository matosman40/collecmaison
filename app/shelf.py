"""Photo d'étagère -> liste de livres.

1. On repère les tranches : sur l'image tournée d'un quart de tour, les séparations entre livres deviennent
   des lignes horizontales qui traversent toute la largeur.
2. Chaque tranche est lue par Tesseract (OCR libre, installé dans l'image Docker), dans les deux sens de lecture
   (les tranches françaises se lisent de bas en haut, les anglaises de haut en bas) : on garde le sens le plus lisible.
3. Le texte lu est nettoyé (éditeur, collection, n° de tome) puis recherché dans les bases de livres.
"""
import asyncio
import base64
import io
import re
import shutil
import subprocess
import tempfile
import unicodedata

from PIL import Image, ImageFilter, ImageOps

PUBLISHER_WORDS = r"folio|pocket|j'?ai lu|livre de poche|le livre de poche|glénat|glenat|kana|pika|ki-?oon|kurokawa|delcourt|tonkam|soleil|casterman|dupuis|dargaud|lombard|" \
                  r"gallimard|flammarion|seuil|grasset|albin michel|hachette|nathan|bayard|milan|10/18|points|actes sud|babel|presses|éditions|editions|panini|kazé|kaze|" \
                  r"black ?box|doki-?doki|akata|vega|mangetsu|meian|noeve|shonen|shōnen|seinen|shojo|manga"


def available() -> bool:
    return shutil.which("tesseract") is not None


def _ocr(img: Image.Image, psm: int = 7):
    """Renvoie (texte, confiance moyenne 0-100, nb de mots)."""
    with tempfile.NamedTemporaryFile(suffix=".png") as f:
        img.save(f.name)
        try:
            out = subprocess.run(["tesseract", f.name, "stdout", "--psm", str(psm), "-l", "fra+eng", "tsv"],
                                 capture_output=True, text=True, timeout=40).stdout
        except Exception:
            return "", 0.0, 0
    words, lines = [], {}
    for row in out.splitlines()[1:]:
        p = row.split("\t")
        if len(p) < 12 or not p[11].strip():
            continue
        try:
            conf = float(p[10])
        except ValueError:
            continue
        if conf < 0:
            continue
        w = p[11].strip()
        words.append((w, conf))
        lines.setdefault((p[2], p[3], p[4]), []).append((w, conf, int(p[6])))
    good = [(w, c) for w, c in words if c >= 35 and re.search(r"[A-Za-zÀ-ÿ0-9]", w)]
    if not good:
        return "", 0.0, 0
    text = " ".join(w for w, _ in good)
    return text, sum(c for _, c in good) / len(good), len(good)


def _variants(band: Image.Image):
    """Plusieurs préparations de la tranche : niveaux de gris contrastés, inversée, et chaque canal de couleur
    (un texte blanc sur fond moutarde ressort mieux dans le canal bleu, par exemple)."""
    h = band.height
    if h < 64:
        band = band.resize((int(band.width * 64 / h), 64), Image.LANCZOS)
    elif h > 160:
        band = band.resize((int(band.width * 160 / h), 160), Image.LANCZOS)
    chans = [ImageOps.grayscale(band)] + list(band.split())
    out = []
    for g in chans:
        g = ImageOps.autocontrast(g, cutoff=2)
        hist = g.histogram()
        if sum(hist[:110]) > sum(hist[146:]):  # fond sombre : on inverse (texte noir sur blanc pour Tesseract)
            g = ImageOps.invert(g)
        out.append(ImageOps.expand(g, border=14, fill=255))
    return out


def _bands(img: Image.Image):
    """Coupe l'image (tranches déjà horizontales) en bandes. Une séparation entre deux livres change la couleur
    sur presque toute la largeur ; une ligne de texte, elle, ne la change que par endroits."""
    H = min(700, img.height)
    sc = H / img.height
    W = 240
    s = img.resize((W, H), Image.BOX).filter(ImageFilter.GaussianBlur(1.2))
    px = s.load()
    k = 3
    score = [0.0] * H
    for y in range(k, H - k):
        diffs = []
        for x in range(0, W, 2):
            a, b = px[x, y - k], px[x, y + k]
            diffs.append(abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2]))
        diffs.sort()
        score[y] = diffs[int(len(diffs) * 0.62)]          # près des deux tiers de la largeur doivent changer
    # pics : séparations
    thr = max(28, sorted(score)[int(H * 0.85)] * 0.8)
    peaks, y = [], 0
    while y < H:
        if score[y] >= thr:
            j, best = y, y
            while j + 1 < H and score[j + 1] >= thr * 0.5:
                j += 1
                if score[j] > score[best]:
                    best = j
            peaks.append(best)
            y = j + 1
        else:
            y += 1
    cuts = [0] + peaks + [H]
    minh = max(8, int(H * 0.018))
    raw = [(a, b) for a, b in zip(cuts, cuts[1:]) if b - a >= minh]
    # une bande beaucoup plus fine que les autres colle à sa voisine (trait, reflet)
    if len(raw) > 3:
        med = sorted(b - a for a, b in raw)[len(raw) // 2]
        merged = []
        for a, b in raw:
            if merged and (b - a) < med * 0.35:
                merged[-1] = (merged[-1][0], b)
            else:
                merged.append((a, b))
        raw = merged
    return [(int(a / sc), int(b / sc)) for a, b in raw]


def _clean(text: str):
    t = re.sub(r"[|_~*•·«»\"“”\[\]{}<>]", " ", text)
    t = re.sub(r"\s+", " ", t).strip(" -.,;:'")
    vol = ""
    m = re.search(r"(?:^|\s)(?:t\.?|tome|vol\.?)\s*(\d{1,3})\b", t, re.I) or re.search(r"(?:^|\s)(\d{1,3})(?:\s|$)", t)
    if m:
        vol = m.group(1)
    q = re.sub(rf"(?i)\b({PUBLISHER_WORDS})\b", " ", t)
    q = re.sub(r"(?i)\b(t\.?|tome|vol\.?)\s*\d{1,3}\b|\b\d{1,4}\b", " ", q)
    q = re.sub(r"\b\w\b", " ", q)
    q = re.sub(r"\s+", " ", q).strip(" -.,;:'")
    return t, q, vol


def _thumb(img: Image.Image) -> str:
    im = img.copy()
    im.thumbnail((520, 90))
    b = io.BytesIO()
    im.convert("RGB").save(b, "JPEG", quality=70)
    return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()


def _read_band(band: Image.Image):
    best, bscore = ("", 0.0, 0, 0), 0.0
    for rot in (0, 180):
        im = band if rot == 0 else band.rotate(180)
        for v in _variants(im)[:3] if rot == 0 else _variants(im)[:1]:
            txt, conf, n = _ocr(v, 7)
            letters = len(re.sub(r"[^A-Za-zÀ-ÿ]", "", txt))
            score = conf * min(n, 6) * (1 if letters >= 3 else 0.2) * (1 + min(letters, 30) / 60)
            if score > bscore:
                best, bscore = (txt, conf, n, rot), score
        if bscore > 300 and rot == 0:  # lecture déjà bonne dans ce sens
            break
    return best


def _tsv(img: Image.Image, psm: int = 11):
    """Mots lus par Tesseract avec leur position : [(texte, conf, x, y, w, h, clé_de_ligne)]."""
    with tempfile.NamedTemporaryFile(suffix=".png") as f:
        img.save(f.name)
        try:
            out = subprocess.run(["tesseract", f.name, "stdout", "--psm", str(psm), "-l", "fra+eng", "tsv"],
                                 capture_output=True, text=True, timeout=120).stdout
        except Exception:
            return []
    res = []
    for row in out.splitlines()[1:]:
        p = row.split("\t")
        if len(p) < 12 or not p[11].strip():
            continue
        try:
            conf = float(p[10])
        except ValueError:
            continue
        if conf < 0:
            continue
        res.append((p[11].strip(), conf, int(p[6]), int(p[7]), int(p[8]), int(p[9]), (p[2], p[3], p[4])))
    return res


_VOW = set("aeiouyàâäéèêëîïôöûüAEIOUYÀÂÄÉÈÊËÎÏÔÖÛÜ")


def _wordlike(w: str) -> bool:
    l = re.sub(r"[^A-Za-zÀ-ÿ']", "", w)
    if len(l) < 2:
        return False
    if len(l) >= 3 and not any(c in _VOW for c in l):
        return False
    return len(l) / max(1, len(w)) >= 0.6


def _sparse(img: Image.Image):
    """Lecture de toute la photo, tournée dans les deux sens : chaque ligne de texte lue ≈ une tranche.
    Les positions sont ramenées dans la photo d'origine pour retrouver le n° de tome imprimé à côté."""
    W, H = img.size
    g = ImageOps.autocontrast(ImageOps.equalize(ImageOps.grayscale(img)), cutoff=1)
    lines = []
    for ang in (90, -90):
        words = _tsv(g.rotate(ang, expand=True), 11)
        groups = {}
        for t, conf, x, y, w, h, key in words:
            if conf < 45:
                continue
            # coordonnées dans la photo d'origine
            if ang == 90:   # rotation anti-horaire : (x', y') -> (W-1-y', x')
                ox0, ox1, oy0, oy1 = W - (y + h), W - y, x, x + w
            else:           # rotation horaire : (x', y') -> (y', H-1-x')
                ox0, ox1, oy0, oy1 = y, y + h, H - (x + w), H - x
            groups.setdefault(key, []).append((t, conf, ox0, oy0, ox1, oy1, x))
        for key, ws in groups.items():
            ws.sort(key=lambda z: z[6])
            good = [z for z in ws if _wordlike(z[0]) or re.fullmatch(r"\d{1,3}", z[0])]
            letters = sum(len(re.sub(r"[^A-Za-zÀ-ÿ]", "", z[0])) for z in good)
            if letters < 4:
                continue
            conf = sum(z[1] for z in good) / len(good)
            if conf < 58:
                continue
            lines.append({"text": " ".join(z[0] for z in good), "conf": conf, "letters": letters,
                          "x0": min(z[2] for z in good), "y0": min(z[3] for z in good), "x1": max(z[4] for z in good), "y1": max(z[5] for z in good)})
    # même texte lu dans les deux sens : on garde la meilleure lecture
    lines.sort(key=lambda l: -l["conf"] * l["letters"])
    kept = []
    for l in lines:
        if any(_overlap(l, k) > 0.5 for k in kept):
            continue
        kept.append(l)
    # deux lignes d'une même tranche (titre + auteur) : même colonne, l'une au-dessus de l'autre
    kept.sort(key=lambda l: ((l["x0"] + l["x1"]) / 2, l["y0"]))
    spines = []
    for l in kept:
        cx = (l["x0"] + l["x1"]) / 2
        for sp in spines:
            wsp = max(sp["x1"] - sp["x0"], 8)
            if abs(cx - (sp["x0"] + sp["x1"]) / 2) < wsp * 0.9 and (l["y0"] - sp["y1"]) < H * 0.12 and (sp["y0"] - l["y1"]) < H * 0.12:
                sp["parts"].append(l)
                sp.update(x0=min(sp["x0"], l["x0"]), x1=max(sp["x1"], l["x1"]), y0=min(sp["y0"], l["y0"]), y1=max(sp["y1"], l["y1"]))
                break
        else:
            spines.append({"parts": [l], "x0": l["x0"], "x1": l["x1"], "y0": l["y0"], "y1": l["y1"]})
    # n° de tome imprimés à l'horizontale (One Piece 36, 37…) : lecture de la photo droite
    nums = [(int(t), (x + w / 2), (y + h / 2)) for t, conf, x, y, w, h, _ in _tsv(g, 11)
            if re.fullmatch(r"\d{1,3}", t) and conf >= 55 and 0 < int(t) < 400]
    out = []
    for sp in spines:
        sp["parts"].sort(key=lambda p: -p["letters"])
        txt = " ".join(p["text"] for p in sp["parts"])
        vol = ""
        w = max(sp["x1"] - sp["x0"], 10)
        hh = sp["y1"] - sp["y0"]
        cands = [n for n in nums if sp["x0"] - w * 0.6 <= n[1] <= sp["x1"] + w * 0.6 and sp["y0"] - hh * 0.6 <= n[2] <= sp["y1"] + hh * 0.6]
        if cands:
            vol = str(min(cands, key=lambda n: abs(n[1] - (sp["x0"] + sp["x1"]) / 2))[0])
        conf = sum(p["conf"] for p in sp["parts"]) / len(sp["parts"])
        pad = int(w * 0.5)
        crop = img.crop((max(0, sp["x0"] - pad), max(0, sp["y0"] - pad), min(W, sp["x1"] + pad), min(H, sp["y1"] + pad)))
        out.append({"text": txt, "conf": conf, "volume": vol, "thumb": crop.rotate(90, expand=True) if crop.height > crop.width else crop, "x": sp["x0"], "y": sp["y0"]})
    out.sort(key=lambda o: (round(o["y"] / (H * 0.25)), o["x"]))   # étagère par étagère, de gauche à droite
    return out


def _overlap(a, b):
    ix = max(0, min(a["x1"], b["x1"]) - max(a["x0"], b["x0"]))
    iy = max(0, min(a["y1"], b["y1"]) - max(a["y0"], b["y0"]))
    ar = max(1, (a["x1"] - a["x0"]) * (a["y1"] - a["y0"]))
    return ix * iy / ar


def analyse(data: bytes, max_books: int = 150):
    """Toutes les tranches lisibles d'une photo d'étagère (synchrone : à lancer dans un thread)."""
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    if max(img.size) > 2400:
        img.thumbnail((2400, 2400))
    results = []
    for sp in _sparse(img):
        raw, q, vol = _clean(sp["text"])
        if len(q) < 3:
            continue
        results.append({"raw": raw, "query": q, "volume": sp["volume"] or vol, "ocr_conf": round(sp["conf"]), "orientation": "photo", "thumb": _thumb(sp["thumb"])})
    if len(results) < 3:  # photo nette d'une seule rangée : découpe tranche par tranche
        band = []
        for orient in ("debout", "couche"):
            im = img.rotate(-90, expand=True) if orient == "debout" else img
            bands = _bands(im)
            if len(bands) < 2:
                continue
            found = []
            for a, b in bands[:max_books + 10]:
                m = int((b - a) * 0.18)
                bimg = im.crop((0, max(0, a - m), im.width, min(im.height, b + m)))
                txt, conf, n, rot = _read_band(bimg)
                if not txt:
                    continue
                raw, q, vol = _clean(txt)
                if len(q) < 3:
                    continue
                found.append({"raw": raw, "query": q, "volume": vol, "ocr_conf": round(conf), "orientation": orient,
                              "thumb": _thumb(bimg.rotate(180) if rot else bimg)})
            if len(found) > len(band):
                band = found
        if len(band) > len(results):
            results = band
    seen, out = set(), []
    for r in results:
        k = re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", (r["raw"] + r["volume"]).lower()))
        if k and k not in seen:
            seen.add(k)
            out.append(r)
    return out[:max_books]


def similarity(a: str, b: str) -> float:
    n = lambda s: {w for w in re.findall(r"[a-z0-9]{3,}", unicodedata.normalize("NFKD", (s or "").lower()).encode("ascii", "ignore").decode())}
    A, B = n(a), n(b)
    if not A or not B:
        return 0.0
    return len(A & B) / len(A)


async def analyse_async(data: bytes):
    return await asyncio.to_thread(analyse, data)


# ---------------------------------------------------------------- reconnaissance par Google Gemini (facultative, clé gratuite)
GEMINI_PROMPT = """Tu regardes la photo d'une étagère de collection. Liste chaque exemplaire visible dont tu peux lire la tranche ou la couverture :
livres, mangas, BD, livres pour enfants, magazines, DVD, Blu-ray, jeux vidéo, consoles, figurines, jeux de société.
Règles :
- un élément par exemplaire (si les tomes 1 à 35 d'une série sont visibles, donne 35 éléments, un par tome) ;
- "title" : le titre lu (pour un tome de série, le titre propre du tome s'il est écrit, sinon le nom de la série) ;
- "series" : le nom de la série ou de la collection (ex. « One Piece », « Miraculous », « Bibliothèque rose ») ou "" ;
- "volume" : le numéro de tome lu sur la tranche, ou "" ;
- "author", "publisher" : si lisibles, sinon "" ;
- "category" : une valeur parmi manga, livre, livre_enfant, livre_bebe, bd, magazine, film, jeu_video, console, jouet, jeu_societe, autre ;
- "support" : pour un film : DVD, Blu-ray ou Blu-ray 4K UHD ; sinon "" ;
- "sure" : true si tu as bien lu, false si tu devines ;
- n'invente rien : ignore ce qui est illisible.
Réponds uniquement en JSON : {"items": [{"title": "", "series": "", "volume": "", "author": "", "publisher": "", "category": "", "support": "", "sure": true}]}"""


async def gemini(data: bytes, key: str, model: str = ""):
    import httpx
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    img.thumbnail((2400, 2400))
    b = io.BytesIO()
    img.save(b, "JPEG", quality=88)
    body = {"contents": [{"parts": [{"text": GEMINI_PROMPT}, {"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(b.getvalue()).decode()}}]}],
            "generationConfig": {"response_mime_type": "application/json", "temperature": 0.1}}
    last = ""
    async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=10)) as c:
        for m in [x for x in (model, "gemini-flash-latest", "gemini-2.5-flash", "gemini-2.0-flash") if x]:
            r = await c.post(f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent", params={"key": key}, json=body)
            if r.status_code == 404:
                last = f"modèle {m} indisponible"
                continue
            if r.status_code != 200:
                try:
                    last = (r.json().get("error") or {}).get("message", "")[:200]
                except Exception:
                    last = f"HTTP {r.status_code}"
                raise RuntimeError(f"Gemini : {last}")
            parts = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or [])
            txt = "".join(p.get("text", "") for p in parts)
            import json as _j
            m2 = re.search(r"\{.*\}", txt, re.S)
            items = (_j.loads(m2.group(0)) if m2 else {}).get("items") or []
            return [i for i in items if isinstance(i, dict) and (i.get("title") or i.get("series"))]
    raise RuntimeError(f"Gemini : {last or 'aucun modèle disponible'}")
