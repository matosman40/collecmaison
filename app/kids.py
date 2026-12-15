"""Livres pour enfants : la plupart n'ont pas de numéro de tome. On les rassemble par héros / collection
(« T'choupi se brosse les dents » + « T'choupi va à la ferme » -> série « T'choupi »)."""
import re
import unicodedata

KIDS = ("livre_enfant", "livre_bebe")

# héros et collections connus (clé normalisée -> nom affiché)
FRANCHISES = {
    "tchoupi": "T'choupi", "ptit loup": "P'tit Loup", "p tit loup": "P'tit Loup", "petit ours brun": "Petit Ours Brun",
    "trotro": "Trotro", "max et lapin": "Max et Lapin", "leo et popi": "Léo et Popi", "mimi la souris": "Mimi la souris",
    "caillou": "Caillou", "peppa": "Peppa Pig", "barbapapa": "Barbapapa", "martine": "Martine", "oui oui": "Oui-Oui",
    "monsieur madame": "Monsieur Madame", "mademoiselle": "Mademoiselle", "madame": "Madame", "monsieur": "Monsieur",
    "le petit nicolas": "Le Petit Nicolas", "petit nicolas": "Le Petit Nicolas", "grosse colere": "Grosse colère",
    "les p tits poulets": "Les P'tits Poulets", "chien bleu": "Chien Bleu", "pyjamasques": "Pyjamasques", "pj masks": "Pyjamasques",
    "pat patrouille": "La Pat'Patrouille", "la pat patrouille": "La Pat'Patrouille", "bluey": "Bluey", "mini loup": "Mini Loup",
    "petite taupe": "La Petite Taupe", "la petite taupe": "La Petite Taupe", "lulu vroumette": "Lulu Vroumette", "les petits meurtres": "",
    "tom tom et nana": "Tom-Tom et Nana", "tom tom": "Tom-Tom et Nana", "le gruffalo": "Le Gruffalo", "gruffalo": "Le Gruffalo",
    "babar": "Babar", "tintin": "Tintin", "spirou": "Spirou", "mes premiers": "Mes premiers", "esprit sportif": "Esprit sportif",
    "le musee magique": "Le musée magique", "merveilles de france": "Merveilles de France", "les incollables": "Les Incollables",
}
FRANCHISES = {k: v for k, v in FRANCHISES.items() if v}
_STOP = {"le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "mon", "ma", "mes", "petit", "petite", "grand", "grande",
         "ton", "ta", "petits", "petites", "au", "aux", "et", "en", "il", "elle", "je", "tu", "ce", "cet", "cette", "comme", "pour", "sur", "dans", "premier"}


def norm(t: str) -> str:
    t = unicodedata.normalize("NFKD", t or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", t.replace("'", "").replace("’", ""))).strip()


def _franchise_of(title: str):
    n = " " + norm(title) + " "
    # « p tit loup » devient « ptit loup » une fois l'apostrophe retirée
    for k in sorted(FRANCHISES, key=len, reverse=True):
        kk = k.replace(" ", "") if k in ("p tit loup",) else k
        kn = norm(k)
        if n.strip().startswith(kn + " ") or n.strip() == kn or (" " + kn + " ") in n and len(kn) > 8:
            return FRANCHISES[k]
    return ""


def assign(rows):
    """Pose it['_sk'] (clé de série) et it['_sname'] (nom) sur les livres enfants sans série explicite."""
    cand = [r for r in rows if r.get("category") in KIDS]
    free = []
    for r in cand:
        x = r.get("extra") or {}
        if isinstance(x, str):
            import json
            try:
                x = json.loads(x or "{}")
            except Exception:
                x = {}
        if x.get("series") or x.get("collection"):
            nm = x.get("series") or x.get("collection")
            r["_sk"], r["_sname"] = norm(nm), nm
            continue
        if r.get("volume"):
            continue
        fr = _franchise_of(r.get("title", ""))
        if fr:
            r["_sk"], r["_sname"] = norm(fr), fr
        else:
            free.append(r)
    # sans héros connu : un début de titre commun à au moins deux livres différents (« 5 petits moutons », « Petit Ours … »)
    words = {id(r): norm(r.get("title", "")).split() for r in free}
    for r in free:
        w = words[id(r)]
        for n in (4, 3, 2, 1):
            if len(w) < n:
                continue
            pre = w[:n]
            if n == 1 and (len(pre[0]) < 4 or pre[0] in _STOP or pre[0].isdigit()):
                continue
            if sum(1 for p in pre if p not in _STOP) < 2 and n > 1:
                continue
            titles = {" ".join(words[id(o)]) for o in free if words[id(o)][:n] == pre}
            if len(titles) >= 2 and not (len(w) == n and len(titles) == 1):
                r["_sk"] = " ".join(pre)
                r["_sname"] = " ".join(pre).capitalize()
                break
    return rows
