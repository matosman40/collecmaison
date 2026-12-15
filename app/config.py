"""Réglages : modifiables depuis l'appli (onglet Réglages), avec les variables d'environnement comme valeurs par défaut."""
import os

from . import db

SETTINGS = [
    # clé, libellé, secret ?, groupe, aide
    ("APP_PASSWORD", "Mot de passe de l'appli", True, "Sécurité", "Laisse vide pour ne pas demander de mot de passe (déconseillé si l'appli est accessible par Cloudflare)."),
    ("PUBLIC_URL", "Adresse fixe (si tu as un domaine)", False, "Accès à distance", "Laisse vide : l'adresse gratuite du tunnel Cloudflare est trouvée toute seule."),
    ("KOMGA_URL", "Adresse de Komga (réseau local)", False, "Komga", "Vue depuis le conteneur, ex : http://192.168.1.20:25600"),
    ("KOMGA_PUBLIC_URL", "Adresse publique de Komga (facultatif)", False, "Komga", "Seulement pour le bouton « Ouvrir dans Komga ». La lecture passe par CollecMaison."),
    ("KOMGA_API_KEY", "Clé API Komga", True, "Komga", "Komga → Mon compte → Clés API."),
    ("KOMGA_USER", "… ou identifiant Komga", False, "Komga", "Si ta version de Komga n'a pas de clés API."),
    ("KOMGA_PASSWORD", "… et mot de passe Komga", True, "Komga", ""),
    ("PLEX_URL", "Adresse de Plex (réseau local)", False, "Plex", "Vue depuis le conteneur, ex : http://192.168.1.156:32400"),
    ("PLEX_TOKEN", "Jeton Plex (X-Plex-Token)", True, "Plex", "Dans Plex Web : un film → ⋯ → Infos du média → « Afficher le XML ». Le jeton est à la fin de l'adresse, après X-Plex-Token="),
    ("PLEX_SECTIONS", "Bibliothèques Plex à afficher", False, "Plex", "Coche celles à montrer dans la Vidéothèque (toutes si aucune n'est cochée)."),
    ("EBAY_CLIENT_ID", "eBay App ID (Client ID)", False, "Prix", "developer.ebay.com → Application Keys → Production. Donne un prix à presque tout."),
    ("EBAY_CLIENT_SECRET", "eBay Cert ID (Client Secret)", True, "Prix", ""),
    ("DISCOGS_TOKEN", "Jeton Discogs", True, "Prix", "discogs.com/settings/developers → Générer un jeton. CD et vinyles : fiche + prix."),
    ("GOOGLE_BOOKS_API_KEY", "Clé Google Books (facultatif)", True, "Métadonnées", "console.cloud.google.com → API Books. Évite les refus de Google quand on scanne beaucoup."),
    ("TMDB_API_KEY", "Clé TMDB (v3)", True, "Métadonnées", "themoviedb.org/settings/api. Affiches, résumés, durée des films."),
    ("OMDB_API_KEY", "Clé OMDb (notes IMDb, Metacritic, Rotten Tomatoes)", True, "Métadonnées", "Gratuit : omdbapi.com/apikey.aspx → FREE (1 000 requêtes/jour), la clé arrive par e-mail."),
    ("REBRICKABLE_API_KEY", "Clé Rebrickable", True, "Métadonnées", "rebrickable.com/api. Fiches LEGO : nom, année, nombre de pièces, image."),
    ("BGG_TOKEN", "Jeton BoardGameGeek", True, "Métadonnées", "boardgamegeek.com/applications. Fiches jeux de société."),
    ("POKEMONTCG_API_KEY", "Clé pokemontcg.io (facultatif)", True, "Métadonnées", "Secours pour les prix Pokémon."),
    ("GEMINI_API_KEY", "Clé Google Gemini (photos d'étagère)", True, "Reconnaissance photo", "Gratuit : aistudio.google.com/apikey → « Create API key ». Lit beaucoup mieux les tranches que la lecture intégrée (photos sombres, tranches fines, n° de tome)."),
    ("RESALE_FEES", "Frais de revente (%)", False, "Revente", "Commission + port déduits du prix de revente. 12 par défaut."),
    ("TARGET_MARGIN", "Marge visée (%)", False, "Revente", "Sert à calculer le « prix d'achat max conseillé ». 50 par défaut."),
    ("AUTO_REFRESH_DAYS", "Actualiser les prix tous les … jours", False, "Revente", "0 = jamais. 7 par défaut."),
]
KEYS = {s[0] for s in SETTINGS}
SECRETS = {s[0] for s in SETTINGS if s[2]}
DEFAULTS = {"RESALE_FEES": "12", "TARGET_MARGIN": "50", "AUTO_REFRESH_DAYS": "7", "EBAY_MARKETPLACE": "EBAY_FR"}

_cache: dict = {}


def _load():
    if not _cache:
        with db.connect() as c:
            for r in c.execute("SELECT key, value FROM settings WHERE key LIKE 'cfg:%'"):
                _cache[r["key"][4:]] = r["value"]
        _cache["__loaded"] = "1"


def get(key: str, default: str = "") -> str:
    _load()
    v = _cache.get(key)
    if v not in (None, ""):
        return v
    return os.environ.get(key, "").strip() or DEFAULTS.get(key, default)


def num(key: str, default: float) -> float:
    try:
        return float(str(get(key, str(default))).replace(",", "."))
    except ValueError:
        return default


def set_many(values: dict):
    _load()
    with db.connect() as c:
        for k, v in values.items():
            if k not in KEYS:
                continue
            v = (v or "").strip()
            if k in SECRETS and v == "••••••":
                continue  # inchangé
            c.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (f"cfg:{k}", v))
            _cache[k] = v


def public():
    out = []
    for key, label, secret, group, help_ in SETTINGS:
        v = get(key)
        from_env = bool(os.environ.get(key)) and not _cache.get(key)
        out.append({"key": key, "label": label, "secret": secret, "group": group, "help": help_,
                    "value": ("••••••" if v else "") if secret else v, "set": bool(v), "from_env": from_env})
    return out
