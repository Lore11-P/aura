# AURA — Living Lyrics Wallpaper

> **La tua musica, viva.** Un'applicazione web installabile (PWA) che trasforma lo schermo in un wallpaper musicale reattivo: visualizzatori audio, testi sincronizzati parola per parola e cinque scene ispirate ai reel *"Can your Spotify do this?"*, *"Ok but can Spotify do this?"* e *"Peak music"*.

![AURA — scena Solaris](docs/screenshots/01-solaris.png)

| Duo | Nebula |
| --- | --- |
| ![Duo](docs/screenshots/02-duo.png) | ![Nebula](docs/screenshots/03-nebula.png) |
| **Ember** | **Pablo** |
| ![Ember](docs/screenshots/04-ember.png) | ![Pablo](docs/screenshots/05-pablo.png) |

---

## Caratteristiche

### Cinque scene

| Scena | Ispirata a | Cosa succede |
| --- | --- | --- |
| **Solaris** | *"Can your Spotify do this?"* | Pianeta procedurale in WebGL (shader GLSL: nubi, oceani, atmosfera), corona spettrale a 168 barre audio-reattive, camera cinematografica con push-in, widget in vetro (now playing, coda, orologio), tastiera RGB che pulsa a tempo. |
| **Duo** | *"Ok but can Spotify do this?"* | Scena da scrivania in stile studio: laptop (schermo **Ember**) e monitor esterno (schermo **Nebula**) che suonano la stessa canzone, con tastiera, mouse, poster e luce calda. Su schermi verticali i due dispositivi si impilano. |
| **Nebula** | Monitor di *"Ok but can Spotify do this?"* | Galassia viola con nubi, stelle, pianeti e due fasci luminosi incrociati che reagiscono a medi/acuti; tipografia cinetica "a blocchi": parola corrente in un box bianco, parole passate in box viola. |
| **Ember** | Laptop di *"Ok but can Spotify do this?"* | Gradiente mesh fuso (arancio → corallo → blu reale → viola) animato; testi grandi con parole passate sfumate e "echo" sfocato della parola corrente. |
| **Pablo** | *"Peak music"* | Wallpaper tipografico con il nome dell'album ripetuto, orologio gigante, orbit visualizer, card del brano e il pannello **Luma** funzionante (opacità, tinta, blur, motion, toggle). Include la **modalità minimale** nera. |

### Sorgenti audio

- **Demo Synth** — tre brani originali composti e sintetizzati dal vivo nel browser con la Web Audio API (pad, bassi, drum machine, arpeggi, lead, riverbero e delay): nessun file audio, nessun account; ogni percussione e nota alimenta davvero l'analizzatore.
- **Spotify** — OAuth 2.0 PKCE interamente lato browser (nessun backend, nessun client secret): segue il brano in riproduzione, scarica i testi sincronizzati da LRCLIB, mostra coda e artwork; play/pause/seek/skip richiedono un account Premium con un dispositivo attivo.
- **Navidrome / Subsonic** — collega il tuo server Navidrome (o qualsiasi server compatibile Subsonic API 1.16.1): AURA calcola il token MD5 salted, carica la libreria, riproduce i brani in streaming con analisi audio reale (CORS), copertine, testi sincronizzati da LRCLIB e coda automatica.
- **File locale** — trascina un MP3/M4A/WAV/FLAC/OGG: l'analisi avviene sulla waveform reale; se il nome è `Artista - Titolo.mp3` AURA cerca automaticamente i testi sincronizzati.
- **Audio live** — microfono oppure audio di sistema/condivisione scheda (Chrome/Edge): modalità solo-analisi, senza feedback audio.

### Testi e tipografia cinetica

