"""Catégories, états et coefficients d'estimation."""

CATEGORIES = [
    {"id": "livre", "label": "Livres", "icon": "📚"},
    {"id": "manga", "label": "Mangas", "icon": "🗾"},
    {"id": "bd", "label": "BD & comics", "icon": "💥"},
    {"id": "livre_enfant", "label": "Livres enfants", "icon": "🧒"},
    {"id": "livre_bebe", "label": "Livres bébé (cartonnés)", "icon": "🍼"},
    {"id": "magazine", "label": "Magazines & revues", "icon": "📰"},
    {"id": "cd", "label": "CD", "icon": "💿"},
    {"id": "vinyle", "label": "Vinyles", "icon": "🎶"},
    {"id": "film", "label": "Films & séries", "icon": "🎬"},
    {"id": "jeu_video", "label": "Jeux vidéo", "icon": "🎮"},
    {"id": "console", "label": "Consoles & accessoires", "icon": "🕹️"},
    {"id": "jouet", "label": "Jouets & figurines", "icon": "🧸"},
    {"id": "lego", "label": "LEGO", "icon": "🧱"},
    {"id": "jeu_societe", "label": "Jeux de société", "icon": "🎲"},
    {"id": "carte", "label": "Cartes à collectionner", "icon": "🃏"},
    {"id": "maison", "label": "Maison & déco", "icon": "🕯️"},
    {"id": "autre", "label": "Autres objets", "icon": "📦"},
]
CATEGORY_IDS = {c["id"] for c in CATEGORIES}

# État général (objets) — coefficient par rapport à un objet d'occasion en "bon état"
CONDITIONS_GENERAL = [
    {"id": "neuf_scelle", "label": "Neuf sous blister", "coef": 1.6},
    {"id": "neuf", "label": "Neuf", "coef": 1.4},
    {"id": "comme_neuf", "label": "Comme neuf", "coef": 1.2},
    {"id": "tres_bon", "label": "Très bon état", "coef": 1.1},
    {"id": "bon", "label": "Bon état", "coef": 1.0},
    {"id": "correct", "label": "État correct", "coef": 0.8},
    {"id": "abime", "label": "Abîmé", "coef": 0.5},
    {"id": "hs", "label": "Pour pièces / HS", "coef": 0.2},
]

# Échelle Cardmarket — coefficient par rapport au prix tendance (≈ Near Mint)
CONDITIONS_CARDS = [
    {"id": "MT", "label": "Mint (MT)", "coef": 1.1},
    {"id": "NM", "label": "Near Mint (NM)", "coef": 1.0},
    {"id": "EX", "label": "Excellent (EX)", "coef": 0.85},
    {"id": "GD", "label": "Good (GD)", "coef": 0.7},
    {"id": "LP", "label": "Light Played (LP)", "coef": 0.6},
    {"id": "PL", "label": "Played (PL)", "coef": 0.45},
    {"id": "PO", "label": "Poor (PO)", "coef": 0.25},
]

COMPLETENESS = [
    {"id": "complet", "label": "Complet (boîte + notice)", "coef": 1.0},
    {"id": "sans_notice", "label": "Sans notice", "coef": 0.85},
    {"id": "sans_boite", "label": "Sans boîte", "coef": 0.7},
    {"id": "loose", "label": "Seul (loose / cartouche)", "coef": 0.55},
    {"id": "incomplet", "label": "Incomplet", "coef": 0.4},
]

STATUSES = [
    {"id": "owned", "label": "Dans ma collection"},
    {"id": "for_sale", "label": "En vente"},
    {"id": "sold", "label": "Vendu"},
    {"id": "wishlist", "label": "Liste d'envies"},
]

CARD_GAMES = [
    {"id": "pokemon", "label": "Pokémon"},
    {"id": "magic", "label": "Magic: The Gathering"},
    {"id": "yugioh", "label": "Yu-Gi-Oh!"},
    {"id": "autre", "label": "Autre jeu de cartes"},
]

_GEN = {c["id"]: c["coef"] for c in CONDITIONS_GENERAL}
_CARD = {c["id"]: c["coef"] for c in CONDITIONS_CARDS}
_COMP = {c["id"]: c["coef"] for c in COMPLETENESS}


def condition_coef(category: str, condition: str, completeness: str = "") -> float:
    if category == "carte":
        coef = _CARD.get(condition, 1.0)
    else:
        coef = _GEN.get(condition, 1.0)
        if category in ("jeu_video", "console", "jouet", "lego", "jeu_societe"):
            coef *= _COMP.get(completeness, 1.0)
    return coef


