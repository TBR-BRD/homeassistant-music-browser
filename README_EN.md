# Music Browser Card for Home Assistant

[🇩🇪 Deutsch](README.md) · 🇬🇧 English

Radio and live TV from **[Dein Music Browser](https://github.com/TBR-BRD/music-browser)** as a card in your Home Assistant dashboard – with cover art, title, artist and weather in a neon look.

Audio plays **on the device that has the dashboard open**: in the Home Assistant app on a Mac through the system speakers or via **AirPlay** (e.g. to Denon AirPlay receivers), and the same on iPhone and iPad.

![Music Browser card in Home Assistant: station list on the left, cover in the middle, title, controls and weather on the right](docs/karte-breit.png)

<br>
<a href="https://www.buymeacoffee.com/thoralf.brandt" target="_blank">
  <img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me A Coffee" height="41" width="174">
</a>
<br>

## Features

- **All stations of the web app:** ON Radio, 80s80s, Sunshine Live, RADIO BOB!, HIT RADIO FFH, Absolut Radio, ENERGY, ANTENNE BAYERN, Beats Radio and custom stations from the catalog [TBR-BRD/radiostations](https://github.com/TBR-BRD/radiostations).
- **Title, artist and cover art** like in the web app (provider data, otherwise cover search via iTunes or MusicBrainz).
- **Live TV as video inside the card:** Das Erste, ZDF, 3sat, ARTE, ZDFneo, ZDFinfo, phoenix, tagesschau24, ARD alpha, KiKA, the regional channels plus DELUXE MUSIC, Schlager Deluxe and Deluxe Dance by Kontor. Fullscreen via the button in the video.
- **Weather** from a Home Assistant weather entity (current, today, tomorrow) or, without an entity, from Open-Meteo for a location.
- **Search, favorites, previous/next, volume.** Keyboard media keys and the Control Center on Mac/iPhone work too.
- **Radio keeps playing** when you switch dashboards in Home Assistant. Live TV stops when you leave the dashboard.
- **Wide and narrow:** from about 760 px width, station list on the left, cover in the middle, controls and weather on the right; narrower, everything is stacked.

<img src="docs/karte-schmal.png" alt="Narrow layout of the card, e.g. on an iPhone" width="300">

## Installation

### Via the Marketplace (recommended)

Since Home Assistant 2026.11, HACS is built in as the **Marketplace** (an existing HACS installation is migrated automatically).

1. **Settings → Marketplace → Add from link** and enter `https://github.com/TBR-BRD/homeassistant-music-browser` (type **Dashboard**). The first time, accept the notice and connect GitHub via device code.
2. Install "Music Browser Card".
3. Reload the browser or app.

**Updates** appear under **Settings → Updates** just like Home Assistant's own updates. After installing, reload the app (⌘R on a Mac); the version is shown in the top right corner of the card.

Older Home Assistant versions with HACS: HACS → ⋮ → **Custom repositories** → same address, type **Dashboard**.

### Manually

1. Copy `music-browser-card.js` to `/config/www/`.
2. **Settings → Dashboards → ⋮ → Resources → Add resource:**
   URL `/local/music-browser-card.js?v=1.1.0`, type **JavaScript module**.
3. Reload the browser or app.

**Manual update:** copy the new `music-browser-card.js` over the old one and change the number after `?v=` in the resource to the new version (otherwise the app keeps using the cached old file).

### Add the card

Edit dashboard → **Add card** → "Music Browser" – or via YAML:

```yaml
type: custom:music-browser-card
title: Music Browser                                   # optional, "" hides the header
weather_entity: weather.aussen_proplanta_falkensee     # optional: weather from Home Assistant
weather_location: Falkensee                            # optional: without an entity, weather via Open-Meteo
show_weather: true                                     # optional
height: 640                                            # optional: height of the wide layout in px
```

The card looks best in its own view of type **Panel** (full width), see [`examples/dashboard.yaml`](examples/dashboard.yaml).

## Track info for ANTENNE BAYERN, ON Radio and "Eigene"

These providers do not allow requests straight from the browser. The web app uses a small **Cloudflare Worker** ([`proxy/worker.js`](https://github.com/TBR-BRD/music-browser/blob/main/proxy/worker.js)) for them, which only serves known addresses. To let it answer Home Assistant too, allow the address of your Home Assistant instance:

How to allow it (one-time, takes two minutes):

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com).
2. On the left open **Compute (Workers) → Workers & Pages** and click the worker **`music-proxy`**.
3. Choose the **Settings** tab, scroll to **Variables and Secrets** and click **+ Add**.
4. In the **Add environment variable** dialog:
   - Keep **Production** checked; **Previews** does not need a check.
   - **Key:** `ALLOWED_ORIGINS`
   - **Value:** all allowed addresses, separated by commas only (see below).
   - Leave **Secret** unchecked – the addresses are not secret, and the value stays visible.
5. Click **Add variable and deploy**. Only then is the change active.
6. **Check:** open the worker's address (e.g. `https://music-proxy.cloudflare-radio.workers.dev/`) in a browser – all addresses must be listed under `allowedOrigins`.

Value for `ALLOWED_ORIGINS` (GitHub Pages of the web app plus Home Assistant on the home network):

```
https://tbr-brd.github.io,http://192.168.42.179:8123
```

Add further addresses you open Home Assistant with (Tailscale, Nabu Casa …), comma-separated – exactly as shown in the address bar (with `http://` or `https://` and port, without a trailing `/`). Nothing needs to change in the card afterwards; it fetches track info every 15 seconds. Without this, everything still plays; only these providers lack title and cover.

## AirPlay

- **Mac app:** choose the output in **Control Center → Sound** (or ⌥-click the speaker icon). This also works with older AirPlay receivers.
- **AirPlay button in the card:** appears when the app or browser (Safari, iPhone, iPad) offers AirPlay targets.
- **iPhone/iPad:** output via Control Center or the AirPlay button; TV videos also have the AirPlay button in the player.

## Good to know

- The card loads the station catalog, track detection, cover search and TV player straight from the web app ([tbr-brd.github.io/music-browser](https://tbr-brd.github.io/music-browser/)). Improvements there show up in the card automatically; a copy of your own can be set with `app_url:`.
- Many TV channels only play in Germany (geo-blocking).
- If you open Home Assistant via **https**, stations with a plain `http://` address won't play in the browser (mixed content). Over `http://` on the home network this is not an issue.
- Favorites, volume and the last station are stored per device in the browser.
- **Display off:** if the system interrupts playback (display off, sleep, Wi-Fi briefly gone), the card reconnects on its own as soon as the device is active again – until you press stop. On iPhone/iPad the Home Assistant app always pauses audio while the screen is locked. On a Mac audio keeps playing with the display off as long as the Mac does not sleep: **System Settings → Battery/Energy → "Prevent automatic sleeping when the display is off"** (on power adapter).


## Files

```
music-browser-card.js   The card (single file, no build step)
hacs.json               Metadata for HACS
examples/               Example dashboard
docs/                   Screenshots
```

## Related projects

- [music-browser](https://github.com/TBR-BRD/music-browser) – the web app "Dein Music Browser"
- [radiostations](https://github.com/TBR-BRD/radiostations) – the station catalog
- [onradio-cover-bridge](https://github.com/TBR-BRD/onradio-cover-bridge) – cover display on a Raspberry Pi

## License

MIT – see [LICENSE](LICENSE). Station streams, logos, cover art and TV programs belong to the respective broadcasters.