- Parser **LRC** completo: timestamp di riga, più timestamp per riga, timestamp di parola `<mm:ss.xx>` (enhanced LRC), `[offset:]`, strofe strumentali.
- Se il LRC è solo a livello di riga, le parole vengono distribuite in modo proporzionale alla durata e alla lunghezza: la rivelazione **parola per parola** funziona comunque.
- Ricerca automatica su **[LRCLIB](https://lrclib.net)** con cache su disco, fallback di ricerca fuzzy e ordinamento per durata.
- Offset timing regolabile, modalità *Word* / *Line*, incolla LRC personalizzato dalle impostazioni.

### Sfondo del desktop (GNOME)

AURA può essere **il vero sfondo del desktop**, non solo una finestra:

- `./launch.sh --install` installa ed abilita l'estensione GNOME **AURA Wallpaper** (`gnome-extension/aura-wallpaper@local`).
- Al login l'estensione avvia `./launch.sh --wallpaper`: AURA parte in **modalità wallpaper** (`?wallpaper=1`) — nessuna barra, nessun cursore, audio muto — e la sua finestra viene tenuta **in fondo alla pila, a schermo intero e su tutti gli spazi di lavoro**. Qualsiasi finestra si apre sopra; *Mostra desktop* (Super+D) la fa riemergere.
- In modalità wallpaper AURA mostra la **demo ambientale muta** (visualizer e testi animati grazie all'analisi audio pre-volume) e, appena avvii un brano su Spotify, **passa automaticamente** al brano reale con testi sincronizzati; quando la musica si ferma torna alla demo ambientale.
- **Togliere/rimettere lo sfondo al volo**: tieni premuto **Esc per ~2 secondi**. L'estensione chiude la finestra e torna lo sfondo statico (e le icone del desktop); ripeti la pressione per ~2 s e AURA torna. Funziona sia con il desktop/la finestra AURA in primo piano (la pagina segnala `DISMISS` nel titolo) sia tramite l'ascolto globale dei tasti nell'estensione; un tocco breve di Esc non fa nulla e Esc continua ad arrivare normalmente alle app. Una notifica di sistema conferma l'operazione.
- Per disattivarla del tutto: app **Estensioni** → *AURA Wallpaper* (oppure `./launch.sh --uninstall`); la finestra si chiude e torna lo sfondo statico.
- Nota: su GNOME Wayland le estensioni vengono caricate al login, quindi dopo `--install` serve un logout/login (o riavvio). Con lo sfondo AURA attivo le icone sul desktop non sono visibili (stanno sotto la finestra); barra superiore e dock restano normali.

### Interfaccia e modalità extra

- **Top bar** e **dock** a scomparsa (compaiono al movimento del mouse, si nascondono dopo 2,8 s insieme al cursore); i footer delle scene si ritirano quando la dock è visibile, così non ci sono mai doppi orari.
- **Drawer impostazioni**: scena, motion, sensibilità audio, glow, dimensione testi, hue shift, qualità di rendering, testi, reel, Spotify, scorciatoie.
- **Pannello Luma** dentro la scena Pablo: slider e toggle controllano davvero il wallpaper (CSS filter, opacità, motion, widget, clock, modalità minimale).
- **Reel overlay**: didascalia hook in alto, handle con glifo Instagram, end card con logo gradiente — per registrare reel identici ai reference (la chrome dell'app si nasconde automaticamente in Reel mode).
- **PWA**: manifest, icone, service worker per l'avvio offline; installabile come app desktop.

---

## Avvio rapido

Requisiti: Node.js ≥ 20.19 (testato su Node 24), npm.

```bash
cd aura
npm install
npm run dev            # sviluppo → http://127.0.0.1:5173
```

Produzione:

```bash
npm run build && npm run preview   # → http://localhost:4173
```

### Launcher desktop (fullscreen)

```bash
./launch.sh                  # build se necessario, server locale, finestra fullscreen
./launch.sh --install        # installa l'estensione GNOME: AURA diventa lo sfondo del desktop
./launch.sh --uninstall      # rimuove l'estensione e chiude lo sfondo
./launch.sh --wallpaper      # avvia solo la finestra-sfondo (lo fa l'estensione al login)
./launch.sh --install-shortcut   # scorciatoia "app" classica in menu Applicazioni + Desktop
```

`launch.sh` riusa il server se è già attivo, poi apre:

1. `google-chrome` / `chromium` / `brave` / `edge` in modalità `--app` + `--start-fullscreen`;
2. in mancanza, il Chromium incluso da Playwright (`~/.cache/ms-playwright/chromium-*`) con rendering software WebGL;
3. in ultima istanza Firefox in modalità `--kiosk` (o il browser predefinito).

Variabili utili: `AURA_PORT=4180 ./launch.sh`, `AURA_BROWSER=firefox ./launch.sh`.

> **Consiglio**: per l'esperienza completa (PWA installabile, cattura audio di sistema, resa WebGL migliore) usa Chrome o Chromium. In Chrome puoi anche installare AURA come app dal menu del browser → *Installa AURA*.

---

## Guida all'uso

### 1 · Demo Synth (nessuna configurazione)

Premi **Start the demo** (oppure **Choose a source** per scegliere Spotify, Navidrome, un file locale o l'audio live): parte *Midnight Drive* (synthwave, 104 BPM) e la scena passa a **Solaris**. Con `N` / `P` (o dalla dock) cambi brano: ogni traccia ha una scena consigliata e attiva automaticamente il cambio scena se *Auto-switch scene* è attivo.

| Traccia | Mood | Scena consigliata |
| --- | --- | --- |
| **Midnight Drive** — *Afterglow* | Synthwave · 104 BPM | Solaris |
| **Lavender Skies** — *Soft Focus* | Lo-fi dream pop · 84 BPM | Duo |
| **Golden Hour** — *Golden Hour* | Warm soul · 92 BPM | Pablo |

I testi delle tracce demo sono originali e inclusi nell'app.

### 2 · Collegare Spotify

1. Apri **Sorgente audio → Spotify** (dalla top bar, dalla schermata iniziale o dalle impostazioni).
2. Crea un'app gratuita su [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard).
3. In *Settings → Redirect URIs* incolla l'indirizzo mostrato da AURA (es. `http://127.0.0.1:4173/` — usa *Copy*; Spotify accetta HTTP solo su `127.0.0.1`, non su `localhost`).
4. Incolla il **Client ID** e premi **Connect**: si apre l'approvazione Spotify e al ritorno AURA parte in modalità Spotify.

Dettagli:

- Scope richiesti: `user-read-playback-state`, `user-read-currently-playing`, `user-modify-playback-state`.
- I token sono salvati solo nel `localStorage` del tuo browser; il refresh avviene automaticamente.
- I **controlli** (play/pause/seek/next/prev) funzionano con Spotify Premium e un dispositivo attivo; in caso di errore AURA mostra un avviso e ripristina lo stato.
- L'audio Spotify è protetto da DRM e non è leggibile dall'analizzatore: la scena usa un **beat clock sintetico** sincronizzato con il brano (BPM derivato in modo stabile dall'ID). Per visualizzare l'audio reale di Spotify usa **Sorgente → Live audio → System / tab audio** e condividi lo schermo/scheda con l'audio attivo.
- I testi vengono cercati su LRCLIB in base a artista/titolo/album/durata; se non ci sono testi sincronizzati la scena resta in modalità visuale.

### 3 · File locale

Trascina un file nella dropzone (o cliccalo per sfogliare). Per i testi automatici rinomina il file come `Artista - Titolo.mp3` (es. `Kanye West - Flashing Lights.wav`). Puoi sempre incollare un LRC personalizzato in *Impostazioni → Lyrics*.

### 4 · Microfono / audio di sistema

- **Microphone**: `getUserMedia`, analisi in tempo reale (nessun playback).
- **System / tab audio**: `getDisplayMedia` con traccia audio; in Chrome/Edge scegli *Condividi audio* nella finestra di condivisione.

### 5 · Navidrome (Subsonic)

1. Apri **Sorgente audio → Navidrome** (dalla schermata iniziale, dalla top bar o con `S` → Spotify/Navidrome).
2. Inserisci **Server URL** (es. `http://localhost:4533` o `https://musica.example.com`), **username** e **password** del tuo Navidrome → *Connect to Navidrome*.
3. AURA verifica il server (`ping`), calcola `token = md5(password + salt)` (la password non viene salvata, solo token e salt nel `localStorage`), carica un campione di 40 brani dalla libreria e mostra l'elenco: tocca un brano per riprodurlo.
4. Lo streaming passa da `/rest/stream.view` con `crossOrigin="anonymous"`: l'analizzatore lavora sul suono reale, la copertina arriva da `/rest/getCoverArt.view` e i testi sincronizzati vengono cercati su LRCLIB in base ai metadati del brano. La coda avanza da sola (o con `N` / `P`).
5. *Reload library* ricarica un nuovo campione casuale; *Disconnect* rimuove la sessione.

Funziona con Navidrome e con gli altri server Subsonic-compatibili (API 1.16.1, risposta JSON). Richiede che il server invii `Access-Control-Allow-Origin` (Navidrome lo fa di default: `*`).

---

## Scorciatoie da tastiera

| Tasto | Azione |
| --- | --- |
| `Space` | Play / Pausa |
| `←` / `→` | −5 s / +5 s |
| `N` / `P` | Brano successivo / precedente |
| `1` – `5` | Cambia scena (Solaris, Duo, Nebula, Ember, Pablo) |
| `S` | Apri/chiudi impostazioni |
| `F` | Fullscreen |
| `H` | Nascondi/mostra interfaccia |
| `M` | Mute |
| `E` | End card Instagram (con Reel overlay attivo) |
| `Esc` | Chiude pannelli e finestre |

Nella scena **Pablo** il pannello **Luma** controlla dal vivo: Opacity, Hue, Blur, Motion, Show widgets, Show clock, wallpaper motion, modalità minimale (*Active wallpaper* off) e reset della tinta dal cerchio colorato.

---

## Reel overlay

In *Impostazioni → Reel overlay* attiva l'overlay e personalizza **Hook caption** e **Creator handle**. Con `E` (o dal pulsante *Play Instagram end card*) parte l'end card con logo gradiente e handle, come nei reel di riferimento. Per un formato 9:16 perfetto ridimensiona la finestra o usa la modalità dispositivo verticale del browser (l'app è completamente responsive, verificata a 390×844).

![Reel overlay](docs/screenshots/10-reel-overlay.png)

---

## Architettura

```
aura/
├─ index.html · vite.config.ts · tsconfig.json · package.json
├─ launch.sh                    # launcher fullscreen + scorciatoia desktop
├─ public/                      # icona, manifest PWA, service worker, icone PNG
├─ scripts/qa.mjs               # suite QA Playwright (53 controlli + screenshot)
├─ gnome-extension/aura-wallpaper@local/   # estensione GNOME Shell: AURA come sfondo
├─ docs/screenshots/            # screenshot della documentazione
└─ src/
   ├─ main.tsx · App.tsx        # bootstrap, shell, scorciatoie, idle-hide
   ├─ types.ts                  # tipi condivisi (track, lyrics, temi)
   ├─ audio/
   │  ├─ engine.ts              # AudioContext, analyser, trasporto file/capture, frame audio
   │  ├─ synth.ts               # sequencer + sintetizzatore procedurale (3 stili)
   │  └─ demoLibrary.ts         # metadati, palette, testi LRC delle tracce demo
   ├─ lyrics/
   │  ├─ lrc.ts                 # parser LRC + word-timing + cursore di sync
   │  └─ lrclib.ts              # client LRCLIB con cache e fallback
   ├─ spotify/spotify.ts        # OAuth PKCE, refresh token, Web API, normalizzazione
   ├─ navidrome/navidrome.ts    # client Subsonic (MD5 salted token, libreria, stream, cover)
   ├─ player/store.ts           # store esterno (useSyncExternalStore) + orchestrazione
   ├─ state/settings.ts         # impostazioni persistenti + hook
   ├─ hooks/index.ts            # useLyricCursor, usePlaybackTime, useElementSize, CSS vars
   ├─ components/
   │  ├─ StartOverlay · Chrome (TopBar/Dock/Toasts) · SourceModal · SettingsPanel · ReelOverlay
   │  ├─ ui/Bits.tsx            # CoverArt, AuraMark, Equalizer, ProgressBar, InstaGlyph
   │  └─ themes/
   │     ├─ SolarisTheme.tsx + solarisScene.ts (Three.js/GLSL)
   │     ├─ DuoTheme.tsx · NebulaTheme.tsx · EmberTheme.tsx · backdrops.tsx (Canvas 2D)
   │     └─ PabloTheme.tsx      # clock, orbit canvas, Luma panel, wallpaper
   └─ styles/                   # base.css + una scheda CSS per scena
```

Punti chiave:

- **Un solo bus audio**: sintetizzatore, file locali e cattura confluiscono in un `AnalyserNode`; `audioEngine.getFrame()` produce a ogni frame `bass/lowMid/mid/highMid/treble/energy/beat` + 64 bande logaritmiche. In modalità Spotify un generatore virtuale produce un segnale musicale coerente con il beat clock.
- **Sync dei testi**: `useLyricCursor` legge `playerNow()` in `requestAnimationFrame` e fa re-render solo quando cambiano riga o parola (nessun re-render a 60 fps dell'albero React).
- **Store minimale**: `player/store.ts` è uno store esterno con `useSyncExternalStore`; nessuna dipendenza da Redux/Zustand.
- **Scene**:
  - *Solaris*: Three.js, pianeta con fbm noise procedurale in GLSL, guscio atmosferico additivo, burst radiale con texture di spettro 64×1 aggiornata ogni frame, camera su curva periodica con compensazione per schermi verticali.
  - *Nebula/Ember*: Canvas 2D con DPR limitato e (per Ember) risoluzione interna 0,5× per gradienti fluidi.
  - *Duo*: composizione CSS 3D con due scene incapsulate (`embedded`), riflessi dinamici legati al beat.
  - *Pablo*: wallpaper CSS a righe animate, orbit visualizer su canvas, pannello Luma in vetro.
- **Zero dipendenze pesanti di stato/UI**: React 19, Three.js, lucide-react, font locali via `@fontsource` (nessuna richiesta a Google Fonts).

---

## Qualità e test

```bash
npx playwright install chromium   # una tantum
npm run build && npm run qa       # 53 controlli automatici + screenshot in ./qa-shots
```

La suite `scripts/qa.mjs` avvia un server di preview, pilota Chromium headless e verifica:

- avvio, overlay iniziale, ingresso in modalità demo;
- **audio reattivo reale**: contesto audio `running`, energia media, variazione del basso, banda acuta, avanzamento del clock;
- **sync testi**: la riga cinetica avanza con il brano;
- tutte e 5 le scene (inclusi WebGL, doppia scena incorporata, word boxes, pannello Luma dentro il viewport);
- pannello Luma: modalità minimale e slider blur che modificano il CSS live;
- trasporto (`Space`), cambio traccia demo con auto-scena (`N`/`P`);
- **file locale + LRCLIB**: carica un WAV con nome *"Kanye West - Flashing Lights.wav"*, verifica il download dei testi sincronizzati reali e lo screenshot della riga attiva a ≈0:43 (*"But she believe in shoes and cars"*);
- **Navidrome**: mock Subsonic integrato nella suite (verifica il token MD5 salted, CORS, Range): rifiuto credenziali errate, connessione e lista libreria, streaming con segnale reale nell'analizzatore, copertina + testi LRCLIB, sync a ≈0:43, coda con `N`;
- **Reel overlay**: hook, handle, end card con `E`;
- **Spotify PKCE**: URL di autorizzazione con `client_id`, `code_challenge_method=S256`, scope e redirect corretti;
- **modalità wallpaper** (`?wallpaper=1`): avvio automatico senza overlay né chrome, demo muta ma audio-reattiva (analyser pre-volume); **Esc tenuto premuto ~2 s** → marker `DISMISS` nel titolo (l'estensione GNOME rimuove lo sfondo), Esc breve ignorato;
- **estensione GNOME** (testata in una GNOME Shell 51 headless, log in `docs/gnome-wallpaper-test.log`): adozione della finestra Chrome, fullscreen + sticky + fondo pila, resta sotto le altre finestre, dismissione con Esc (breve ignorato, lungo rimuove, lungo di nuovo ripristina), chiusura alla disattivazione;
- **mobile 390×844**: nessun overflow orizzontale in tutte le scene;
- zero errori di console o eccezioni di pagina (ignorando solo rumore di rete atteso: 404 LRCLIB "brano non presente", richieste media annullate al cambio traccia).

![Testi reali LRCLIB in scena Nebula](docs/screenshots/09-local-file-lyrics.png)

Gli screenshot prodotti dalla suite sono in `qa-shots/`; una selezione è in `docs/screenshots/`.

---

## Limiti noti e note

- **Spotify** richiede il tuo Client ID personale (gratuito) e almeno un dispositivo attivo; i controlli di riproduzione richiedono Premium. Il flusso OAuth è verificato fino al redirect di autorizzazione; il completamento richiede un login Spotify reale.
- L'audio Spotify non è analizzabile (DRM): in modalità Spotify i visualizzatori usano un beat clock sintetico; per l'analisi reale usa *Live audio → System / tab audio*.
- La cattura dell'audio di sistema dipende dal browser (Chrome/Edge); Firefox/Safari possono non esporre l'audio nella condivisione schermo.
- I testi provengono da **LRCLIB** (servizio pubblico): senza rete o senza corrispondenza la scena resta in modalità visuale; è sempre possibile incollare un LRC personale.
- Il demo è composto da musica originale sintetizzata in tempo reale: nessun brano commerciale è incluso.
- **Sfondo GNOME**: l'estensione carica al login (su Wayland non si può caricare a caldo senza logout); copre il monitor principale; le icone del desktop restano sotto la finestra; l'estensione è pensata per GNOME 45–51 (testata su GNOME Shell 51 / Ubuntu).
- **Navidrome**: richiede un server raggiungibile dal browser e CORS abilitato (default in Navidrome). Lo streaming dipende dai codec supportati dal browser (MP3, FLAC, OGG, WAV, AAC ok).
- Progetto non affiliato con Spotify, Navidrome o Instagram; i nomi degli handle nei reference appartengono ai rispettivi creatori.

## Crediti e licenze

- Musica e testi demo: originali, generati in tempo reale con Web Audio API.
- [Three.js](https://threejs.org) (MIT), [React](https://react.dev) (MIT), [lucide](https://lucide.dev) (ISC), [Vite](https://vite.dev) (MIT).
- Font via `@fontsource`: Inter, Outfit, Anton (SIL Open Font License).
- Testi sincronizzati: [LRCLIB](https://lrclib.net).
