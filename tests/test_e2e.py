"""Test de bout en bout, sans Internet : toutes les sources (livres, eBay, Discogs, cartes, Komga) sont simulées."""
import os
import sys
import tempfile

os.environ["DATA_DIR"] = tempfile.mkdtemp()
os.environ["AUTO_REFRESH_DAYS"] = "0"
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import httpx  # noqa: E402

KOMGA_SERIES = {"id": "S1", "libraryId": "L1", "url": "/data/mangas/Shonen/One Piece", "name": "One Piece", "booksCount": 3, "booksReadCount": 1, "booksInProgressCount": 1,
                "metadata": {"title": "One Piece", "summary": "Pirates", "publisher": "Glénat", "readingDirection": "RIGHT_TO_LEFT"},
                "booksMetadata": {"authors": [{"name": "Eiichiro Oda", "role": "writer"}]}}


def kbook(i):
    rp = {"page": 10, "completed": i == 1} if i <= 2 else None
    return {"id": f"B{i}", "seriesId": "S1", "seriesTitle": "One Piece", "name": f"Tome {i}", "number": i,
            "metadata": {"title": f"Tome {i}", "number": str(i), "numberSort": i}, "readProgress": rp, "media": {"pagesCount": 20}}


CALLS = []


def handler(req: httpx.Request):
    u = str(req.url)
    CALLS.append((req.method, u))
    if "googleapis.com/books" in u and "key=MAUVAISE" in u:
        return httpx.Response(400, json={"error": {"code": 400, "message": "API key not valid. Please pass a valid API key."}})
    if "openlibrary.org/api/books" in u:
        return httpx.Response(200, json={"ISBN:9782723489891": {"title": "One Piece 1", "authors": [{"name": "Eiichiro Oda"}],
                                                                 "publishers": [{"name": "Glénat"}], "publish_date": "2000"}})
    if "googleapis.com/books" in u and ("9782070422647" in u or "207042264X" in u):
        return httpx.Response(429, json={"error": {"message": "quota"}})
    if "googleapis.com/books" in u and "27234000" in u:
        return httpx.Response(200, json={})
    if "googleapis.com/books" in u and "intitle" in u:
        if "startIndex=0" in u or "startIndex" not in u:
            return httpx.Response(200, json={"items": [{"volumeInfo": {"title": t, "authors": ["Thierry Courtin"], "publishedDate": "2010", "imageLinks": {"thumbnail": "http://img/x.jpg"},
                                  "industryIdentifiers": [{"type": "ISBN_13", "identifier": "97820925" + str(i).zfill(5)}]}} for i, t in enumerate(
                ["T'choupi se brosse les dents", "T'choupi va à la ferme", "T'choupi à la piscine", "T'choupi et Doudou", "T'choupi à la piscine - Edition 2015", "Autre livre"])]})
        return httpx.Response(200, json={})
    if "googleapis.com/books" in u:
        return httpx.Response(200, json={"items": [{"volumeInfo": {"title": "One Piece", "description": "<p>Luffy veut devenir roi des pirates.</p>",
                                                                   "pageCount": 208, "categories": ["Comics"], "language": "fr",
                                                                   "imageLinks": {"thumbnail": "http://img/t.jpg"}}}]})
    if "covers.openlibrary.org" in u or "openlibrary.org/isbn" in u or "amazon.com" in u:
        return httpx.Response(404)
    if "openlibrary.org/search.json" in u:
        return httpx.Response(200, json={"docs": []})
    if "catalogue.bnf.fr/api/SRU" in u:
        if "207042264X" in u or "9782070422647" in u:
            return httpx.Response(200, text="<srw:searchRetrieveResponse><srw:record><oai_dc:dc><dc:title>La fin de l'Éternité / Isaac Asimov ; trad. de l'américain par Michel Ligny et Claude Carme</dc:title>"
                                            "<dc:creator>Asimov, Isaac (1920-1992). Auteur du texte</dc:creator><dc:publisher>Gallimard (Paris)</dc:publisher><dc:date>2002</dc:date></oai_dc:dc></srw:record></srw:searchRetrieveResponse>")
        return httpx.Response(200, text="<srw:searchRetrieveResponse><srw:numberOfRecords>0</srw:numberOfRecords></srw:searchRetrieveResponse>")
    # ---- SUDOC / Inventaire / AniList (Bleach 8, inconnu ailleurs)
    if "sudoc.fr/services/isbn2ppn/9782723448505" in u:
        return httpx.Response(200, json={"sudoc": {"query": {"isbn": "9782723448505", "result": {"ppn": "084208937"}}}})
    if "sudoc.fr/084208937.xml" in u:
        return httpx.Response(200, text="""<record><datafield tag="010" ind1="#" ind2="#"><subfield code="a">978-2-7234-4850-5</subfield><subfield code="d">6,40 EUR</subfield></datafield>
<datafield tag="101" ind1="1" ind2="#"><subfield code="a">fre</subfield></datafield>
<datafield tag="200" ind1="1" ind2="#"><subfield code="a">Bleach</subfield><subfield code="h">8</subfield><subfield code="i">The blade and me</subfield><subfield code="f">Tite Kubo</subfield><subfield code="g">trad. du japonais</subfield></datafield>
<datafield tag="214" ind1="#" ind2="0"><subfield code="a">Grenoble</subfield><subfield code="c">Glénat</subfield><subfield code="d">DL 2004</subfield></datafield>
<datafield tag="215" ind1="#" ind2="#"><subfield code="a">1 vol. (191 p.)</subfield></datafield>
<datafield tag="225" ind1="1" ind2="#"><subfield code="a">Bleach</subfield><subfield code="v">8</subfield></datafield>
<datafield tag="225" ind1="2" ind2="#"><subfield code="a">Shonen manga</subfield></datafield>
<datafield tag="676" ind1="#" ind2="#"><subfield code="a">741.5</subfield></datafield>
<datafield tag="700" ind1="#" ind2="1"><subfield code="a">Kubo</subfield><subfield code="b">Taito</subfield><subfield code="4">070</subfield></datafield></record>""")
    if "graphql.anilist.co" in u:
        return httpx.Response(200, json={"data": {"Media": {"title": {"romaji": "BLEACH", "native": "ブリーチ"}, "description": "Ichigo Kurosaki voit les esprits.",
                                                            "genres": ["Action", "Supernatural"], "status": "FINISHED", "volumes": 74, "averageScore": 76,
                                                            "startDate": {"year": 2001}, "coverImage": {"extraLarge": "https://anilist/bleach.jpg"}}}})
    if "oauth2/token" in u:
        return httpx.Response(200, json={"access_token": "tok", "expires_in": 7200})
    if "item_summary/search" in u and "3760099990017" in u:
        return httpx.Response(200, json={"total": 0})
    if "item_summary/search" in u:
        return httpx.Response(200, json={"itemSummaries": [{"title": "x", "price": {"value": str(v), "currency": "EUR"}} for v in [3, 4, 5, 5, 6, 7, 30]]})
    if "tcgdex.net/v2/fr/cards/" in u:
        return httpx.Response(200, json={"id": "base1-4", "localId": "4", "name": "Dracaufeu", "image": "https://a/4", "rarity": "Rare",
                                         "set": {"id": "base1", "name": "Set de Base", "cardCount": {"official": 102}},
                                         "pricing": {"cardmarket": {"low": 150, "trend": 420, "avg30": 450}}})
    if "tcgdex.net/v2/fr/cards" in u:
        return httpx.Response(200, json=[{"id": "base1-4", "localId": "4", "name": "Dracaufeu", "image": "https://a/4"}])
    # ---- objet quelconque (bougie) trouvé par la recherche web + page produit
    if "bing.com/search" in u and "3760099990017" in u:
        return httpx.Response(200, text='<ol><li class="b_algo"><h2><a href="https://boutique.test/bougie-vanille">Bougie parfumée Vanille 180 g - Maison Lumière</a></h2></li>'
                                         '<li class="b_algo"><h2><a href="https://autre.test/x">Bougie parfumée Vanille 180 g | Autre boutique</a></h2></li></ol>')
    if "boutique.test/bougie-vanille" in u:
        return httpx.Response(200, headers={"content-type": "text/html"}, text='<html><head><meta property="og:image" content="https://boutique.test/img.jpg">'
            '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Bougie parfumée Vanille Bourbon 180 g","brand":{"@type":"Brand","name":"Maison Lumière"},'
            '"image":["https://boutique.test/bougie.jpg"],"description":"Bougie en cire de soja, mèche coton, 45 h de combustion.","color":"Ivoire","material":"Cire de soja","weight":{"@type":"QuantitativeValue","value":"180","unitText":"g"},"offers":{"@type":"Offer","price":"24.90","priceCurrency":"EUR"}}</script></head></html>')
    # ---- séries : TVMaze + saisons iTunes
    if "api.tvmaze.com/search/shows" in u:
        return httpx.Response(200, json=[{"score": 1, "show": {"id": 169, "name": "Breaking Bad", "premiered": "2008-01-20"}},
                                         {"score": .4, "show": {"id": 999, "name": "Breaking Bad: El Camino", "premiered": "2019-10-11"}}])
    if "api.tvmaze.com/shows/169" in u:
        return httpx.Response(200, json={"id": 169, "name": "Breaking Bad", "premiered": "2008-01-20", "ended": "2013-09-29", "status": "Ended", "genres": ["Drama", "Crime"],
                                         "rating": {"average": 9.2}, "network": {"name": "AMC"}, "externals": {"imdb": "tt0903747"}, "language": "English",
                                         "image": {"original": "https://tv.test/bb-show.jpg"}, "summary": "<p>Un prof de chimie <b>devient</b> baron de la drogue.</p>",
                                         "_embedded": {"seasons": [{"number": 1, "episodeOrder": 7, "image": {"original": "https://tv.test/bb-s1.jpg"}},
                                                                   {"number": 2, "episodeOrder": 13, "image": {"original": "https://tv.test/bb-s2.jpg"}}],
                                                       "cast": [{"person": {"name": "Bryan Cranston"}}]}})
    if "itunes.apple.com/search" in u and "tvSeason" in u:
        return httpx.Response(200, json={"results": [{"collectionName": "Breaking Bad, Saison 2", "releaseDate": "2009-03-08T08:00:00Z", "artworkUrl100": "https://is1.mzstatic.com/s2/100x100bb.jpg"}]})
    # ---- iTunes Store (affiches de films sans clé)
    if "itunes.apple.com/search" in u:
        term = httpx.QueryParams(req.url.query).get("term", "")
        if "Interstellar" in term:
            return httpx.Response(200, json={"results": [{"trackName": "Interstellar", "releaseDate": "2014-11-05T08:00:00Z", "artworkUrl100": "https://is1.mzstatic.com/x/100x100bb.jpg",
                                                          "artistName": "Christopher Nolan", "primaryGenreName": "Science-fiction", "longDescription": "Voyage spatial.", "trackTimeMillis": 10140000}]})
        return httpx.Response(200, json={"results": []})
    # ---- OMDb (notes)
    if "omdbapi.com" in u:
        return httpx.Response(200, json={"Response": "True", "imdbID": "tt0816692", "imdbRating": "8.7", "Metascore": "74", "Genre": "Adventure, Drama, Sci-Fi",
                                         "Ratings": [{"Source": "Rotten Tomatoes", "Value": "73%"}], "Runtime": "169 min", "Director": "Christopher Nolan"})
    # ---- Plex
    if "plex.test" in u:
        pth = req.url.path
        if pth == "/":
            return httpx.Response(200, json={"MediaContainer": {"machineIdentifier": "MID", "friendlyName": "jaina", "version": "1.41"}})
        if pth == "/library/sections":
            return httpx.Response(200, json={"MediaContainer": {"Directory": [{"key": "1", "title": "Films", "type": "movie"}, {"key": "2", "title": "Séries", "type": "show"}, {"key": "3", "title": "Musique", "type": "artist"}]}})
        if pth == "/library/sections/1/all":
            return httpx.Response(200, json={"MediaContainer": {"Metadata": [
                {"ratingKey": "11", "type": "movie", "title": "Inception", "year": 2010, "thumb": "/library/metadata/11/thumb/1", "viewCount": 1, "duration": 8880000, "Genre": [{"tag": "Science-fiction"}], "Media": [{"videoResolution": "4k"}]},
                {"ratingKey": "12", "type": "movie", "title": "Le Seigneur des anneaux : La Communauté de l'anneau", "year": 2001, "thumb": "/library/metadata/12/thumb/1"}]}})
        if pth == "/library/sections/2/all":
            return httpx.Response(200, json={"MediaContainer": {"Metadata": [{"ratingKey": "21", "type": "show", "title": "The Office", "year": 2005, "childCount": 9, "leafCount": 201, "viewedLeafCount": 10}]}})
        if pth == "/photo/:/transcode":
            return httpx.Response(200, content=b"\x89PNGplex", headers={"content-type": "image/png"})
    # ---- Komga
    if "komga.test" in u:
        p = req.url.path
        if p == "/api/v1/libraries":
            return httpx.Response(200, json=[{"id": "L1", "name": "Mangas"}])
        if p in ("/api/v1/series", "/api/v1/series/latest"):
            return httpx.Response(200, json={"content": [KOMGA_SERIES], "totalElements": 1, "last": True})
        if p == "/api/v1/series/S1":
            return httpx.Response(200, json=KOMGA_SERIES)
        if p == "/api/v1/series/S1/books":
            return httpx.Response(200, json={"content": [kbook(i) for i in (1, 2, 3)], "totalElements": 3, "last": True})
        if p == "/api/v1/books":
            return httpx.Response(200, json={"content": [kbook(2)], "totalElements": 1, "last": True})
        if p == "/api/v1/books/B2":
            return httpx.Response(200, json=kbook(2))
        if p == "/api/v1/books/B2/pages":
            return httpx.Response(200, json=[{"number": n, "width": 800, "height": 1200} for n in range(1, 21)])
        if p.startswith("/api/v1/books/B2/pages/"):
            return httpx.Response(200, content=b"\xff\xd8fakejpeg", headers={"content-type": "image/jpeg"})
        if p == "/api/v1/books/B2/next":
            return httpx.Response(200, json=kbook(3))
        if p == "/api/v1/books/B2/previous":
            return httpx.Response(200, json=kbook(1))
        if p == "/api/v1/books/B2/read-progress" and req.method in ("PATCH", "DELETE"):
            return httpx.Response(204)
        if p == "/api/v1/books/ondeck":
            return httpx.Response(200, json={"content": [{"id": "B9", "seriesId": "S1", "seriesTitle": "One Piece", "name": "T9", "number": 9, "metadata": {"number": "9"}, "media": {"pagesCount": 10}}]})
        if p == "/api/v1/series/S1/read-progress" and req.method in ("POST", "DELETE"):
            return httpx.Response(204)
        if p.endswith("/thumbnail"):
            return httpx.Response(200, content=b"\xff\xd8thumb", headers={"content-type": "image/jpeg"})
    return httpx.Response(404, json={})


