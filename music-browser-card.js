const MUSIC_BROWSER_CARD_VERSION = "1.1.0";

/**
 * Music-Browser-Karte für Home Assistant
 * https://github.com/TBR-BRD/homeassistant-music-browser
 *
 * Radio und Live-TV aus „Dein Music Browser“ (https://github.com/TBR-BRD/music-browser)
 * direkt im Dashboard. Der Ton läuft auf dem Gerät, auf dem das Dashboard offen ist
 * (Systemlautsprecher bzw. AirPlay am Mac/iPhone/iPad).
 *
 * Die Karte nutzt dieselben Bausteine wie die Web-App (Senderkatalog, Titel-Erkennung,
 * Cover-Suche, TV-Player) und lädt sie von GitHub Pages – Verbesserungen an der Web-App
 * kommen so automatisch auch hier an.
 *
 * Konfiguration (Lovelace YAML):
 *   type: custom:music-browser-card
 *   title: Music Browser                       # optional
 *   weather_entity: weather.zuhause            # optional, Wetter aus Home Assistant
 *   weather_location: Falkensee                # optional, sonst Open-Meteo für diesen Ort
 *   show_weather: true                         # optional (Standard: true)
 *   height: 620                                # optional, Höhe in der breiten Ansicht (px)
 *   app_url: https://tbr-brd.github.io/music-browser/   # optional
 */

const DEFAULT_APP_URL = "https://tbr-brd.github.io/music-browser/";
const FAVS = "★ Favoriten";
const POLL_MS = 15000;

/* ------------------------------------------------------------------ Module */

let modulesPromise = null;
function loadModules(appUrl) {
  if (!modulesPromise) {
    const u = (path) => new URL(path, appUrl).href;
    modulesPromise = Promise.all([
      import(u("js/stations.js")),
      import(u("js/metadata.js")),
      import(u("js/cover.js")),
      import(u("js/config.js")),
      import(u("js/tv.js")),
      import(u("js/weather.js")),
      import(u("js/storage.js")),
    ]).then(([stations, metadata, cover, config, tv, weather, storage]) => ({
      stations, metadata, cover, config, tv, weather, storage,
    }));
    modulesPromise.catch(() => { modulesPromise = null; });
  }
  return modulesPromise;
}

/* ---------------------------------------------- Radio-Player (bleibt bestehen) */
// Ein gemeinsamer Player für alle Karten. Er lebt außerhalb der Karte, damit
// das Radio beim Wechsel des Dashboards weiterläuft.

function createPlayer() {
  const audio = document.createElement("audio");
  audio.preload = "none";
  audio.setAttribute("x-webkit-airplay", "allow");
  audio.style.display = "none";
  document.body.appendChild(audio);
  return {
    audio,
    station: null,      // aktueller Sender (Radio oder TV)
    np: null,           // { artist, title, coverUrl }
    cover: null,        // aktuell angezeigtes Bild
    playing: false,
    status: "",
    token: 0,
    timer: null,
    queue: [],          // Senderliste für Vor/Zurück
    intent: false,      // Nutzer will Radio hören (für automatisches Fortsetzen)
    busy: false,        // gerade beim Verbinden
    retries: 0,
    m: null,
    listeners: new Set(),
    emit() { this.listeners.forEach((fn) => { try { fn(); } catch (e) { console.warn(e); } }); },
  };
}
const P = (window.__musicBrowserPlayer ||= createPlayer());

/* --------------------------------------------- Automatisch fortsetzen */
// Geht das Display aus (iPad/iPhone/Mac), hält das System die Wiedergabe in der
// App oft an oder bricht den Stream ab. Solange der Nutzer nicht selbst Stopp
// gedrückt hat, verbindet die Karte neu, sobald das wieder möglich ist.
const RESUME_KEY = "ha-resume";
const RESUME_MAX_AGE = 12 * 60 * 60 * 1000;
let resumeTimer = null;

function rememberResume(on) {
  try {
    if (on && P.station && !(P.station.kind === "tv3q" || P.station.kind === "hls")) {
      localStorage.setItem(RESUME_KEY, JSON.stringify({ id: P.station.id, at: Date.now() }));
    } else {
      localStorage.removeItem(RESUME_KEY);
    }
  } catch { /* egal */ }
}

function readResume() {
  try {
    const r = JSON.parse(localStorage.getItem(RESUME_KEY) || "null");
    return r && Date.now() - r.at < RESUME_MAX_AGE ? r : null;
  } catch { return null; }
}

function scheduleResume(delay = 2000) {
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(resumeRadio, delay);
}

