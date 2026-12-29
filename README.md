# 🎬 Retro Video Store

Eine begehbare 3D-Videothek im Stil der 90er für deine Plex-Bibliothek. Du meldest dich mit
deinem **Plex-Konto** an, läufst durch die Gänge und nimmst Filme aus dem Regal. Jeder Titel
deiner Bibliothek steht wirklich im Laden, der Raum wächst mit der Sammlung.

## Features

- **Plex-PIN-Login** (OAuth-Flow über app.plex.tv, kein Token in der `.env` nötig)
- **Auto-Discovery** deines Plex-Servers, optional per `PLEX_SERVER_URL` erzwingbar
- **Echter 3D-Laden** (Three.js/WebGL): nach Genre und Alphabet sortierte Regale, Neuheiten,
  Bestbewertete, Filmplakate, eigene Serien-Abteilung
- **Hüllen in die Hand nehmen**, drehen, Rückseite lesen, Staffeln ansehen
- **Echte Plex-Merkliste** als eigenes Regal, Änderungen gehen direkt in dein Plex-Konto
- **Gesehen-Status**: gesehene Titel sind ausgegraut und tragen einen grünen Haken
- **Zusammen stöbern**: Wer denselben Plex-Server nutzt, läuft als Figur mit Plex-Namen im
  selben Laden herum. Winken, auf Filme zeigen, sehen, was andere in der Hand haben
- **Mehrere Läden**: Jeder Plex-Server ist ein eigener Laden mit eigenen Leuten und eigenem
  Wunschbrett. Auswahl nach dem Anmelden und jederzeit über „Läden“ (entfällt, wenn
  `PLEX_SERVER_URL` gesetzt ist)
- **Kino**: eigener Saal, in dem ihr zusammen echte Filme und Serienfolgen aus Plex schaut. Pause und
  Spulen gelten für alle, nach einer Folge kommt die nächste. Ohne Film laufen Trailer
- **Meine Sammlung**: privater Raum mit allem, was du gesehen hast, nach Jahren sortiert, samt
  Bilanz (Filme, Serien, Stunden). Niemand sonst kann hinein
- **Filmquiz** am Automaten: verpixelte Cover aus der Bibliothek erraten, Bestenliste je Laden
- **Thema der Woche**: ein Regal, das jede Woche automatisch wechselt
- **Unfug**: Popcorn werfen, eine Ladenkatze, eine Sammlerecke hinter dem Vorhang (Regale nach Jahrzehnt,
  Jahrgang, FSK, Regie, Darstellern, Land, Studio und schlechter Bewertung, täglich neu) und täglich ein verstecktes goldenes Ticket
- **Wunschbrett „Gesucht“** neben der Kasse: fehlende Titel anfragen, alle sehen die Liste.
  Sobald ein Titel in der Bibliothek ist, fällt er von selbst vom Brett
- **Trailer auf dem Röhrenfernseher** über der Kasse, sofern Plex zu den Filmen welche hat.
  Alle im selben Laden sehen denselben Trailer an derselben Stelle
- **Grabbelkiste** mit zufälligen Filmen aus der Bibliothek, jeden Tag andere
- **Verkäufer** mit Tipps nach dem, was du zuletzt gesehen hast
- **Tageszeit und Deko**: Blick auf die Straße nach Uhrzeit, Schnee im Dezember, dazu Schmuck zu
  Valentinstag (14.2.), Ostern (Gründonnerstag bis Ostermontag), Halloween (Oktober), Weihnachten
  (20. bis 26.12.) und Silvester mit Raketen (31.12. und 1.1.). Vorschau: `?datum=2026-12-31T23:00`
- **Suche und Ladenplan** bringen dich direkt vor das richtige Regal
- **Große Bibliotheken**: Cover laden erst in deiner Nähe und werden weiter weg wieder freigegeben

### Steuerung