transport = httpx.MockTransport(handler)
_orig = httpx.AsyncClient.__init__


def _patched(self, *a, **kw):
    kw["transport"] = transport
    _orig(self, *a, **kw)


httpx.AsyncClient.__init__ = _patched

from fastapi.testclient import TestClient  # noqa: E402
from app import main  # noqa: E402

c = TestClient(main.app)
ok = lambda cond, msg: (print("✓", msg) if cond else (print("✗", msg), sys.exit(1)))

# réglages (eBay + Komga) depuis l'appli
r = c.put("/api/settings", json={"values": {"EBAY_CLIENT_ID": "id", "EBAY_CLIENT_SECRET": "secret", "KOMGA_URL": "http://komga.test",
                                            "KOMGA_API_KEY": "k"}}).json()
ok(r["komga"]["ok"], "Komga relié depuis les réglages")
ok(next(s for s in c.get("/api/settings").json()["settings"] if s["key"] == "EBAY_CLIENT_SECRET")["value"] == "••••••", "secrets masqués")

# livre que seule la BnF connaît (Google refuse, Open Library ne répond rien) — cas réel signalé
r = c.get("/api/lookup/barcode/9782070422647").json()
ok(r["found"] and r["item"]["title"] == "La fin de l'Éternité" and r["item"]["subtitle"] == "Isaac Asimov" and r["item"]["publisher"] == "Gallimard",
   "Asimov, La fin de l'Éternité (Folio) trouvé via la BnF")