async function resumeRadio() {
  if (!P.intent || P.busy || !P.m || !P.station) return;
  if (P.station.kind === "tv3q" || P.station.kind === "hls") return;
  if (!P.audio.paused && P.audio.readyState > 2) return; // läuft noch
  if (document.visibilityState === "hidden") {
    // Im Hintergrund klappt play() meist nicht – beim Zurückkommen erneut versuchen
    P.playing = false;
    P.status = "Wiedergabe unterbrochen – wird fortgesetzt, sobald das Display wieder an ist.";
    P.emit();
    return;
  }
  if (P.retries++ > 5) {
    P.playing = false;
    P.status = "Stream unterbrochen – zum Fortsetzen ▶ tippen.";
    P.emit();
    return;
  }
  await playRadio(P.m, P.station, { resume: true });
}

function watchAudio() {
  const a = P.audio;
  if (a.__mbWatched) return;
  a.__mbWatched = true;
  const lost = () => { if (P.intent && !P.busy) scheduleResume(P.retries ? 4000 : 1500); };
  a.addEventListener("pause", lost);
  a.addEventListener("ended", lost);
  a.addEventListener("error", lost);
  a.addEventListener("stalled", () => { if (P.intent && !P.busy) scheduleResume(10000); });
  a.addEventListener("playing", () => {
    P.retries = 0;
    if (P.intent && !P.playing) { P.playing = true; if (P.status.startsWith("Wiedergabe unterbrochen")) P.status = ""; P.emit(); }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && P.intent && (a.paused || !P.playing)) { P.retries = 0; scheduleResume(300); }
  });
  window.addEventListener("pageshow", () => { if (P.intent) scheduleResume(500); });
  window.addEventListener("online", () => { if (P.intent) { P.retries = 0; scheduleResume(1000); } });
}
watchAudio();

function stopPolling() {
  clearInterval(P.timer);
  P.timer = null;
}

async function showStationCover(m, station) {
  P.cover = m.cover.stationPlaceholder(station);
  P.emit();
  const token = P.token;
  try {
    const logo = await m.metadata.fetchStationLogo(station);
    if (logo && token === P.token && P.station?.id === station.id && !P.np?.coverUrl) {
      P.cover = logo;
      P.emit();
    }
  } catch { /* kein Logo */ }
}

async function poll(m) {
  const station = P.station;
  if (!station || !P.playing || !m.metadata.hasLiveMetadata(station)) return;
  let np = null;
  try { np = await m.metadata.fetchNowPlaying(station); } catch { np = null; }
  if (station !== P.station || !np || !P.playing) return;
  if (np.stale) {
    if (P.np) { P.np = null; showStationCover(m, station); }
    P.status = "Der Sender liefert gerade keine aktuellen Titelinfos.";
    P.emit();
    return;
  }
  if (P.status.startsWith("Der Sender liefert")) P.status = "";
  if (P.np && P.np.artist === np.artist && P.np.title === np.title) return;
  P.np = { artist: np.artist, title: np.title, coverUrl: null };
  P.emit();
  const isShow = np.artist === station.name;
  let coverUrl = np.coverUrl || null;
  if (!coverUrl && !isShow) {
    try { coverUrl = await m.cover.findCover(np.artist, np.title); } catch { coverUrl = null; }
  }
  if (station !== P.station || P.np?.title !== np.title) return;
  P.np.coverUrl = coverUrl;
  if (coverUrl) { P.cover = coverUrl; P.emit(); } else showStationCover(m, station);
  updateMediaSession();
}

async function playRadio(m, station, { resume = false } = {}) {
  const token = ++P.token;
  P.m = m;
  P.intent = true;
  P.busy = true;
  if (!resume) P.retries = 0;
  clearTimeout(resumeTimer);
  stopPolling();
  P.station = station;
  P.np = null;
  P.playing = false;
  P.status = "Verbinde …";
  m.storage.save("ha-lastStation", station.id);
  showStationCover(m, station);
  P.emit();
  let url;
  try {
    url = await m.metadata.resolveAudioUrl(station);
    if (token !== P.token) return;
    P.audio.src = url;
    await P.audio.play();
    if (token !== P.token) return;
    P.playing = true;
    P.busy = false;
    rememberResume(true);
    P.status = m.metadata.hasLiveMetadata(station) ? "" : "Für diesen Sender gibt es keine Titelinfos.";
    poll(m);
    P.timer = setInterval(() => poll(m), POLL_MS);
  } catch (error) {
    if (token !== P.token) return;
    P.busy = false;
    P.playing = false;
    if (error?.name !== "NotAllowedError" && resume) scheduleResume(5000);
    if (error?.name === "NotAllowedError") rememberResume(true); // Wunsch merken, Nutzer muss nur ▶ tippen
    P.status = error?.name === "NotAllowedError" ? (resume ? "Wiedergabe unterbrochen – zum Fortsetzen ▶ tippen." : "Zum Abspielen bitte ▶ tippen.")
      : error?.name === "NotSupportedError" ? "Stream konnte nicht geladen werden."
      : `Fehler: ${error?.message || error}`;
  }
  updateMediaSession();
  P.emit();
}

