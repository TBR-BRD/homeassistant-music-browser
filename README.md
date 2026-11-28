# Music Browser Card für Home Assistant

🇩🇪 Deutsch · [🇬🇧 English](README_EN.md)

Radio und Live-TV aus **[Dein Music Browser](https://github.com/TBR-BRD/music-browser)** als Karte im Home-Assistant-Dashboard – mit Cover, Titel, Interpret und Wetter im Neon-Look.

Der Ton läuft **auf dem Gerät, auf dem das Dashboard offen ist**: in der Home-Assistant-App am Mac über die Systemlautsprecher oder per **AirPlay** (z. B. auf AirPlay-Receiver von Denon), genauso am iPhone und iPad.

![Music-Browser-Karte in Home Assistant: Senderliste links, Cover in der Mitte, Titel, Steuerung und Wetter rechts](docs/karte-breit.png)

<br>
<a href="https://www.buymeacoffee.com/thoralf.brandt" target="_blank">
  <img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me A Coffee" height="41" width="174">
</a>
<br>

## Was die Karte kann

- **Alle Sender der Web-App:** ON Radio, 80s80s, Sunshine Live, RADIO BOB!, HIT RADIO FFH, Absolut Radio, ENERGY, ANTENNE BAYERN, Beats Radio und eigene Sender aus dem Katalog [TBR-BRD/radiostations](https://github.com/TBR-BRD/radiostations).
- **Titel, Interpret und Cover** wie in der Web-App (Anbieter-Daten, sonst Cover-Suche über iTunes bzw. MusicBrainz).
- **Live-TV als Video in der Karte:** Das Erste, ZDF, 3sat, ARTE, ZDFneo, ZDFinfo, phoenix, tagesschau24, ARD alpha, KiKA, die Dritten sowie DELUXE MUSIC, Schlager Deluxe und Deluxe Dance by Kontor. Vollbild über den Knopf im Video.
- **Wetter** aus einer Home-Assistant-Wetter-Entität (aktuell, heute, morgen) oder ohne Entität über Open-Meteo für einen Ort.
- **Suche, Favoriten, Vor/Zurück, Lautstärke.** Die Medientasten der Tastatur und das Kontrollzentrum am Mac/iPhone steuern mit.
- **Radio läuft weiter**, wenn du in Home Assistant das Dashboard wechselst. Live-TV endet beim Verlassen des Dashboards.
- **Breit und schmal:** Ab ca. 760 px Breite Senderliste links, Cover in der Mitte, Steuerung und Wetter rechts; schmaler alles untereinander.

<img src="docs/karte-schmal.png" alt="Schmale Ansicht der Karte, z. B. auf dem iPhone" width="300">

## Installation

### Über den Marketplace (empfohlen)

Seit Home Assistant 2026.11 ist HACS als **Marketplace** fest eingebaut (eine bestehende HACS-Installation wird automatisch übernommen).

1. **Einstellungen → Marketplace → Add from link** und `https://github.com/TBR-BRD/homeassistant-music-browser` eintragen (Typ **Dashboard**). Beim ersten Mal den Hinweis bestätigen und GitHub per Gerätecode verbinden.
2. „Music Browser Card“ installieren.
3. Browser bzw. App neu laden.

**Updates** erscheinen unter **Einstellungen → Updates** wie die Updates von Home Assistant selbst. Nach dem Installieren die App neu laden (am Mac ⌘R); oben rechts in der Karte steht die Version.

Ältere Home-Assistant-Versionen mit HACS: HACS → ⋮ → **Benutzerdefinierte Repositories** → gleiche Adresse, Typ **Dashboard**.

### Von Hand

1. `music-browser-card.js` nach `/config/www/` kopieren.
2. **Einstellungen → Dashboards → ⋮ → Ressourcen → Ressource hinzufügen:**
   URL `/local/music-browser-card.js?v=1.1.0`, Typ **JavaScript-Modul**.
3. Browser bzw. App neu laden.

**Update von Hand:** neue `music-browser-card.js` über die alte kopieren und in der Ressource die Zahl hinter `?v=` auf die neue Version ändern (sonst nimmt die App die alte Datei aus dem Zwischenspeicher).

### Karte einfügen

Dashboard bearbeiten → **Karte hinzufügen** → „Music Browser“ – oder per YAML:

```yaml
type: custom:music-browser-card
title: Music Browser                                   # optional, "" blendet die Kopfzeile aus
weather_entity: weather.aussen_proplanta_falkensee     # optional: Wetter aus Home Assistant
weather_location: Falkensee                            # optional: ohne Entität Wetter über Open-Meteo
show_weather: true                                     # optional
height: 640                                            # optional: Höhe der breiten Ansicht in px
```

Am schönsten wirkt die Karte in einer eigenen Ansicht vom Typ **Panel** (volle Breite), siehe [`examples/dashboard.yaml`](examples/dashboard.yaml).

## Titelinfos für ANTENNE BAYERN, ON Radio und „Eigene“

Diese Anbieter erlauben keine Abfragen direkt aus dem Browser. Die Web-App nutzt dafür einen kleinen **Cloudflare Worker** ([`proxy/worker.js`](https://github.com/TBR-BRD/music-browser/blob/main/proxy/worker.js)), der nur bekannte Adressen bedient. Damit er auch für Home Assistant antwortet, die Adresse deiner Home-Assistant-Instanz freischalten:

So schaltest du sie frei (einmalig, dauert zwei Minuten):

1. Auf [dash.cloudflare.com](https://dash.cloudflare.com) anmelden.
2. Links **Compute (Workers) → Workers & Pages** öffnen und den Worker **`music-proxy`** anklicken.
3. Oben den Reiter **Settings** wählen, zum Abschnitt **Variables and Secrets** scrollen und auf **+ Add** klicken.
4. Im Fenster **Add environment variable**:
   - **Production** angehakt lassen, **Previews** braucht keinen Haken.
   - **Key:** `ALLOWED_ORIGINS`
   - **Value:** alle erlaubten Adressen, nur durch Komma getrennt (siehe unten).
   - **Secret** nicht anhaken – die Adressen sind nicht geheim, so bleibt der Wert sichtbar.
5. Auf **Add variable and deploy** klicken. Erst damit ist die Änderung aktiv.
6. **Prüfen:** Die Adresse des Workers (z. B. `https://music-proxy.cloudflare-radio.workers.dev/`) im Browser öffnen – unter `allowedOrigins` müssen alle Adressen stehen.

Wert für `ALLOWED_ORIGINS` (GitHub Pages der Web-App plus Home Assistant im Heimnetz):

```
https://tbr-brd.github.io,http://192.168.42.179:8123
```

Weitere Adressen, unter denen du Home Assistant öffnest (Tailscale, Nabu Casa …), kommagetrennt ergänzen – exakt so, wie sie in der Adresszeile stehen (mit `http://` bzw. `https://` und Port, ohne `/` am Ende). An der Karte muss danach nichts geändert werden; sie fragt die Titel alle 15 Sekunden neu ab. Ohne Freischaltung spielt alles, nur bei diesen Anbietern fehlen Titel und Cover.

## AirPlay

- **Mac-App:** Ausgabe im **Kontrollzentrum → Ton** (oder ⌥-Klick aufs Lautsprecher-Symbol) wählen. Das klappt auch mit älteren AirPlay-Receivern.
- **AirPlay-Knopf in der Karte:** erscheint, wenn die App bzw. der Browser (Safari, iPhone, iPad) AirPlay-Ziele anbietet.
- **iPhone/iPad:** Ausgabe über das Kontrollzentrum oder den AirPlay-Knopf; TV-Videos haben zusätzlich den AirPlay-Knopf im Player.

## Gut zu wissen

- Die Karte lädt Senderkatalog, Titel-Erkennung, Cover-Suche und TV-Player direkt von der Web-App ([tbr-brd.github.io/music-browser](https://tbr-brd.github.io/music-browser/)). Verbesserungen dort kommen automatisch in der Karte an; eine eigene Kopie lässt sich mit `app_url:` einstellen.
- Viele TV-Sender laufen nur in Deutschland (Geo-Sperre).
- Öffnest du Home Assistant über **https**, spielen Sender mit reiner `http://`-Adresse im Browser nicht (gemischte Inhalte). Über `http://` im Heimnetz gibt es das Problem nicht.
- Favoriten, Lautstärke und der letzte Sender werden pro Gerät im Browser gespeichert.
- **Display aus:** Unterbricht das System die Wiedergabe (Display aus, Ruhezustand, WLAN kurz weg), verbindet die Karte von selbst neu, sobald das Gerät wieder aktiv ist – bis du Stopp drückst. Auf iPhone/iPad hält die Home-Assistant-App den Ton bei gesperrtem Bildschirm grundsätzlich an. Am Mac läuft der Ton bei ausgeschaltetem Display weiter, wenn er nicht in den Ruhezustand geht: **Systemeinstellungen → Batterie/Energie → „Automatischen Ruhezustand verhindern, wenn das Display aus ist“** (am Netzteil).


## Dateien

```
music-browser-card.js   Die Karte (eine Datei, keine Abhängigkeiten zum Bauen)
hacs.json               Angaben für HACS
examples/               Beispiel-Dashboard
docs/                   Screenshots
```

## Verwandte Projekte

- [music-browser](https://github.com/TBR-BRD/music-browser) – die Web-App „Dein Music Browser“
- [radiostations](https://github.com/TBR-BRD/radiostations) – der Senderkatalog
- [onradio-cover-bridge](https://github.com/TBR-BRD/onradio-cover-bridge) – Cover-Anzeige auf dem Raspberry Pi

## Lizenz

MIT – siehe [LICENSE](LICENSE). Senderstreams, Logos, Cover und TV-Programme gehören den jeweiligen Sendern.