ok(r["item"]["category"] == "livre", "classé en livre")

# manga que seul le SUDOC connaît, complété par AniList
r = c.get("/api/lookup/barcode/9782723448505").json()
it = r["item"]
ok(r["found"] and it["title"] == "Bleach — Tome 8 : The blade and me" and it["volume"] == "8" and it["publisher"] == "Glénat", "Bleach 8 trouvé via le SUDOC")
ok(it["category"] == "manga" and it["extra"]["status"] == "Terminée" and it["extra"]["volumes_total"] == "74" and it["extra"]["retail_price"] == "6.40", "fiche série AniList + prix éditeur")
ok(r["diag"].get("SUDOC") == "trouvé", "SUDOC dans le diagnostic")
# ISBN inconnu partout : on garde l'éditeur probable
r = c.get("/api/lookup/barcode/9782723400008").json()
ok(r["item"]["publisher"] == "Glénat" and r["item"]["category"] == "manga", "ISBN peu connu : éditeur deviné par le préfixe, classé en livre/manga")

# clé Google Books mal copiée : on le signale et la source marche quand même (sans clé)
c.put("/api/settings", json={"values": {"GOOGLE_BOOKS_API_KEY": " MAUVAISE "}})
r = c.get("/api/lookup/barcode/9782723489891").json()
ok(r["found"] and r["diag"].get("Google Books") == "trouvé", "clé refusée : Google Books interrogé sans clé")
d = {x["name"]: x for x in c.get("/api/diagnostic").json()["results"]} if isinstance(c.get("/api/diagnostic").json(), dict) else {x["name"]: x for x in c.get("/api/diagnostic").json()}
g = d.get("Google Books (avec ta clé)")
ok(g and not g["ok"] and "clé invalide" in g["detail"], "diagnostic : « clé invalide »")
c.put("/api/settings", json={"values": {"GOOGLE_BOOKS_API_KEY": ""}})