function stopRadio() {
  P.token++;
  P.intent = false;
  P.busy = false;
  clearTimeout(resumeTimer);
  rememberResume(false);
  stopPolling();
  P.audio.pause();
  P.audio.removeAttribute("src");
  P.audio.load();
  P.playing = false;
  P.status = "";
  updateMediaSession();
  P.emit();
}

function updateMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const s = P.station;
  try {
    navigator.mediaSession.metadata = s ? new MediaMetadata({
      title: P.np?.title || s.name,
      artist: P.np?.artist || "Livestream",
      album: s.name,
      artwork: P.np?.coverUrl ? [{ src: P.np.coverUrl, sizes: "600x600" }] : [],
    }) : null;
    navigator.mediaSession.playbackState = P.playing ? "playing" : "paused";
  } catch { /* egal */ }
}

/* ------------------------------------------------------------- Wetter (HA) */

const HA_CONDITIONS = {
  "clear-night": ["Klar", "mostly-clear"], cloudy: ["Bewölkt", "cloudy"], exceptional: ["Unwetter", "thunder"],
  fog: ["Nebel", "fog"], hail: ["Hagel", "freezing"], lightning: ["Gewitter", "thunder"],
  "lightning-rainy": ["Gewitter mit Regen", "thunder"], partlycloudy: ["Teilweise bewölkt", "partly-cloudy"],
  pouring: ["Starker Regen", "rain"], rainy: ["Regen", "rain"], snowy: ["Schnee", "snow"],
  "snowy-rainy": ["Schneeregen", "freezing"], sunny: ["Sonnig", "sunny"], windy: ["Windig", "partly-cloudy"],
  "windy-variant": ["Windig", "cloudy"],
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const deg = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "--°" : `${Math.round(Number(v))}°`);

/* ------------------------------------------------------------------- Icons */

const ICON = {
  prev: '<svg viewBox="0 0 24 24"><path d="M6 5v14M19 5 9 12l10 7z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M18 5v14M5 5l10 7-10 7z"/></svg>',
  play: '<svg viewBox="0 0 24 24" class="fill"><path d="M8 5.5v13l11-6.5z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" class="fill"><rect x="7" y="6" width="3.6" height="12" rx="1"/><rect x="13.4" y="6" width="3.6" height="12" rx="1"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  airplay: '<svg viewBox="0 0 24 24"><path d="M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1"/><path d="m12 15 5 6H7z"/></svg>',
  vol: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
};

/* -------------------------------------------------------------------- Stil */