def guess_category(text: str) -> str:
    t = (text or "").lower()
    rules = [
        ("lego", ["lego"]),
        ("vinyle", ["vinyl", "vinyle", " lp", "33 tours", "45 tours"]),
        ("cd", ["compact disc", " cd", "audio cd", "music cd", "album"]),
        ("film", ["dvd", "blu-ray", "blu ray", "bluray", "4k ultra", "movie", "film", "série tv", "tv series"]),
        ("console", ["console", "manette", "controller"]),
        ("jeu_video", ["video game", "jeux vidéo", "jeu vidéo", "playstation", "ps4", "ps5", "ps3", "ps2",
                       "xbox", "nintendo", "switch", "wii", "game boy", "gameboy", "3ds", "ds ", "sega", "pc game"]),
        ("jeu_societe", ["board game", "jeu de société", "puzzle"]),
        ("carte", ["trading card", "pokemon card", "booster", "tcg"]),
        ("manga", ["manga"]),
        ("magazine", ["magazine", "revue", "hebdomadaire", "mensuel"]),
        ("livre_bebe", ["tout-carton", "tout carton", "board book", "livre bain", "livre tissu", "imagier", "mes premiers"]),
        ("livre_enfant", ["jeunesse", "album jeunesse", "children", "juvenile", "t'choupi", "tchoupi", "petit ours brun", "mes p'tits"]),
        ("bd", ["bande dessinée", "comic", "comics", "bd "]),
        ("jouet", ["toy", "jouet", "figurine", "figure", "playmobil", "hot wheels", "funko", "peluche", "poupée"]),
        ("livre", ["book", "livre", "roman"]),
        ("maison", ["bougie", "candle", "vase", "déco", "decoration", "décoration", "vaisselle", "mug", "tasse", "assiette", "lampe", "cadre photo", "coussin", "parfum d'intérieur", "diffuseur", "photophore", "plaid"]),
    ]
    for cat, kws in rules:
        if any(k in t for k in kws):
            return cat
    return "autre"


# ------------------------------------------------------------------ champs par type d'objet
# key : colonne de la table items, ou "x.nom" pour un champ libre stocké dans extra
def F(key, label, type="text", options=None, half=True, table=False):
    return {"key": key, "label": label, "type": type, "options": options or [], "half": half, "table": table}


FORMATS_BOOK = ["Broché", "Poche", "Relié", "Grand format", "Coffret", "Intégrale", "Édition collector", "Numérique"]
FORMATS_MUSIC_CD = ["Album", "Single", "EP", "Compilation", "Coffret", "Live", "BO"]
FORMATS_VINYL = ["33 tours (LP)", "45 tours", "Maxi 45T", "Double LP", "Picture disc", "Vinyle couleur", "Coffret"]
FORMATS_FILM = ["DVD", "Blu-ray", "Blu-ray 4K UHD", "Blu-ray 3D", "VHS", "Coffret DVD", "Coffret Blu-ray", "Steelbook", "LaserDisc", "Numérique (acheté en ligne)"]
DIGITAL_STORES = ["Apple TV (iTunes)", "Google TV / Play Films", "Prime Video", "Rakuten TV", "Microsoft Store", "Canal VOD", "Orange VOD", "Universal Ciné / FilmoTV", "Steam", "Autre"]
PLATFORMS = ["PS5", "PS4", "PS3", "PS2", "PS1", "PSP", "PS Vita", "Switch 2", "Switch", "Wii U", "Wii", "GameCube", "N64", "Super Nintendo", "NES",
             "3DS", "DS", "Game Boy Advance", "Game Boy Color", "Game Boy", "Xbox Series", "Xbox One", "Xbox 360", "Xbox", "Mega Drive",
             "Master System", "Saturn", "Dreamcast", "Neo Geo", "PC", "Autre"]
REGIONS = ["PAL (Europe)", "NTSC-U (USA)", "NTSC-J (Japon)", "Region free"]
LANGS = ["Français", "Anglais", "Japonais", "Allemand", "Espagnol", "Italien", "Multi", "Autre"]

COMMON_END = [
    F("x.genres", "Genres / thèmes", half=False),
    F("x.summary", "Résumé / description", "textarea", half=False),
]