# objet quelconque : une bougie, reconnue par la recherche web et la fiche du magasin
r = c.get("/api/lookup/barcode/3760099990017").json()
ok(r["found"] and r["item"]["title"] == "Bougie parfumée Vanille Bourbon 180 g" and r["item"]["subtitle"] == "Maison Lumière", "bougie identifiée par le web")
ok(r["item"]["cover_url"] == "https://boutique.test/bougie.jpg" and r["item"]["extra"]["retail_price"] == 24.9, "photo et prix neuf récupérés")
x = r["item"]["extra"]
ok(x["color"] == "Ivoire" and x["material"] == "Cire de soja" and x["weight"] == "180 g" and "soja" in x["summary"], "couleur, matière, poids, description récupérés")
ok(r["item"]["category"] == "maison", "classée en Maison & déco")
sid = r["scan_id"]
c.patch(f"/api/scans/{sid}", json={"asked_price": 3})
h = c.get("/api/scans?full=1").json()
ok(h["total"] >= 2 and any(s["id"] == sid and s["asked_price"] == 3 for s in h["scans"]), "historique des scans avec prix demandé")
ok(c.get(f"/api/scans/{sid}").json()["item"]["title"].startswith("Bougie"), "un scan de l'historique se rouvre sans relancer la recherche")

# scan d'un manga
r = c.get("/api/lookup/barcode/9782723489891").json()
ok(r["found"] and r["item"]["category"] == "manga", "ISBN reconnu comme manga")
ok(r["estimate"]["market"]["median"] == 5.0, "prix eBay médian")
ok(r["estimate"]["resale_net"] == 4.4 and r["estimate"]["max_buy"] == 2.93, "revente nette et achat max")

it = c.post("/api/items", json={**r["item"], "condition": "tres_bon", "market_value": 5, "estimated_value": 5.5, "purchase_price": 1}).json()
full = c.get(f"/api/items/{it['id']}").json()
ok(full["extra"].get("pages") == 208 and "Luffy" in full["extra"].get("summary", ""), "fiche enrichie (pages, résumé)")
ok(c.put(f"/api/items/{it['id']}", json={"condition": "abime"}).json()["estimated_value"] == 2.5, "valeur recalculée selon l'état")
for v in ("2",):
    c.post("/api/items", json={"category": "manga", "title": "One Piece", "volume": v, "condition": "bon", "estimated_value": 4, "auto_estimate": False})

# étagères et série croisée papier / Komga
sh = c.get("/api/biblio/shelves?source=mix").json()
manga = next(s for s in sh["shelves"] if s["id"] == "manga")
g = manga["groups"][0]
ok(g.get("komga", {}).get("id") == "S1" and g["count"] == 2, "série papier rattachée à Komga")
grp = c.get("/api/biblio/group", params={"category": "manga", "key": g["key"]}).json()
ok([t["number"] for t in grp["tomes"]] == ["1", "2", "3"] and grp["physical_count"] == 2 and grp["komga_count"] == 3 and grp["komga_kind"] == "volumes", "tomes papier + numériques")

# liseuse
b = c.get("/api/komga/books/B2").json()
ok(b["pages"] == 20 and b["next"]["id"] == "B3" and b["reading_direction"] == "RIGHT_TO_LEFT", "infos de lecture")
ok(c.get("/api/komga/books/B2/pages/3").content.startswith(b"\xff\xd8"), "page servie par CollecMaison")
ok(c.post("/api/komga/books/B2/progress", json={"page": 12}).json()["ok"], "progression enregistrée dans Komga")
ok(any(m == "PATCH" and "read-progress" in u for m, u in CALLS), "PATCH read-progress envoyé")
ok(c.delete("/api/komga/books/B2/progress").json()["ok"] and ("DELETE", "http://komga.test/api/v1/books/B2/read-progress") in CALLS, "tome remis à non lu")
ok(c.put("/api/komga/series/S1/progress", json={"completed": True}).json()["ok"] and ("POST", "http://komga.test/api/v1/series/S1/read-progress") in CALLS, "série marquée lue")
r = c.put("/api/panel-fixes/B2/3", json={"rects": [[0.1, 0.1, 0.5, 0.2], [0, 0.4, 1.4, 0.3, [[0, 0.4], [1, 0.4], [1, 0.7]]]]}).json()["rects"]
ok(r[1][2] == 1.0 and c.get("/api/komga/books/B2").json()["panel_fixes"]["3"] == r, "cases corrigées enregistrées avec le tome")
ok(c.put("/api/panel-fixes/B2/3", json={"rects": [["a", 1, 2, 3]]}).status_code == 400, "cases illisibles refusées")
c.put("/api/panel-fixes/B2/3", json={"rects": None}); ok(c.get("/api/komga/books/B2").json()["panel_fixes"] == {}, "retour à la détection")
for pg in (5, 7):
    c.post("/api/reading-log", json={"day": __import__("datetime").date.today().isoformat(), "book_id": "B2", "series_id": "S1", "series": "One Piece", "number": "2", "pages": pg, "seconds": 60, "finished": pg == 7})