const STYLE = `
:host { display: block; }
[hidden] { display: none !important; }
ha-card { display: block; }
ha-card { overflow: hidden; background: #05030a; color: #f7f3ff; border: 1px solid rgba(255,61,242,.22);
  --mb-accent: #ff3df2; --mb-accent2: #7a5cff; --mb-cyan: #7ef3ff; --mb-muted: #b9a6d9;
  --mb-panel: rgba(24,12,40,.78); --mb-border: rgba(255,61,242,.18); }
.mb { container-type: inline-size; position: relative; padding: 14px;
  background: radial-gradient(600px 360px at 80% 10%, rgba(255,61,242,.18), transparent 60%),
              radial-gradient(520px 420px at 10% 100%, rgba(0,229,255,.12), transparent 60%); }
.head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 2px 12px; }
.head h2 { margin: 0; font-size: 18px; font-weight: 800; letter-spacing: .01em; }
.head .ver { color: var(--mb-muted); font-size: 11px; }
.grid { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
.grid > *, .main > *, .side > * { min-width: 0; }
.side { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.providers { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { font: inherit; font-size: 12.5px; font-weight: 600; color: #f7f3ff; cursor: pointer; white-space: nowrap;
  background: var(--mb-panel); border: 1px solid var(--mb-border); border-radius: 999px; padding: 6px 11px; }
.chip:hover { border-color: var(--mb-accent); }
.chip.active { background: linear-gradient(135deg, var(--mb-accent), var(--mb-accent2)); border-color: transparent;
  box-shadow: 0 0 16px rgba(255,61,242,.45); }
.search { font: inherit; font-size: 14px; color: #f7f3ff; background: rgba(5,3,12,.55); border: 1px solid var(--mb-border);
  border-radius: 12px; padding: 9px 12px; outline: none; }
.search:focus { border-color: var(--mb-cyan); }
.list { display: flex; flex-direction: column; gap: 3px; overflow: auto; min-height: 120px; max-height: 300px; padding-right: 2px; }
.st { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 12px; cursor: pointer; border: 1px solid transparent; }
.st:hover { background: rgba(255,61,242,.08); }
.st.active { background: rgba(255,61,242,.12); border-color: rgba(255,61,242,.45); box-shadow: inset 3px 0 0 var(--mb-cyan); }
.av { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; font-size: 11.5px; font-weight: 800; color: #fff; flex: none; }
.st .name { flex: 1; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st .favmark { color: var(--mb-cyan); font-size: 12px; }
.main { display: grid; gap: 14px; align-content: start; grid-template-columns: minmax(0, 1fr); }
.stage { position: relative; width: 100%; aspect-ratio: 1; border-radius: 18px; overflow: hidden; background: #000;
  box-shadow: 0 0 0 1px rgba(255,61,242,.45), 0 0 50px rgba(255,61,242,.32), 0 0 110px rgba(0,229,255,.18); }
.stage.tv { aspect-ratio: 16 / 9; }
.stage img { width: 100%; height: 100%; object-fit: cover; display: block; }
.stage .tvbox { position: absolute; inset: 0; }
.stage .tvbox iframe, .stage .tvbox video { width: 100%; height: 100%; border: 0; display: block; background: #000; }
.np { background: var(--mb-panel); border: 1px solid rgba(126,243,255,.16); border-radius: 18px; padding: 16px; }
.np .sname { color: var(--mb-cyan); text-shadow: 0 0 12px rgba(126,243,255,.55); font-size: 11.5px; font-weight: 800;
  letter-spacing: .14em; text-transform: uppercase; }
.np .title { margin-top: 6px; font-size: clamp(20px, 3.2cqi, 30px); line-height: 1.12; font-weight: 900; text-transform: uppercase;
  background: linear-gradient(90deg, #fff, #ff9df7 60%, #7ef3ff); -webkit-background-clip: text; background-clip: text; color: transparent;
  overflow-wrap: anywhere; }
.np .artist { margin-top: 4px; color: #e6dcff; font-size: 16px; }
.controls { display: flex; align-items: center; gap: 10px; margin-top: 16px; }
.btn { width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; cursor: pointer; color: #f7f3ff;
  background: rgba(5,3,12,.55); border: 1px solid var(--mb-border); padding: 0; }
.btn:hover { border-color: var(--mb-accent); color: var(--mb-accent); }
.btn svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.btn svg.fill { fill: currentColor; stroke: none; }
.btn.play { width: 58px; height: 58px; border: 0; color: #fff; background: linear-gradient(135deg, var(--mb-accent), var(--mb-accent2));
  box-shadow: 0 0 26px rgba(255,61,242,.6); }
.btn.play svg { width: 24px; height: 24px; }
.btn.play:hover { color: #fff; filter: brightness(1.1); }
.btn.fav.on { color: var(--mb-cyan); border-color: rgba(126,243,255,.6); }
.btn.fav.on svg { fill: currentColor; }
.spacer { flex: 1; }
.vol { display: flex; align-items: center; gap: 10px; margin-top: 14px; color: var(--mb-muted); }
.vol svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; flex: none; }
.vol input { flex: 1; accent-color: var(--mb-accent); }
.status { margin-top: 10px; min-height: 1em; color: var(--mb-muted); font-size: 12.5px; }
.weather { background: var(--mb-panel); border: 1px solid rgba(126,243,255,.16); border-radius: 18px; padding: 14px 16px; }
.weather[hidden] { display: none; }
.wx-now { display: flex; align-items: center; gap: 12px; }
.wx-now img { width: 44px; height: 44px; }
.wx-now .t { font-size: 32px; font-weight: 800; line-height: 1; }
.wx-now .l { color: var(--mb-muted); font-size: 13px; }
.wx-now .p { font-weight: 700; font-size: 14px; }
.wx-days { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; }
.wx-day { display: flex; align-items: center; gap: 8px; background: rgba(5,3,12,.45); border: 1px solid rgba(126,243,255,.08);
  border-radius: 12px; padding: 8px 10px; font-size: 13px; }
.wx-day img { width: 26px; height: 26px; }
.wx-day b { font-weight: 700; }
.wx-day .mm { margin-left: auto; font-weight: 700; white-space: nowrap; }
.muted { color: var(--mb-muted); }
.loading { padding: 24px; color: var(--mb-muted); }

/* Breit: Senderliste links, Bühne in der Mitte, „Jetzt läuft“ und Wetter rechts */
@container (min-width: 760px) {
  .grid { grid-template-columns: minmax(220px, 270px) 1fr; height: var(--mb-h, 620px); }
  .list { max-height: none; flex: 1; }
  .main { grid-template-columns: minmax(0, 1fr) minmax(250px, 320px); align-items: start; min-height: 0; }
  .stage:not(.tv) { max-width: calc(var(--mb-h, 620px) - 4px); }
}
/* Schmal: Anbieter als waagerechte Leiste */
@container (max-width: 759px) {
  .providers { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 4px; }
  .main { order: -1; }
  .stage { max-width: 420px; justify-self: center; }
  .stage.tv { max-width: none; }
}
`;

