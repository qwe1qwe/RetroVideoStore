# 🎬 Retro Video Store

Ein begehbarer (2.5D) Retro-Videothek-Store als Weboberfläche für deine Plex-Bibliothek.
Du meldest dich mit deinem **Plex-Konto** an und stöberst durch Gänge, Regale und
Wandplakate – im Stil einer alten Videothek. Filme und Serien werden automatisch nach
Kategorie einsortiert, Serien bekommen ihren eigenen Raum mit Staffeln, und du kannst
Titel direkt auf deine **Plex-Merkliste** setzen.

## Features

- **Plex-PIN-Login** (OAuth-Flow über app.plex.tv – kein Token in der `.env` nötig)
- **Auto-Discovery** deines Plex-Servers (lokale Verbindung bevorzugt), optional per `PLEX_SERVER_URL` erzwingbar
- **2.5D Store**: Neon-Schild, Teppich, Holzregale, hängende Gang-Schilder, horizontales Scrollen
- **Automatische Einsortierung** nach Genre – jedes Genre ein eigener Gang
- **Serien-Raum** (eigener Tab) mit **Staffeln**-Ansicht pro Serie
- **Bestseller-Endcap** (nach Bewertung) direkt am Eingang
- **Zufallsplakate** an den Wänden – anklickbar und auf die Merkliste setzbar
- **Cover-Großansicht** mit Infos, Bewertung, Genres, Beschreibung
- **Echte Plex-Merkliste**: Hinzufügen/Entfernen schreibt direkt in dein Plex-Konto
- **Gesehen-Status** aus Plex: gesehene Titel sind ausgegraut und tragen einen grünen Haken ✓
- **Suche** über die eigene Bibliothek
- **Skalierung für große Bibliotheken**: Gänge und Regale laden erst beim Heranscrollen,
  Cover-Bilder lazy, Nachladen pro Gang per Button → auch bei zehntausenden Titeln flüssig

## Schnellstart

```bash
cp .env.example .env
# optional .env anpassen (HOST_PORT, PLEX_SERVER_URL)
docker compose up -d --build
```

Dann im Browser: **http://<host>:8080** (bzw. dein `HOST_PORT`), auf *Mit Plex anmelden*
klicken, im Plex-Fenster bestätigen – fertig.

### Fertiges Image statt selbst bauen

GitHub Actions veröffentlicht bei jedem Push auf `main` ein Image. Dafür in der
`compose.yml` den `build:`-Block ersetzen durch:

```yaml
    image: ghcr.io/qwe1qwe/retro-video-store:latest
```

Danach `docker compose pull && docker compose up -d`.

## Konfiguration (`.env`)

| Variable          | Default | Beschreibung |
|-------------------|---------|--------------|
| `HOST_PORT`       | `8080`  | Port auf dem Host. Container läuft intern immer auf 8080. |
| `PLEX_SERVER_URL` | *(leer)*| Erzwingt die Server-URL (z. B. `http://192.168.1.10:32400`). Leer = Auto-Discovery über plex.tv. |

### Wann `PLEX_SERVER_URL` setzen?

Die Auto-Discovery fragt plex.tv nach deinen Servern und testet die Verbindungen
(lokal → remote → relay). Falls der Container deinen Server nicht automatisch erreicht
(z. B. getrenntes Docker-Netz), trag die URL fest ein und starte den Container neu; ein
erneuter Login ist nicht nötig. Die `plex.direct`-HTTPS-URL aus
der Server-Discovery funktioniert meist auch mit gültigem Zertifikat.

## Daten

- `./data/` (Bind-Mount) enthält:
  - `client.json` – stabile Plex-Client-ID dieses Stores
  - `sessions.json` – angemeldete Sitzungen (Token werden hier serverseitig gehalten,
    nie an den Browser gegeben; der Browser bekommt nur ein `sid`-Cookie)

Löschen von `./data/sessions.json` meldet alle wieder ab.

## Architektur

Ein einzelner Node.js-Container (Express) liefert sowohl die API als auch das statische
Frontend aus:

- `backend/server.js` – Routing, Session, Bild-Proxy, Watchlist
- `backend/plex.js`   – Plex-API (PIN, Discovery, Bibliothek, Discover-Watchlist)
- `frontend/`         – reines HTML/CSS/JS, kein Build-Step

### Plex-Endpunkte

| Zweck            | Endpunkt |
|------------------|----------|
| PIN-Login        | `POST plex.tv/api/v2/pins`, Poll `GET /api/v2/pins/{id}` |
| Server-Discovery | `GET plex.tv/api/v2/resources` |
| Bibliothek       | `GET <server>/library/sections/...` |
| Watchlist lesen  | `GET discover.provider.plex.tv/library/sections/watchlist/all` |
| Watchlist setzen | `PUT discover.provider.plex.tv/actions/addToWatchlist?ratingKey=<id>` |

Der `ratingKey` für die Watchlist ist die globale Plex-Metadaten-ID
(Suffix aus `plex://movie/<id>`), die aus den Bibliotheks-GUIDs extrahiert wird.

## Hinweise

- Die Merkliste funktioniert nur für Titel mit gültigem `plex://`-Match (gilt für fast
  alle korrekt gematchten Filme/Serien).
- "Gesehen" bei Serien = alle Episoden gesehen (`viewedLeafCount >= leafCount`).
- Reverse-Proxy (Nginx Proxy Manager o. Ä.): einfach auf den `HOST_PORT` zeigen; es wird
  nur ein HTTP-Port benötigt.