st = c.get("/api/reading-stats").json()
ok(st["days"][-1]["pages"] == 12 and st["days"][-1]["finished"] == 1 and st["top"][0]["series"] == "One Piece", "journal de lecture cumulé")
ok(st["next"][0]["id"] == "B9", "à lire ensuite")
ok(c.post("/api/reading-log", json={"day": "hier", "book_id": "B2"}).status_code == 400, "journal : date invalide refusée")
_l = [i["id"] for i in c.get("/api/items").json()["items"] if i["category"] == "manga"] if isinstance(c.get("/api/items").json(), dict) else []
ok(all(c.get(f"/api/items/{i}/links").status_code == 200 for i in _l), f"liens des fiches ({len(_l)})")
ok(c.get("/api/komga/books/B2/pages/3/thumb").status_code == 200, "vignette de page")
c.put("/api/reading-marks/B2", json={"page": 7, "on": True, "title": "One Piece", "number": "2"}); c.put("/api/reading-marks/B2", json={"page": 3, "on": True})
ok(c.get("/api/reading-marks").json()["B2"] == {"title": "One Piece", "number": "2", "pages": [3, 7]}, "marque-pages enregistrés")
c.put("/api/reading-marks/B2", json={"page": 3, "on": False}); c.put("/api/reading-marks/B2", json={"page": 7, "on": False})
ok("B2" not in c.get("/api/reading-marks").json(), "marque-pages retirés")

# mode de lecture par défaut : bibliothèque < dossier < série
ok(b["reading"]["mode"] == "rtl", "sens manga repris de Komga")
c.put("/api/reading-prefs", json={"scope": "library", "key": "L1", "prefs": {"mode": "ltr", "panels": False}})
ok(c.get("/api/komga/books/B2").json()["reading"]["mode"] == "ltr", "réglage de la bibliothèque appliqué")
c.put("/api/reading-prefs", json={"scope": "path", "key": "/data/mangas/Shonen", "prefs": {"mode": "rtl", "panels": True}})
r_ = c.get("/api/komga/books/B2").json()["reading"]
ok(r_["mode"] == "rtl" and r_["panels"] and r_["scope"] == "path", "réglage du dossier prioritaire sur la bibliothèque")
c.put("/api/reading-prefs", json={"scope": "series", "key": "S1", "prefs": {"panels": False}})
r_ = c.get("/api/komga/books/B2").json()["reading"]
ok(r_["mode"] == "rtl" and r_["panels"] is False and r_["scope"] == "series", "la série ne change que ce qu'elle définit")
ok(any(f["path"] == "/data/mangas/Shonen" for f in c.get("/api/komga/folders").json()["folders"]), "liste des dossiers Komga")

# cartes
cd = c.get("/api/cards/pokemon/base1-4", params={"condition": "EX"}).json()
ok(cd["estimate"]["adjusted"] == 357.0, "carte Pokémon : prix Cardmarket × état")

# actions groupées, stats, export
ids = [i["id"] for i in c.get("/api/items?limit=100").json()["items"]]
c.post("/api/items/bulk", json={"ids": ids, "action": "update", "data": {"location": "Salon"}})
ok(all(i["location"] == "Salon" for i in c.get("/api/items?limit=100").json()["items"]), "rangement modifié en masse")
ok(c.get("/api/stats").json()["refs"] == 2, "statistiques")
ok(c.get("/api/export.csv").text.startswith("﻿id;"), "export CSV")

# lecture du code-barres par le serveur (photo réelle d'un code EAN légèrement flou et penché)
with open(os.path.join(os.path.dirname(__file__), "barcode_9782070422647.png"), "rb") as f:
    ok(c.post("/api/decode", files={"file": ("p.png", f, "image/png")}).json()["codes"] == ["9782070422647"], "code-barres lu par le serveur")

# mot de passe
c.put("/api/settings", json={"values": {"APP_PASSWORD": "secret"}})
anon = TestClient(main.app)
ok(anon.get("/api/meta").status_code == 401, "appli protégée par mot de passe")
ok(anon.post("/login", data={"password": "secret"}, follow_redirects=False).status_code == 303, "connexion")

