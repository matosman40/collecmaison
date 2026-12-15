# CollecMaison

**Toute ta collection au même endroit, avec sa valeur.** Livres, mangas, BD, CD, vinyles, films, jeux vidéo, consoles, LEGO, jeux de société, jouets, cartes Pokémon / Magic / Yu-Gi-Oh… Pour chaque objet : son état, sa complétude, tes photos, le rangement, le prix d'achat, la valeur estimée et le **prix de revente**. Et ta bibliothèque numérique **Komga**, que tu peux **lire directement dans l'appli**.

## Ce qu'il y a dedans

| Onglet | Ce que tu y fais |
|---|---|
| **Bibliothèque** | 3 vues : **Étagères** (tes objets rangés comme sur de vraies étagères, les tomes empilés par série ; touche un livre et il sort de l'étagère pour montrer sa fiche), **Galerie** (toutes les couvertures) et **Tableau** (toutes les colonnes, tri, colonnes au choix, totaux, sélection multiple pour changer le statut ou le rangement, actualiser les prix, compléter les fiches, exporter). 3 sources : **Papier**, **Mixte** (papier + Komga mélangés) ou **Numérique**. Recherche instantanée et filtres (état, rangement, statut). |
| **Lecture** | Ta bibliothèque Komga : continuer la lecture, ajouts récents, chaque bibliothèque Komga sur son étagère. **Liseuse intégrée** : sens manga (droite → gauche) automatique, mode webtoon, pleine largeur, glisser du doigt, progression synchronisée avec Komga, tome suivant en fin de lecture. |
| **Scanner** | **Code-barres** à la caméra du téléphone, **Titre** (pour ce qui n'a pas de code) ou **Cartes**. Deux modes : *Vérifier un prix* (brocante) et *Ajouter à ma biblio* (avec un *ajout en série* pour cataloguer une étagère entière). Pour chaque objet : **valeur selon l'état**, **revente nette** (frais déduits), **prix d'achat max conseillé**, verdict « bonne affaire » d'après le prix demandé, et alerte si tu l'as déjà. |
| **Envies** | Ce que tu recherches, avec le budget. |
| **Valeur** | Valeur totale et son évolution, plus-value, ventes et bénéfices, répartition par type, objets les plus précieux, export Excel, sauvegarde et restauration. |
| **⚙ Réglages** | Les clés gratuites (eBay, Discogs, TMDB…), Komga, le mot de passe, les frais de revente et la marge visée. Tout se règle dans l'appli. |

**Fiches par type d'objet** : chaque type a ses propres champs. Exemples : tome, éditeur, pages et format pour un livre ; artiste, label, pressage et titres pour un vinyle ; plateforme, région et complétude pour un jeu vidéo ; n° de set, pièces et minifigs pour un LEGO ; joueurs, durée et âge pour un jeu de société ; extension, numéro, finition et gradation pour une carte. Les **résumés, genres, pages, titres, durées et grandes images** sont récupérés automatiquement.

## Installation dans CasaOS

1. CasaOS → **App Store** → **Installer une application personnalisée** (icône ＋ en haut à droite) → **Importer** → colle le contenu de [`docker-compose.yml`](docker-compose.yml) → **Installer**.
2. Ouvre l'appli : **http://IP-DU-SERVEUR:8095**.
3. Roue dentée **⚙ Réglages** : mets un mot de passe, relie Komga, ajoute tes clés gratuites.

Les données (base, photos, couvertures) sont dans `/DATA/AppData/collecmaison` : c'est ce dossier qu'il faut sauvegarder.

**Mises à jour** : chaque modification poussée sur GitHub construit une nouvelle image (`ghcr.io/matosman40/collecmaison:latest`, amd64 et arm64). Dans CasaOS, ouvre les paramètres de l'appli et clique sur **Mettre à jour**.

> Si CasaOS n'arrive pas à télécharger l'image, va sur GitHub → ton profil → **Packages** → `collecmaison` → **Package settings** → *Change visibility* → **Public**.

## Accès depuis le téléphone, partout (Cloudflare gratuit, sans domaine)

Le `docker-compose.yml` installe **deux conteneurs** : CollecMaison et `collecmaison-tunnel`. Ce dernier ouvre un tunnel Cloudflare **gratuit, sans compte, sans domaine et sans port à ouvrir sur la box** (comme le quiz de CinéMaison).

1. Ouvre CollecMaison chez toi (`http://IP-DU-SERVEUR:8095`) et touche l'icône **📱** en haut, ou va dans **⚙ Réglages**.
2. L'appli affiche son adresse publique, du type `https://mots-au-hasard.trycloudflare.com`, avec un **QR code**.
3. Scanne-le avec le téléphone, puis **« Ajouter à l'écran d'accueil »**. La caméra fonctionne, car l'adresse est en https.

**À savoir** : cette adresse gratuite change quand le serveur ou le conteneur redémarre (mise à jour, coupure…). Reviens alors sur 📱 pour avoir la nouvelle. Pour une adresse fixe, il faut un nom de domaine (quelques euros par an) relié à Cloudflare : mets-la dans ⚙ Réglages → « Adresse fixe ».

**Sécurité** : avec ce lien, l'appli est accessible depuis Internet. Mets un **mot de passe** dans ⚙ Réglages.

**Komga** n'a pas besoin d'être ouvert sur Internet : la lecture passe par CollecMaison. Dans les réglages, `Adresse de Komga` = l'adresse locale (ex : `http://192.168.1.20:25600`) et une **clé API Komga** (Komga → Mon compte → Clés API).

## Les prix : d'où ils viennent

| Objet | Fiche | Prix |
|---|---|---|
| Livres, mangas, BD | Open Library, Google Books | eBay |
| CD, vinyles | MusicBrainz, Discogs | Discogs (prix du marketplace, suggestion selon l'état) + eBay |
| Films | TMDB (affiche, résumé, durée, réalisateur) | eBay |
| Jeux vidéo, consoles, jouets | UPCitemdb, Open Products Facts, eBay | eBay |
| LEGO | Rebrickable (nom, année, pièces, minifigs, image) | eBay |
| Jeux de société | BoardGameGeek (joueurs, durée, âge, auteurs) | eBay |
| Cartes Pokémon (noms FR), Magic, Yu-Gi-Oh! | TCGdex, Scryfall, YGOPRODeck | Cardmarket |

- **Valeur** = prix du marché × coefficient d'état (ex. : « Très bon » ×1,1, « Abîmé » ×0,5, carte « Excellent » ×0,85, jeu « loose » ×0,55).
- **Revente nette** = valeur − frais (12 % par défaut, réglable).
- **Achat max** = revente nette ÷ (1 + marge visée, 50 % par défaut).
- Les prix eBay sont ceux des **annonces en cours** : eBay réserve l'accès aux ventes conclues à ses partenaires. Leboncoin et Vinted n'ont pas d'accès public. Chaque fiche a donc des boutons qui ouvrent directement **les ventes réussies eBay, Leboncoin, Vinted, Cardmarket, Discogs, BrickLink, Momox…** filtrées sur l'objet.
- Les valeurs sont réactualisées automatiquement chaque semaine.

### Clés gratuites (à coller dans ⚙ Réglages)
- **eBay** (la plus utile) : developer.ebay.com → *Application Keys* → jeu de clés **Production** → *App ID* et *Cert ID*. Pour la notification « Marketplace account deletion », choisis l'exemption (tu ne stockes aucune donnée d'utilisateurs eBay).
- **Discogs** : discogs.com/settings/developers → *Générer un jeton*. Remplis aussi tes « paramètres vendeur » pour avoir les prix selon l'état.
- **TMDB** : themoviedb.org/settings/api.
- **Rebrickable** : rebrickable.com/api.
- **BoardGameGeek** : boardgamegeek.com/applications.

## Développement

```bash
pip install -r requirements.txt
DATA_DIR=./data uvicorn app.main:app --reload --port 8095
python tests/test_e2e.py     # test complet, sans Internet (toutes les sources sont simulées)
```

Backend FastAPI + SQLite (`app/`), interface en modules JavaScript sans compilation (`app/static/js/`), polices Inter et Fraunces embarquées.


## Vidéothèque (DVD / Blu-ray, Plex, achats en ligne)
- **Plex** : ⚙ Réglages → Plex → adresse du serveur (ex. `http://192.168.1.156:32400`) + jeton `X-Plex-Token`.
- **Achats Apple TV, Google, Prime…** : onglet Vidéos → « Importer mes achats » (liste collée ou export CSV). Ils n'ont pas de valeur de revente.
- Un même film en Blu-ray, acheté sur Apple TV et présent dans Plex n'apparaît qu'une fois, avec ses trois badges.
