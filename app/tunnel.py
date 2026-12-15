"""Adresse publique de CollecMaison, pour l'ouvrir depuis le téléphone partout.

PUBLIC_URL (réglages) donne une adresse fixe (tunnel nommé avec un domaine). Sinon, TUNNEL_METRICS
désigne le conteneur cloudflared du docker-compose, qui indique l'adresse gratuite tirée à son démarrage
(du type https://mots-au-hasard.trycloudflare.com, sans compte ni domaine).
"""
import os
import re

import httpx

from .config import get as cfg


async def status():
    fixed = (cfg("PUBLIC_URL") or "").strip().rstrip("/")
    if re.fullmatch(r"https?://[\w.:-]+(/.*)?", fixed):
        return {"url": fixed, "kind": "fixed"}
    metrics = os.environ.get("TUNNEL_METRICS", "").strip().rstrip("/")
    if not metrics:
        return {"url": "", "error": "Tunnel non installé : réinstalle l'appli avec le docker-compose.yml du dépôt (il contient le conteneur collecmaison-tunnel)."}
    try:
        async with httpx.AsyncClient(timeout=3) as c:
            host = str((await c.get(metrics + "/quicktunnel")).json().get("hostname", ""))
    except Exception:
        return {"url": "", "error": "Tunnel injoignable : vérifie que le conteneur collecmaison-tunnel tourne."}
    if re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", host):
        return {"url": "https://" + host, "kind": "quick"}
    return {"url": "", "error": "Le tunnel démarre : réessaie dans une minute."}