/* ------------------------------------------------------------------- Karte */

class MusicBrowserCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._m = null;
    this._stations = [];
    this._groups = [];
    this._group = null;
    this._query = "";
    this._favs = new Set();
    this._weatherTimer = null;
    this._forecast = null;
    this._forecastAt = 0;
    this._onPlayer = () => this._renderNowPlaying();
  }

  static getStubConfig() {
    return { weather_location: "Falkensee" };
  }

  setConfig(config) {
    this._config = { show_weather: true, ...(config || {}) };
    if (this.shadowRoot.childElementCount) this._applyConfig();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (this._config.weather_entity && (first || this._weatherStateChanged())) this._renderWeather();
  }

  getCardSize() { return 9; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  connectedCallback() {
    if (!this.shadowRoot.childElementCount) this._build();
    P.listeners.add(this._onPlayer);
    this._init();
    clearInterval(this._weatherTimer);
    this._weatherTimer = setInterval(() => this._renderWeather(), 15 * 60 * 1000);
  }

  disconnectedCallback() {
    P.listeners.delete(this._onPlayer);
    clearInterval(this._weatherTimer);
    // Live-TV hängt an der Karte – beim Verlassen des Dashboards beenden. Radio läuft weiter.
    if (P.station && this._isTv(P.station)) this._stopTv();
  }

  /* ---------------------------------------------------------- Aufbau */

  _build() {
    this.shadowRoot.innerHTML = `
      <style>${STYLE}</style>
      <ha-card>
        <div class="mb">
          <div class="head"><h2 class="ttl"></h2><span class="ver">v${MUSIC_BROWSER_CARD_VERSION}</span></div>
          <div class="grid">
            <div class="side">
              <div class="providers"></div>
              <input class="search" type="search" placeholder="Sender suchen …" aria-label="Sender suchen">
              <div class="list"><div class="loading">Lade Senderliste …</div></div>
            </div>
            <div class="main">
              <div class="stage"><img class="cover" alt=""><div class="tvbox" hidden></div></div>
              <div class="right">
                <div class="np">
                  <div class="sname">Sender wählen</div>
                  <div class="title">Music Browser</div>
                  <div class="artist">Radio · TV · Wetter</div>
                  <div class="controls">
                    <button class="btn prev" title="Vorheriger Sender">${ICON.prev}</button>
                    <button class="btn play" title="Abspielen">${ICON.play}</button>
                    <button class="btn next" title="Nächster Sender">${ICON.next}</button>
                    <button class="btn fav" title="Favorit">${ICON.star}</button>
                    <span class="spacer"></span>
                    <button class="btn airplay" title="AirPlay" hidden>${ICON.airplay}</button>
                  </div>
                  <div class="vol">${ICON.vol}<input type="range" min="0" max="100" value="80" aria-label="Lautstärke"></div>
                  <div class="status"></div>
                </div>
                <div class="weather" hidden></div>
              </div>
            </div>
          </div>
        </div>
      </ha-card>`;
    const $ = (s) => this.shadowRoot.querySelector(s);
    this.$ = {
      title: $(".ttl"), providers: $(".providers"), search: $(".search"), list: $(".list"),
      stage: $(".stage"), cover: $(".cover"), tv: $(".tvbox"), sname: $(".sname"), np: $(".title"),
      artist: $(".artist"), play: $(".play"), prev: $(".prev"), next: $(".next"), fav: $(".fav"),
      airplay: $(".airplay"), volume: $(".vol input"), volRow: $(".vol"), status: $(".status"), weather: $(".weather"),
      right: $(".right"),
    };
    // rechte Spalte: Karte „Jetzt läuft“ + Wetter untereinander
    this.$.right.style.cssText = "display:grid;gap:14px;align-content:start;min-width:0";

    this.$.search.addEventListener("input", () => { this._query = this.$.search.value.trim().toLowerCase(); this._renderList(); });
    this.$.play.addEventListener("click", () => this._togglePlay());
    this.$.prev.addEventListener("click", () => this._step(-1));
    this.$.next.addEventListener("click", () => this._step(1));
    this.$.fav.addEventListener("click", () => this._toggleFav());
    this.$.volume.addEventListener("input", () => {
      const v = this.$.volume.value / 100;
      P.audio.volume = v;
      const video = this.$.tv.querySelector("video");
      if (video) video.volume = v;
      this._m?.storage.save("ha-volume", Number(this.$.volume.value));
    });
    this.$.airplay.addEventListener("click", () => {
      const media = this.$.tv.querySelector("video") || P.audio;
      try { media.webkitShowPlaybackTargetPicker(); } catch { /* nicht verfügbar */ }
    });
    if (window.WebKitPlaybackTargetAvailabilityEvent) {
      P.audio.addEventListener("webkitplaybacktargetavailabilitychanged", (e) => {
        this.$.airplay.hidden = e.availability !== "available";
      });
    }
    this._applyConfig();
  }

  _applyConfig() {
    this.$.title.textContent = this._config.title ?? "Music Browser";
    this.$.title.parentElement.hidden = this._config.title === "";
    this.shadowRoot.querySelector(".mb").style.setProperty("--mb-h", `${Number(this._config.height) || 620}px`);
    this.$.weather.hidden = this._config.show_weather === false;
    if (this._m) this._renderWeather();
  }

  async _init() {
    if (this._m) { this._renderAll(); return; }
    try {
      this._m = await loadModules(this._config.app_url || DEFAULT_APP_URL);
    } catch (error) {
      this.$.list.innerHTML = `<div class="loading">Music Browser nicht erreichbar: ${esc(error.message)}</div>`;
      return;
    }
    const m = this._m;
    this._favs = new Set(m.storage.load("ha-favorites", []));
    const vol = m.storage.load("ha-volume", 80);
    this.$.volume.value = vol;
    P.audio.volume = vol / 100;
    let radio = [];
    try {
      radio = (await m.stations.loadStations()).stations;
    } catch (error) {
      this.$.status.textContent = `Senderliste nicht ladbar: ${error.message}`;
    }
    this._stations = [...radio, ...(m.config.GERMAN_TV || []), ...(m.config.TV_STATIONS || [])];
    const groups = m.stations.groupsOf(this._stations);
    const last = m.config.GROUP_ORDER_LAST || [];
    this._groups = [...groups.filter((g) => !last.includes(g)), ...last.filter((g) => groups.includes(g))];
    this._group = m.storage.load("ha-group", null);
    if (this._group !== FAVS && !this._groups.includes(this._group)) this._group = this._groups[0];
    if (!P.station) {
      const resume = readResume();
      const lastStation = this._stations.find((s) => s.id === (resume?.id || m.storage.load("ha-lastStation", null)));
      if (lastStation) {
        P.station = lastStation;
        showStationCover(m, lastStation);
        // Seite wurde neu geladen (z. B. nach dem Aufwachen), während Radio lief → weiterspielen
        if (resume) playRadio(m, lastStation, { resume: true });
      }
    }
    this._setupMediaSession();
    this._renderAll();
    this._renderWeather();
  }

  _renderAll() {
    this._renderProviders();
    this._renderList();
    this._renderNowPlaying();
  }

  /* --------------------------------------------------- Liste & Anbieter */

  _label(group) { return this._m?.config.GROUP_LABELS?.[group] || group; }
  _isTv(station) { return station?.kind === "tv3q" || station?.kind === "hls"; }

  _stationsOf(group) {
    if (group === FAVS) return this._stations.filter((s) => this._favs.has(s.id));
    return this._stations.filter((s) => s.group === group);
  }

  _renderProviders() {
    const groups = [...this._groups, FAVS];
    this.$.providers.innerHTML = groups.map((g) =>
      `<button class="chip ${g === this._group && !this._query ? "active" : ""}" data-g="${esc(g)}">${esc(this._label(g))}</button>`).join("");
    this.$.providers.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
      this._group = b.dataset.g;
      this._query = "";
      this.$.search.value = "";
      this._m.storage.save("ha-group", this._group);
      this._renderProviders();
      this._renderList();
    }));
  }

  _visibleStations() {
    if (this._query) return this._stations.filter((s) => s.name.toLowerCase().includes(this._query)).slice(0, 80);
    return this._stationsOf(this._group);
  }

  _renderList() {
    if (!this._m) return;
    const list = this._visibleStations();
    const { colorFor, initials } = this._m.cover;
    this.$.list.innerHTML = list.length ? list.map((s) => `
      <div class="st ${P.station?.id === s.id ? "active" : ""}" data-id="${esc(s.id)}" title="${esc(s.name)}">
        <span class="av" style="background:${colorFor(s.name)}">${esc(initials(s.name))}</span>
        <span class="name">${esc(s.name)}</span>
        ${this._favs.has(s.id) ? '<span class="favmark">★</span>' : ""}
      </div>`).join("")
      : `<div class="loading">${this._group === FAVS ? "Noch keine Favoriten – ☆ beim Sender antippen." : "Keine Sender gefunden."}</div>`;
    this.$.list.querySelectorAll(".st").forEach((row) => row.addEventListener("click", () => {
      const station = this._stations.find((s) => s.id === row.dataset.id);
      P.queue = list.map((s) => s.id);
      this._play(station);
    }));
    const active = this.$.list.querySelector(".st.active");
    if (active) this.$.list.scrollTop = Math.max(0, active.offsetTop - this.$.list.offsetTop - 40);
  }

  /* ------------------------------------------------------- Abspielen */

  async _play(station) {
    if (!station) return;
    if (this._isTv(station)) return this._playTv(station);
    this._leaveTv();
    await playRadio(this._m, station);
  }

  async _playTv(station) {
    stopRadio();
    const token = P.token;
    P.station = station;
    P.np = null;
    P.status = "Lade Videoplayer …";
    this._m.storage.save("ha-lastStation", station.id);
    this._enterTv();
    P.emit();
    try {
      if (station.kind === "tv3q") {
        // offizieller 3Q-Player als eingebettete Seite (funktioniert auch im Shadow DOM)
        const iframe = document.createElement("iframe");
        iframe.src = `https://playout.3qsdn.com/${encodeURIComponent(station.dataId)}?autoplay=true`;
        iframe.allow = "autoplay; fullscreen; picture-in-picture; encrypted-media";
        iframe.allowFullscreen = true;
        this.$.tv.replaceChildren(iframe);
      } else {
        await this._m.tv.startTv(station, this.$.tv);
        const video = this.$.tv.querySelector("video");
        if (video) {
          video.volume = this.$.volume.value / 100;
          if (window.WebKitPlaybackTargetAvailabilityEvent) {
            video.addEventListener("webkitplaybacktargetavailabilitychanged", (e) => {
              this.$.airplay.hidden = e.availability !== "available";
            });
          }
        }
      }
      if (token !== P.token) return;
      P.playing = true;
      P.status = "Live-TV – Vollbild über den Knopf im Bild.";
    } catch (error) {
      if (token !== P.token) return;
      this._leaveTv();
      P.playing = false;
      P.status = error.message;
    }
    P.emit();
  }

  _enterTv() {
    this.$.stage.classList.add("tv");
    this.$.tv.hidden = false;
    this.$.cover.hidden = true;
  }

  _leaveTv() {
    if (!this.$.stage.classList.contains("tv")) return;
    try { this._m?.tv.stopTv(this.$.tv); } catch { /* egal */ }
    this.$.tv.replaceChildren();
    this.$.tv.hidden = true;
    this.$.cover.hidden = false;
    this.$.stage.classList.remove("tv");
  }

  _stopTv() {
    P.token++;
    this._leaveTv();
    P.playing = false;
    P.status = "";
    P.emit();
  }

  _togglePlay() {
    if (!this._m) return;
    if (P.playing) {
      if (this._isTv(P.station)) this._stopTv(); else stopRadio();
      return;
    }
    const station = P.station || this._visibleStations()[0];
    if (station) this._play(station);
  }

  _step(dir) {
    if (!this._m || !P.station) return;
    let ids = P.queue.length && P.queue.includes(P.station.id) ? P.queue
      : this._stationsOf(this._group).map((s) => s.id);
    if (!ids.includes(P.station.id)) ids = this._stationsOf(P.station.group).map((s) => s.id);
    if (!ids.length) return;
    const i = ids.indexOf(P.station.id);
    const nextId = ids[(i + dir + ids.length) % ids.length];
    this._play(this._stations.find((s) => s.id === nextId));
  }

  _toggleFav() {
    if (!P.station || !this._m) return;
    const id = P.station.id;
    this._favs.has(id) ? this._favs.delete(id) : this._favs.add(id);
    this._m.storage.save("ha-favorites", [...this._favs]);
    this._renderList();
    this._renderNowPlaying();
  }

  _setupMediaSession() {
    if (!("mediaSession" in navigator) || P.mediaSessionReady) return;
    P.mediaSessionReady = true;
    const card = this;
    const handlers = {
      play: () => card.isConnected && !P.playing && card._togglePlay(),
      pause: () => (card._isTv(P.station) ? card._stopTv() : stopRadio()),
      stop: () => (card._isTv(P.station) ? card._stopTv() : stopRadio()),
      previoustrack: () => card.isConnected && card._step(-1),
      nexttrack: () => card.isConnected && card._step(1),
    };
    for (const [action, fn] of Object.entries(handlers)) {
      try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* nicht unterstützt */ }
    }
  }

  /* ---------------------------------------------------- Jetzt läuft */

  _renderNowPlaying() {
    if (!this.$) return;
    const s = P.station;
    const tv = this._isTv(s);
    // Ein anderes Dashboard hat inzwischen Radio gestartet → TV hier beenden
    if (!tv && this.$.stage.classList.contains("tv")) this._leaveTv();
    this.$.sname.textContent = s ? s.name : "Sender wählen";
    this.$.np.textContent = P.np?.title || (s ? s.name : "Music Browser");
    this.$.artist.textContent = P.np?.artist
      || (s ? (P.playing ? (tv ? "Live-TV" : "Livestream") : this._label(s.group)) : "Radio · TV · Wetter");
    if (!tv && P.cover && this.$.cover.getAttribute("src") !== P.cover) this.$.cover.src = P.cover;
    if (!tv && !P.cover) this.$.cover.removeAttribute("src");
    this.$.play.innerHTML = P.playing ? ICON.stop : ICON.play;
    this.$.play.title = P.playing ? "Stopp" : "Abspielen";
    this.$.fav.classList.toggle("on", !!(s && this._favs.has(s.id)));
    this.$.volRow.style.visibility = tv && s?.kind === "tv3q" ? "hidden" : "";
    this.$.status.textContent = P.status || "";
    this.$.list.querySelectorAll(".st").forEach((row) => row.classList.toggle("active", row.dataset.id === s?.id));
  }

  /* ------------------------------------------------------------ Wetter */

  _weatherStateChanged() {
    const id = this._config.weather_entity;
    const st = this._hass?.states?.[id];
    const key = st ? `${st.state}|${st.attributes?.temperature}|${st.last_updated}` : "";
    if (key === this._weatherKey) return false;
    this._weatherKey = key;
    return true;
  }

  async _renderWeather() {
    if (!this.$ || !this._m || this._config.show_weather === false) return;
    const { describe, weatherIconUrl, fetchWeather } = this._m.weather;
    try {
      if (this._config.weather_entity) {
        if (!this._hass) return;
        const id = this._config.weather_entity;
        const st = this._hass.states[id];
        if (!st) { this.$.weather.innerHTML = `<span class="muted">Wetter-Entität ${esc(id)} nicht gefunden.</span>`; return; }
        const info = (c) => { const [label, icon] = HA_CONDITIONS[c] || [c || "Wetter", "unknown"]; return { label, icon: weatherIconUrl(icon) }; };
        if (Date.now() - this._forecastAt > 30 * 60 * 1000) {
          this._forecastAt = Date.now();
          try {
            const res = await this._hass.callWS({
              type: "call_service", domain: "weather", service: "get_forecasts",
              service_data: { type: "daily" }, target: { entity_id: id }, return_response: true,
            });
            this._forecast = res?.response?.[id]?.forecast || null;
          } catch { this._forecast = null; }
        }
        const now = info(st.state);
        const unit = st.attributes?.temperature_unit || "°C";
        const days = (this._forecast || []).slice(0, 2).map((d, i) => ({
          name: i === 0 ? "Heute" : "Morgen", info: info(d.condition), max: d.temperature, min: d.templow,
        }));
        this._drawWeather({
          place: st.attributes?.friendly_name || id, temp: st.attributes?.temperature, unit, now, days,
        });
      } else {
        const { place, data } = await fetchWeather(this._config.weather_location || "Falkensee");
        const d = data.daily || {};
        this._drawWeather({
          place: place.name, temp: data.current?.temperature_2m, unit: "°C", now: describe(data.current?.weather_code),
          days: [0, 1].map((i) => ({
            name: i === 0 ? "Heute" : "Morgen", info: describe(d.weather_code?.[i]),
            max: d.temperature_2m_max?.[i], min: d.temperature_2m_min?.[i],
          })),
        });
      }
    } catch (error) {
      this.$.weather.innerHTML = `<span class="muted">Wetter nicht verfügbar: ${esc(error.message)}</span>`;
    }
  }

  _drawWeather({ place, temp, now, days }) {
    this.$.weather.innerHTML = `
      <div class="wx-now">
        <img src="${esc(now.icon)}" alt="${esc(now.label)}">
        <div class="t">${deg(temp)}</div>
        <div><div class="p">${esc(place)}</div><div class="l">${esc(now.label)}</div></div>
      </div>
      ${days.length ? `<div class="wx-days">${days.map((d) => `
        <div class="wx-day"><img src="${esc(d.info.icon)}" alt="${esc(d.info.label)}" title="${esc(d.info.label)}">
          <b>${d.name}</b><span class="mm">${deg(d.max)} / ${deg(d.min)}</span></div>`).join("")}</div>` : ""}`;
  }
}

if (!customElements.get("music-browser-card")) {
  customElements.define("music-browser-card", MusicBrowserCard);
}
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "music-browser-card")) {
  window.customCards.push({
    type: "music-browser-card",
    name: "Music Browser",
    description: "Radio und Live-TV mit Cover, Titelinfos und Wetter – Ton auf diesem Gerät bzw. per AirPlay.",
    preview: false,
    documentationURL: "https://github.com/TBR-BRD/homeassistant-music-browser",
  });
}
console.info(`%c MUSIC-BROWSER-CARD %c v${MUSIC_BROWSER_CARD_VERSION} `,
  "color:#fff;background:#ff3df2;font-weight:700", "color:#ff3df2;background:#05030a");