| Taste | Aktion |
|-------|--------|
| `W` `A` `S` `D` / Pfeile, Maus | laufen, umsehen (`Shift` = schneller) |
| Klick oder `E` | Hülle nehmen / zurückstellen |
| `R` oder ziehen | Hülle umdrehen |
| `O` | Titel in Plex öffnen |
| `Strg` oder `C` | ducken (halten oder antippen), `Strg` nur im Vollbild |
| `X` oder Rechtsklick | boxen (fünf Treffer in acht Sekunden sind ein K. o.) |
| `Q` / `T` | winken / auf die anvisierte Hülle zeigen |
| `U` | Fernseher stumm / Ton an (auch Rechtsklick auf den Fernseher) |
| `R` (ohne Hülle) | Popcorn werfen |
| `K` / `Z` | Kinoprogramm / Großansicht der Leinwand |
| `G` | zu dem Film gehen, auf den jemand zeigt |
| `P` / `B` | wer ist im Laden / Wunschbrett |
| `N` / `V` | Ton / Vollbild an und aus |
| `Leertaste` | springen, auch auf Theke und Grabbelkiste |
| `Tab` (halten) | zeigt, wer gerade im Laden ist |
| `F` / `L` / `M` | Suche / Ladenplan / Merkliste |
| `Esc` | Maus freigeben |

Der Store startet im Vollbild, weil Chrome und Edge Tastenkürzel wie `Strg+W` nur dort an die
Seite abgeben. Das geht nur über `https://` oder `http://localhost`; bei `http://<IP>` und in
anderen Browsern bitte mit `C` ducken.

**Controller** (Xbox, PlayStation usw.): linker Stick laufen, rechter Stick umsehen, `A` nehmen und
umdrehen, `B` ducken und zurück, `X` springen und Merkliste, `Y` Ladenplan, `LT` rennen, `RT` boxen,
`LB`/`RB` winken und zeigen, Steuerkreuz für Plan, Merkliste, Leute und Wunschbrett, `Start` Hilfe.

**Handy**: Daumen links auflegen zum Laufen (weit ziehen = rennen), rechts ziehen zum Umsehen,
Hülle antippen oder den Knopf „Nehmen“ drücken.

### Welche Bibliotheken?

Für Filme wird die Plex-Bibliothek **Filme** verwendet, für Serien **Serien**. Gibt es sie
nicht, nimmt der Store jeweils die erste passende.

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

  - `game.json` – Bestenliste und goldenes Ticket
  - `wishes.json` – Wünsche am Brett „Gesucht“ mit Plex-Namen

Löschen von `./data/sessions.json` meldet alle wieder ab.

## Architektur

Ein einzelner Node.js-Container (Express) liefert sowohl die API als auch das statische
Frontend aus:

- `backend/server.js` – Routing, Session, Bild-Proxy, Watchlist
- `backend/plex.js`   – Plex-API (PIN, Discovery, Bibliothek, Discover-Watchlist)
- `frontend/js/`      – 3D-Laden (`layout` plant, `store` zeichnet, `covers` lädt Bilder), kein Build-Step
- `frontend/vendor/`  – Three.js (MIT) und Barlow-Schriften (OFL), lokal ausgeliefert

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

- Kino: Der Plex-Server wandelt den Film einmal pro Laden in H.264/AAC (bis 1080p, 8 Mbit/s) um, der
  Store reicht ihn an alle weiter. Je Zuschauer braucht der Upload des Store-Servers also bis zu
  8 Mbit/s. Zuschauer brauchen selbst Zugriff auf den Titel, ihr Fortschritt landet in ihrem Plex-Konto.

- Die Merkliste funktioniert nur für Titel mit gültigem `plex://`-Match (gilt für fast
  alle korrekt gematchten Filme/Serien).
- "Gesehen" bei Serien = alle Episoden gesehen (`viewedLeafCount >= leafCount`).
- Reverse-Proxy (Nginx Proxy Manager o. Ä.): auf den `HOST_PORT` zeigen und beim Proxy-Host
  **Websockets Support** einschalten, sonst siehst du die anderen im Laden nicht.