FIELDS = {
    "livre": [F("subtitle", "Auteur", table=True), F("publisher", "Éditeur", table=True), F("x.collection", "Collection"),
              F("volume", "Tome", "number", table=True), F("year", "Année", "number", table=True), F("x.pages", "Pages", "number"),
              F("x.format", "Format", "select", FORMATS_BOOK), F("x.language", "Langue", "select", LANGS),
              F("x.edition", "Édition (1ère, dédicacée…)"), F("x.illustrator", "Illustrateur / traducteur")] + COMMON_END,
    "manga": [F("subtitle", "Auteur", table=True), F("publisher", "Éditeur", table=True), F("volume", "Tome", "number", table=True),
              F("x.volumes_total", "Nb de tomes de la série", "number"), F("year", "Année", "number"), F("x.pages", "Pages", "number"),
              F("x.format", "Format", "select", FORMATS_BOOK + ["Perfect edition", "Kanzenban", "Double"]),
              F("x.language", "Langue", "select", LANGS), F("x.edition", "Édition (collector, ex-libris…)"),
              F("x.demographic", "Public", "select", ["Shōnen", "Shōjo", "Seinen", "Josei", "Kodomo"]),
              F("x.series", "Série"), F("x.collection", "Collection éditeur"), F("x.status", "Statut de la série", "select", ["En cours", "Terminée", "En pause", "Arrêtée", "À paraître"]),
              F("x.genres", "Genres", half=False), F("x.score", "Note des lecteurs (AniList)"), F("x.original_title", "Titre original"),
              F("x.retail_price", "Prix éditeur (€)", "number")] + COMMON_END,
    "livre_enfant": [F("subtitle", "Auteur / illustrateur", table=True), F("publisher", "Éditeur", table=True), F("x.series", "Série (pour regrouper les livres)", table=True), F("x.collection", "Héros / collection (T'choupi…)"),
                     F("volume", "N° dans la collection", "number", table=True), F("x.age", "Âge conseillé", "select", ["0-3 ans", "3-6 ans", "6-9 ans", "9-12 ans"]),
                     F("year", "Année", "number"), F("x.pages", "Pages", "number"),
                     F("x.format", "Format", "select", ["Album souple", "Album relié", "Petit format", "Grand format", "Livre-CD", "Livre à rabats", "Livre animé / pop-up", "Première lecture"])] + COMMON_END,
    "livre_bebe": [F("subtitle", "Auteur / illustrateur", table=True), F("publisher", "Éditeur", table=True), F("x.series", "Série (pour regrouper les livres)", table=True), F("x.collection", "Collection / héros"),
                   F("x.age", "Âge conseillé", "select", ["0-6 mois", "6-18 mois", "18 mois-3 ans", "3 ans et +"]),
                   F("x.format", "Type", "select", ["Tout-carton", "Livre à toucher", "Livre sonore", "Livre de bain", "Livre en tissu", "Imagier", "Livre à rabats", "Livre puzzle"]),
                   F("x.pages", "Pages", "number"), F("year", "Année", "number")] + COMMON_END,
    "magazine": [F("x.collection", "Titre du magazine / revue", table=True), F("volume", "Numéro", "number", table=True), F("x.issue_date", "Date du numéro (mois / année)", table=True),
                 F("publisher", "Éditeur"), F("x.supplement", "Supplément / cadeau inclus", half=False), F("x.pages", "Pages", "number"),
                 F("x.frequency", "Périodicité", "select", ["Hebdomadaire", "Bimensuel", "Mensuel", "Bimestriel", "Trimestriel", "Hors-série", "Annuel"])] + COMMON_END,
    "bd": [F("subtitle", "Scénario / dessin", table=True), F("publisher", "Éditeur", table=True), F("x.collection", "Série / collection"),
           F("volume", "Tome", "number", table=True), F("year", "Année", "number"), F("x.pages", "Pages", "number"),
           F("x.format", "Format", "select", FORMATS_BOOK + ["Tirage de tête", "Album souple"]),
           F("x.edition", "Édition (EO, dédicace, ex-libris…)"), F("x.language", "Langue", "select", LANGS)] + COMMON_END,
    "cd": [F("subtitle", "Artiste", table=True), F("publisher", "Label", table=True), F("year", "Année", "number", table=True),
           F("x.format", "Type", "select", FORMATS_MUSIC_CD), F("number", "N° de catalogue"), F("x.country", "Pays d'édition"),
           F("x.discs", "Nb de disques", "number"), F("x.tracklist", "Titres", "textarea", half=False)] + COMMON_END,
    "vinyle": [F("subtitle", "Artiste", table=True), F("publisher", "Label", table=True), F("year", "Année", "number", table=True),
               F("x.format", "Format", "select", FORMATS_VINYL), F("x.speed", "Vitesse", "select", ["33⅓ tours", "45 tours", "78 tours"]),
               F("number", "N° de catalogue"), F("x.country", "Pays d'édition"), F("x.pressing", "Pressage (original, réédition…)"),
               F("x.sleeve", "État pochette", "select", ["Mint", "Near Mint", "VG+", "VG", "G+", "G", "Poor"]),
               F("x.tracklist", "Titres", "textarea", half=False)] + COMMON_END,
    "film": [F("platform", "Support", "select", FORMATS_FILM, table=True), F("subtitle", "Réalisateur", table=True),
             F("year", "Année", "number", table=True), F("x.duration", "Durée (min)", "number"), F("publisher", "Éditeur / studio"),
             F("x.edition", "Édition (collector, steelbook…)"), F("x.zone", "Zone", "select", ["Zone 2 / B (Europe)", "Zone 1 / A", "Toutes zones"]),
             F("x.discs", "Nb de disques", "number"), F("x.actors", "Acteurs", half=False),
             F("x.store", "Acheté sur (si numérique)", "select", DIGITAL_STORES), F("x.kind", "Type", "select", ["Film", "Série", "Saison"])] + COMMON_END,
    "jeu_video": [F("platform", "Plateforme", "select", PLATFORMS, table=True), F("subtitle", "Éditeur", table=True),
                  F("x.developer", "Développeur"), F("year", "Année", "number", table=True), F("x.region", "Région", "select", REGIONS),
                  F("completeness", "Complétude", "select", [c["id"] for c in COMPLETENESS], table=True),
                  F("x.edition", "Édition (collector, Platinum…)"), F("x.players", "Joueurs"), F("x.pegi", "PEGI", "select", ["3", "7", "12", "16", "18"])] + COMMON_END,
    "console": [F("subtitle", "Marque", table=True), F("platform", "Modèle", table=True), F("x.color", "Couleur / édition"),
                F("x.region", "Région", "select", REGIONS), F("year", "Année", "number"), F("x.serial", "N° de série"),
                F("completeness", "Complétude", "select", [c["id"] for c in COMPLETENESS], table=True),
                F("x.accessories", "Accessoires inclus", half=False)] + COMMON_END,
    "jouet": [F("subtitle", "Marque", table=True), F("x.license", "Licence / gamme", table=True), F("number", "Référence"),
              F("year", "Année", "number"), F("x.age", "Âge"), F("x.size", "Taille / échelle"),
              F("completeness", "Complétude", "select", [c["id"] for c in COMPLETENESS], table=True)] + COMMON_END,
    "lego": [F("number", "N° de set", table=True), F("subtitle", "Gamme", table=True), F("year", "Année", "number", table=True),
             F("x.pieces", "Pièces", "number", table=True), F("x.minifigs", "Minifigurines", "number"), F("x.age", "Âge"),
             F("completeness", "Complétude", "select", [c["id"] for c in COMPLETENESS], table=True),
             F("x.built", "Monté ?", "select", ["Neuf scellé", "Monté", "En vrac", "Démonté rangé"])] + COMMON_END,
    "jeu_societe": [F("subtitle", "Éditeur", table=True), F("x.designers", "Auteurs"), F("year", "Année", "number"),
                    F("x.players", "Joueurs (ex : 2-5)", table=True), F("x.playtime", "Durée (min)", "number"), F("x.age", "Âge"),
                    F("x.language", "Langue", "select", LANGS), F("x.expansion", "Extension de…"),
                    F("completeness", "Complétude", "select", [c["id"] for c in COMPLETENESS], table=True)] + COMMON_END,
    "carte": [F("game", "Jeu", "select", [g["id"] for g in CARD_GAMES], table=True), F("set_name", "Extension", table=True),
              F("number", "Numéro", table=True), F("rarity", "Rareté"), F("finish", "Finition", "select", ["", "holo", "reverse", "foil"]),
              F("language", "Langue", "select", ["FR", "EN", "JP", "DE", "IT", "ES", "PT", "KO", "ZH"]), F("grading", "Gradation (ex : PSA 9)"),
              F("subtitle", "Illustrateur"), F("year", "Année", "number")],
    "maison": [F("subtitle", "Marque", table=True), F("platform", "Modèle / parfum / collection", table=True), F("x.material", "Matière"),
               F("x.size", "Dimensions / contenance"), F("x.color", "Couleur"), F("year", "Année", "number"),
               F("completeness", "Complétude", "select", [c["id"] for c in COMPLETENESS])] + COMMON_END,
    "autre": [F("subtitle", "Marque", table=True), F("platform", "Modèle"), F("year", "Année", "number"), F("x.size", "Dimensions"),
              F("x.material", "Matière")] + COMMON_END,
}

# champs remplis automatiquement depuis les fiches des magasins, visibles sur toutes les fiches
AUTO_FIELDS = [F("x.model", "Modèle / référence"), F("x.color", "Couleur"), F("x.material", "Matière"), F("x.size", "Dimensions"),
               F("x.weight", "Poids"), F("x.retail_price", "Prix neuf constaté (€)", "number"), F("x.rating", "Note des acheteurs")]
for _k in ("jouet", "console", "jeu_video", "jeu_societe", "lego", "maison", "autre", "film", "cd", "vinyle"):
    _have = {f["key"] for f in FIELDS[_k]}
    FIELDS[_k] = [f for f in FIELDS[_k] if f["key"] not in ("x.genres", "x.summary")] + [f for f in AUTO_FIELDS if f["key"] not in _have] + COMMON_END
