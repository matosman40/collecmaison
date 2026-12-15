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


def analyse(data: bytes, max_books: int = 60):
    """Toutes les tranches lisibles d'une photo d'étagère (synchrone : à lancer dans un thread)."""
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    if max(img.size) > 2600:
        img.thumbnail((2600, 2600))
    results = []
    # livres debout (cas courant) : tranches verticales -> on tourne d'un quart de tour ; livres couchés : tel quel
    for orient in ("debout", "couche"):
        im = img.rotate(-90, expand=True) if orient == "debout" else img
        bands = _bands(im)
        if len(bands) < 2:
            continue
        found = []
        for a, b in bands[:max_books + 10]:
            m = int((b - a) * 0.18)
            band = im.crop((0, max(0, a - m), im.width, min(im.height, b + m)))
            txt, conf, n, rot = _read_band(band)
            if not txt:
                continue
            raw, q, vol = _clean(txt)
            if len(q) < 3:
                continue
            found.append({"raw": raw, "query": q, "volume": vol, "ocr_conf": round(conf), "orientation": orient,
                          "thumb": _thumb(band.rotate(180) if rot else band)})
        if len(found) > len(results):
            results = found
    if len(results) < 2:  # repli : lecture du texte de toute la photo, ligne par ligne
        for im in (img.rotate(-90, expand=True), img.rotate(90, expand=True)):
            txt, conf, n = _ocr(_variants(im)[0], 11)
            for line in re.split(r"\s{3,}|\n", txt):
                raw, q, vol = _clean(line)
                if len(q) >= 4:
                    results.append({"raw": raw, "query": q, "volume": vol, "ocr_conf": round(conf), "orientation": "texte", "thumb": ""})
    # doublons (même tranche lue deux fois)
    seen, out = set(), []
    for r in results:
        k = re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", r["raw"].lower()))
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