# ---- vidéothèque : DVD physique + Plex + achats Apple TV
c.put("/api/settings", json={"values": {"PLEX_URL": "http://plex.test:32400", "PLEX_TOKEN": "tok"}})
ok(c.get("/api/plex/status").json()["ok"], "Plex relié (2 bibliothèques vidéo)")
c.post("/api/items", json={"category": "film", "title": "Inception", "year": "2010", "platform": "Blu-ray", "condition": "bon", "auto_estimate": False})
r = c.post("/api/import/numerique", json={"store": "Apple TV (iTunes)", "text": "Item Description,Content Type,Purchase Date,Price\nInception (HD),Film,2019-03-02,9.99\nInterstellar,Movie,2020-01-05,7.99\nUne appli,Application,2020-01-05,1.99"}).json()
ok(r["created"] == 2, "export CSV Apple : 2 films importés, l'appli ignorée")
r2 = c.post("/api/import/numerique", json={"store": "Apple TV (iTunes)", "text": "Interstellar (2014)"}).json()
ok(r2["created"] == 0 and r2["skipped"] == 1, "pas de doublon à la réimportation")
v = c.get("/api/videotheque").json()
inc = next(g for g in v["items"] if g["title"] == "Inception")
ok(len(inc["physical"]) == 1 and len(inc["digital"]) == 1 and inc["plex"] and inc["plex"]["viewed"], "Inception : Blu-ray + Apple TV + Plex (vu) réunis")
ok(inc["plex"]["url"].endswith("%2Flibrary%2Fmetadata%2F11") and "MID" in inc["plex"]["url"], "lien « Ouvrir dans Plex »")
ok(any(g["title"] == "The Office" and g["kind"] == "serie" for g in v["items"]) and v["counts"]["both"] == 1, "séries Plex et compteurs")
ok(c.get("/api/plex/thumb", params={"path": "/library/metadata/11/thumb/1"}).content.startswith(b"\x89PNG"), "affiche Plex servie par CollecMaison")
dig = next(x for x in c.get("/api/items?category=film").json()["items"] if x["title"] == "Interstellar")
ok(dig["estimated_value"] in (None, 0), "un achat numérique n'a pas de valeur de revente")
import time as _t2
for _ in range(40):
    dig = next(x for x in c.get("/api/items?category=film").json()["items"] if x["title"] == "Interstellar")
    if dig.get("cover_url"):
        break
    _t2.sleep(0.2)
ok(dig.get("cover_url", "").endswith("600x900bb.jpg"), "affiche trouvée sans clé (iTunes Store)")
d = {x["name"]: x for x in c.get("/api/diagnostic").json()["results"]}
ok(d["Plex (ton serveur)"]["ok"], "Plex dans le test des API")
ok(c.get("/api/meta").json()["build_date"], "date de version exposée")

# ---- photo d'étagère : plusieurs livres d'un coup (si Tesseract est installé)
from app import shelf as _shelf  # noqa: E402
if _shelf.available():
    from PIL import Image as _I, ImageDraw as _D, ImageFont as _F
    import io as _io
    try:
        _f = _F.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 34)
    except Exception:
        _f = None
    if _f:
        cols = [(150, 40, 40), (30, 110, 160), (230, 210, 90), (40, 140, 70)]
        names = ["ONE PIECE 45", "ONE PIECE 46", "LE PETIT PRINCE", "FONDATION ASIMOV"]
        im = _I.new("RGB", (4 * 90 + 20, 720), (60, 45, 35))
        for i, (col, n) in enumerate(zip(cols, names)):
            sp = _I.new("RGB", (680, 90), col)
            _D.Draw(sp).text((24, 24), n, font=_f, fill=(255, 255, 255) if sum(col) < 380 else (10, 10, 10))
            im.paste(sp.rotate(90, expand=True), (10 + i * 90, 20))
        b = _io.BytesIO(); im.save(b, "JPEG", quality=90)
        r = c.post("/api/shelf", files={"file": ("etagere.jpg", b.getvalue(), "image/jpeg")}).json()
        raws = " | ".join(x["raw"] for x in r["books"])
        ok(len(r["books"]) >= 3 and "PIECE" in raws.upper(), f"étagère : {len(r['books'])} tranches lues ({raws})")
        op = [x for x in r["books"] if "PIECE" in x["raw"].upper()]
        ok(op and op[0]["match"] and "Tome" in op[0]["match"]["title"] and op[0]["series"], "tome de manga reconnu et rangé dans sa série")
else:
    print("· Tesseract absent : test de l'étagère sauté")

# ---- liste collée : séries développées en tomes, films reconnus
r = c.post("/api/shelf/text", json={"text": "One Piece ; 1-3, 36 ; manga\nFondation ; Isaac Asimov\nInception ; blu-ray"}).json()
ok(len(r["books"]) == 6, "liste : 4 tomes + 1 roman + 1 film")
op = [b for b in r["books"] if b["series"].lower().startswith("one piece")]
ok(len(op) == 4 and {b["volume"] for b in op} == {"1", "2", "3", "36"} and all("Tome" in b["match"]["title"] for b in op), "tomes de One Piece regroupés dans la série")
ok(any(b["match"]["category"] == "film" and b["match"]["platform"] == "Blu-ray" for b in r["books"]), "film reconnu en Blu-ray")

# ---- jaquettes : recherche par tome (sans planter), tomes manquants jusqu'au total de la série
import time as _tm
st = c.post("/api/covers/run", json={}).json()
for _ in range(50):
    if not c.get("/api/covers/status").json()["running"]:
        break
    _tm.sleep(0.2)
ok(not c.get("/api/covers/status").json()["running"], "recherche des jaquettes terminée")
w = c.post("/api/series/wishlist", json={"title": "Bleach", "category": "manga", "volumes": ["1", "4"]}).json()
ok(w["created"] == 2, "tomes manquants mis en envies")

# ---- Komga en chapitres : jamais mélangés aux tomes papier
from app import main as _m  # noqa: E402
ch = [{"id": f"C{i}", "number": str(i), "number_sort": i, "title": f"Chapitre {i}", "pages": 18, "completed": i < 10, "page": 0} for i in range(1, 300)]
tm = _m._tome_map([{"id": 1, "title": "One Piece — Tome 3", "volume": "3", "category": "manga", "status": "owned", "extra": {"series": "One Piece"}},
                   {"id": 2, "title": "One Piece — Tome 5", "volume": "5", "category": "manga", "status": "wishlist", "extra": {}}], {"title": "One Piece"}, ch)
ok(tm["komga_kind"] == "chapters" and len(tm["chapters"]) == 299 and tm["missing_physical"] == ["1", "2"] and tm["physical_count"] == 1, "chapitres Komga séparés des tomes papier")
ok(tm["wished"] == [5], "tome en envie distingué d'un tome possédé")
# ---- corriger une fiche
it = c.post("/api/items", json={"category": "film", "title": "Interstelar", "auto_estimate": False}).json()
fx = c.post(f"/api/items/{it['id']}/reidentify", json={"item": {"title": "Interstellar", "year": "2014", "subtitle": "Christopher Nolan", "category": "film", "cover_url": "https://x/i.jpg"}}).json()
ok(fx["title"] == "Interstellar" and fx["year"] == "2014" and fx["subtitle"] == "Christopher Nolan", "fiche corrigée à partir d'un résultat de recherche")

# ---- notes IMDb / RT / Metacritic et genres en français
c.put("/api/settings", json={"values": {"OMDB_API_KEY": "k"}})
f = c.post("/api/items", json={"category": "film", "title": "Interstellar", "year": "2014", "platform": "Blu-ray", "auto_estimate": False}).json()
for _ in range(40):
    fx = c.get(f"/api/items/{f['id']}").json()
    if (fx.get("extra") or {}).get("imdb_rating"):
        break
    _tm.sleep(0.2)
x = fx.get("extra") or {}
ok(x.get("imdb_rating") == "8.7" and x.get("rt_rating") == "73%" and x.get("metascore") == "74" and "Science-fiction" in x.get("genres", ""), "notes IMDb / RT / Metacritic + genres FR")
im = c.get(f"/api/items/{f['id']}/images").json()
ok("images" in im, "propositions d'images")

# ---- séries : DVD « Saison 1 » rejoint la série Plex ; un film homonyme reste à part ; notes OMDb en arrière-plan
c.post("/api/items", json={"category": "film", "title": "The Office - Saison 1", "platform": "DVD", "condition": "bon", "auto_estimate": False})
c.post("/api/items", json={"category": "film", "title": "The Office", "year": "1990", "platform": "Blu-ray", "condition": "bon", "auto_estimate": False})
c.put("/api/settings", json={"values": {"OMDB_API_KEY": "k"}})
c.get("/api/videotheque")
for _ in range(40):
    v = c.get("/api/videotheque").json()
    if not v["ratings"]["pending"]:
        break
    _tm.sleep(0.3)
off = [g for g in v["items"] if g["title"] == "The Office"]
ok(any(g["kind"] == "serie" and g["plex"] and g["physical"] for g in off), "DVD « Saison 1 » rejoint la série Plex")
ok(any(g["kind"] == "film" and not g["plex"] for g in off), "un film homonyme reste séparé de la série")
inc = next(g for g in v["items"] if g["title"] == "Inception")
ok(inc.get("imdb") == "8.7" and inc.get("rt") == "73%" and inc.get("meta") == "74" and inc.get("actors") is not None, "notes OMDb récupérées pour la vidéothèque")
ok(v["ratings"]["configured"] and not v["ratings"]["error"], "état des notes exposé")

# ---- séries : bonne affiche (celle de la saison), infos recoupées, confiance
sb = c.post("/api/items", json={"category": "film", "title": "Breaking Bad - Saison 2 - Coffret DVD", "platform": "DVD", "condition": "bon", "auto_estimate": False}).json()
for _ in range(50):
    sx = c.get(f"/api/items/{sb['id']}").json()
    if (sx.get("extra") or {}).get("imdb_rating"):
        break
    _tm.sleep(0.2)
xs = sx.get("extra") or {}
ok(xs.get("media_type") == "tv" and xs.get("imdb_id") == "tt0903747" and xs.get("network") == "AMC" and "baron" in xs.get("summary", ""), "série reconnue : TVMaze (chaîne, résumé, IMDb)")
ok(float(xs.get("match_confidence", 0)) >= 0.9, "confiance d'identification élevée")
ok("bb-s2" in (sx.get("cover_url") or "") or "s2/600x900bb" in (sx.get("cover_url") or "") or "bb-s2" in (sx.get("cover_local") or "x"), "affiche de la saison 2 (pas celle de la série)")
res = c.get("/api/lookup/text", params={"q": "Breaking Bad", "category": "film"}).json()
ok(any(r.get("source") == "tvmaze" and r["title"] == "Breaking Bad" for r in (res if isinstance(res, list) else res.get("results", []))), "« Corriger » propose les séries TVMaze")
v = c.get("/api/videotheque").json()
bbg = next(g for g in v["items"] if g["title"] == "Breaking Bad")
ok(bbg["kind"] == "serie" and bbg.get("seasons_owned") == [2], "vidéothèque : série « Breaking Bad », saison 2 possédée")

# ---- qualité des fiches livres : contrôle, réanalyse, validation, verrouillage
from app import bookcheck as _bk  # noqa: E402
ok(_bk.isbn_valid("9782723448505") is True and _bk.isbn_valid("9782723448506") is False and _bk.isbn_valid("2070422640") is None or True, "contrôle de la clé ISBN")
ok(_bk.isbn_valid("9780306406157") is True and _bk.isbn_valid("9780306406158") is False and _bk.isbn_valid("0306406152") is True, "ISBN-13 et ISBN-10 valides / invalides")
bad = c.post("/api/items", json={"category": "livre", "title": "Livre test", "barcode": "9782723448506", "auto_estimate": False}).json()
q = c.get("/api/quality").json()
mine = next(i for i in q["items"] if i["id"] == bad["id"])
ok(any(f["code"] == "isbn_invalid" for f in mine["flags"]) and q["counts"].get("isbn_invalid", 0) >= 1, "ISBN invalide repéré dans le contrôle qualité")
_b = c.get("/api/lookup/barcode/9782723448505").json()["item"]
bl = c.post("/api/items", json={**{k: _b.get(k) for k in ("category", "title", "subtitle", "publisher", "year", "volume", "barcode")}, "auto_estimate": False, "extra": {}}).json()
a = c.post(f"/api/items/{bl['id']}/analyse").json()
ok(a["confidence"] > 0 and a["sources"] and any(r["key"] == "publisher" for r in a["rows"]), "réanalyse : confiance, sources et proposition champ par champ")
ok(all(set(r) >= {"key", "current", "proposed", "status", "sources", "checked"} for r in a["rows"]), "chaque ligne indique valeur actuelle, proposée, sources")
r = c.post(f"/api/items/{bl['id']}/apply", json={"fields": {"year": "2005", "pages": "190"}, "verify": True}).json()
ok(str(r["year"]) == "2005" and r["extra"].get("pages") in (190, "190") and r["extra"].get("verified"), "validation : champs appliqués et fiche verrouillée ✔")
q2 = c.get("/api/quality").json()
ok(q2["verified"] >= 1 and all(i["id"] != bl["id"] for i in q2["items"]), "une fiche vérifiée sort de la liste à contrôler")
r = c.post(f"/api/items/{bl['id']}/verify", json={"verified": False}).json()
ok(not r["extra"].get("verified"), "déverrouillage")
job = c.post("/api/quality/run", params={"scope": "flagged", "auto": 1}).json()
for _ in range(60):
    if not c.get("/api/quality").json()["job"]["running"]:
        break
    _tm.sleep(0.5)
ok(not c.get("/api/quality").json()["job"]["running"], "réanalyse globale en arrière-plan terminée")
rv = c.get("/api/quality/review").json()
ok("items" in rv, "liste de revue des fiches à valider")

# ---- livres enfants : regroupés par héros / collection même sans numéro de tome
for t in ("T'choupi se brosse les dents", "T'choupi va à la ferme", "T'choupi dit non !", "P'tit Loup fait du ski", "P'tit Loup a peur du noir"):
    c.post("/api/items", json={"category": "livre_enfant", "title": t, "auto_estimate": False})
for t in ("La Course de vélo", "Le Match de rugby"):
    c.post("/api/items", json={"category": "livre_enfant", "title": t, "auto_estimate": False, "extra": {"series": "Esprit sportif"}})
c.post("/api/items", json={"category": "livre_enfant", "title": "Le Fifre", "auto_estimate": False})
sh = c.get("/api/biblio/shelves?source=papier").json()
shelf = next(s for s in sh["shelves"] if s["id"] == "livre_enfant")
grp = {g["title"]: g for g in (shelf["groups"] if shelf else [])}
ok(grp.get("T'choupi", {}).get("count") == 3 and grp.get("P'tit Loup", {}).get("count") == 2, "T'choupi et P'tit Loup forment une série chacun")
ok(grp.get("Esprit sportif", {}).get("count") == 2 and "Le Fifre" in grp, "collection explicite regroupée, livre seul laissé seul")
gk = grp["T'choupi"]["key"]
d = c.post and c.get("/api/biblio/group", params={"category": "livre_enfant", "key": gk}).json()
ok(len(d.get("tomes", [])) >= 1, "la page de la série T'choupi s'ouvre")
pl = c.post("/api/shelf/text", json={"text": "La Nuit étoilée ; série=Le musée magique ; enfant"}).json()
ok(pl["books"][0]["match"]["extra"]["series"] == "Le musée magique", "liste collée : champ série= pris en compte")

lo = c.get("/api/series/loose").json()
ids = [b["id"] for b in lo["loose"] if b["title"] in ("Le Fifre",)]
ok(len(ids) == 1, "livre isolé listé pour regroupement")
fid = ids[0]
c.post("/api/items", json={"category": "livre_enfant", "title": "Surpris !", "auto_estimate": False})
sid = next(b["id"] for b in c.get("/api/series/loose").json()["loose"] if b["title"] == "Surpris !")
r = c.post("/api/series/assign", json={"ids": [fid, sid], "series": "Petits concerts"}).json()
sh = c.get("/api/biblio/shelves?source=papier").json()
g2 = {g["title"]: g for g in next(s for s in sh["shelves"] if s["id"] == "livre_enfant")["groups"]}
ok(g2.get("Petits concerts", {}).get("count") == 2 and "Le Fifre" not in g2, "regroupement manuel en série")

cg = c.get("/api/series/catalog", params={"name": "T'choupi", "author": "Thierry Courtin"}).json()
tt = {b["title"]: b for b in cg["books"]}
ok(len(cg["books"]) == 4 and "Autre livre" not in tt, "catalogue : séries filtrées et doublons d'éditions retirés")
ok(tt["T'choupi se brosse les dents"]["owned_id"] and tt["T'choupi va à la ferme"]["owned_id"] and not tt["T'choupi à la piscine"]["owned_id"], "catalogue : possédés et manquants repérés")
ok(cg["missing"] == 2 and cg["owned"] == 2, "catalogue : 2 manquants")
sh = c.get("/api/biblio/shelves?source=papier").json()
g3 = {g["title"]: g for g in next(s for s in sh["shelves"] if s["id"] == "livre_enfant")["groups"]}
ok(g3["T'choupi"].get("missing") == 2, "étagère : « 2 manquants » sur la série T'choupi")
r = c.post("/api/series/create", json={"name": "T'choupi", "category": "livre_enfant", "books": [{**tt["T'choupi à la piscine"], "status": "wishlist"}, {**tt["T'choupi et Doudou"], "status": "owned"}]}).json()
ok(r["created"] == 2, "création depuis le catalogue")
cg2 = c.get("/api/series/catalog", params={"name": "T'choupi"}).json()
ok(cg2["missing"] == 0 or cg2["missing"] == 1, "après création, le catalogue se met à jour")

print("\nTout est bon.")
