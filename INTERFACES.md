# SID Demo Composer — interface contract

All agents MUST follow this contract so the three parts fit together. Do not rename exports, IPC channels, or JSON fields. Do not write files outside your owned paths.

## Owned paths (do not touch other trees)

- **Agent A (SID engine):** `lib/sid/**`, `vendor/**` only
- **Agent B (UI):** `renderer/**` only
- **Agent C (Electron shell):** `main/**`, `scripts/**` only, and may update `package.json` scripts/main field
- Shared, already specified (do not overwrite unless broken): `lib/song-schema.js`, `lib/demo-song.json`, `INTERFACES.md`, `BRIEF.md`

Electron entry: `package.json` `"main": "main/main.js"`.

## Song JSON (canonical)

See `lib/song-schema.js`. Fields:

```
{
  title: string,
  author: string,                 // default "SID Demo Composer"
  style: "triad-intro" | "fairlight-crack" | "core-demo" | "hubbard" | "galway" | "hulsbeck" | "demoscene",
  tempoBpm: number,               // 80–200, default 136
  speed: number,                  // rows per 50Hz tick group, typically 2–5
  restart: number,                // order index to loop to
  filter: { mode: "lowpass"|"highpass"|"bandpass"|"off", resonance: 0-15, cutoff: 0-2047 },
  instruments: [{
    id: number,
    name: string,
    waveform: "tri"|"saw"|"pulse"|"noise"|"saw+tri"|"pulse+tri"|"pulse+saw",
    ad: 0-255, sr: 0-255,         // SID ADSR nybbles packed (A<<4|D, S<<4|R)
    pulseWidth: 0-4095,
    pwm: { depth: number, speed: number } | null,
    vibrato: { depth: number, speed: number } | null,
    hardRestart: boolean,
    filter: boolean,
    arpeggio: [semitone, ...] | null   // e.g. [0,4,7] played at 50Hz
  }],
  patterns: [{
    id: number,
    rows: number,                 // 16, 32 or 64
    tracks: [                     // exactly 3 tracks: 0=bass, 1=chords/arp, 2=lead (drums may appear on a track)
      [ { note: "C-2"|"C#3"|"---"|"===", ins: number|null, cmd: string|null }, ... ]
    ]
  }],
  order: [patternId, ...]
}
```

Notes: `C-1`..`B-6`, sharps as `C#`, `---`, `===` (gate off / release). `cmd` optional, e.g. `"F10"` cutoff, `"T136"` tempo.

`lib/song-schema.js` CommonJS exports:

- `validate(song) -> { ok: boolean, errors: string[] }`
- `repair(song) -> song` (mutates a copy, returns repaired song)
- `NOTE_REGEX`, `STYLES` (array of style id strings)
- `styleGuide(style) -> string`  // paragraph of composition guidance for that preset

## Agent A — `lib/sid` API (CommonJS + `window.SidEngine`)

File `lib/sid/index.js` must work in **Node 24** and in the Electron renderer (classic script or `window.SidEngine`).

```js
const SidEngine = require('../sid');           // from lib/ or scripts/
// or window.SidEngine in renderer

SidEngine.createSession(song) -> session
session.reset()
session.setTempo(bpm)
session.play()
session.stop()
session.isPlaying() -> boolean
session.tickFrame()                            // one 50Hz player tick, returns getState()
session.renderSamples(n, sampleRate=44100) -> Float32Array  // mono PCM -1..1
session.getState() -> {
  orderIndex, patternId, row, rows, tempoBpm, playing,
  filter: { cutoff, resonance, mode },
  voices: [
    { note, ins, gate, waveform, freq, pulseWidth, ad, sr, adsPhase, pcmPeak }
  ]
}
session.getVoiceWaveforms(nSamples=256) -> [Float32Array, Float32Array, Float32Array]

SidEngine.buildPsid(song) -> Buffer            // valid PSID, magic "PSID" at byte 0
SidEngine.renderWav(song, seconds=2, sampleRate=44100) -> Buffer  // RIFF WAV, not silent
```

Implementation requirements:

- Real SID-style synthesis: 3 voices, triangle/saw/pulse/noise, ADSR envelopes, pulse-width + PWM, hard restart, 50Hz arpeggio tables, vibrato, simple analog-style filter (low/band/high, cutoff, resonance). Not three raw Web Audio oscillators.
- A 50Hz tracker player that consumes song JSON.
- `buildPsid` writes a valid PSID v2+ header + 6502 init/play routine + song data so VICE/sidplayfp can load it. Play at 50Hz (PAL).
- Offline `renderWav` must run in Node **without** a browser or AudioContext (needed by `scripts/smoke-test.js`).
- You may vendor Hermit jsSID 0.9.1 (WTFPL) already copied to `vendor/jsSID.js` (credits: Mihaly Horvath / Hermit, http://hermit.sidrip.com). It currently assumes AudioContext; if you use it, wrap/extract the chip+CPU so Node render works. GPL/MIT/WTFPL licenses only; keep LICENSE files.
- Prefer getting Node WAV + PSID solid over a perfect 6502 reSID port.

## Agent B — renderer UI

Files under `renderer/` only: at least `index.html`, `styles.css`, `app.js`. May add `worklet/` and fonts (OFL/SIL only).

Load the SID engine with a script tag (relative): `../lib/sid/index.js` (depends on Agent A having written it; if missing, app.js should still render the UI and show a status error, not crash).

On load: call `window.sidgen.getDemoSong()`, create a SidEngine session, draw UI, do **not** autoplay until the user hits Play (but **do** autoplay after a successful Generate).

UI must include:

- C64 palette (`#0010a0`, `#4488ff`, `#a0c8ff`, `#ffffff`), PETSCII-like or pixel monospaced font
- Title “SID DEMO COMPOSER”
- Animated raster bars
- Sine scroller with song title + style + “ORIGINAL TUNE — NOT A RIP”
- Prompt textarea (placeholder: `mörk Rob Hubbard-aktig låt, 140 bpm`)
- Style presets as buttons or a select: Triad intro, Fairlight crack-intro, CORE demo, Hubbard, Galway, Hülsbeck, Demoscene (values = style ids above)
- Tempo numeric control
- Buttons: Generera, Spela, Stoppa, Exportera .sid, Exportera WAV
- Status line (Idle / Genererar… / Spelar / Fel)
- 3 per-voice oscilloscopes (from `session.getVoiceWaveforms`)
- Tracker/pattern view, 3 columns, current row highlighted, scrolls with playback
- ADSR / gate / waveform meters from `session.getState()`

Playback: request a user-gesture AudioContext, pull PCM via `session.renderSamples` in a ScriptProcessor or AudioWorklet at 44100 Hz, advancing the player in lockstep. Play/Stop controls the session and audio.

Use only `window.sidgen.*` for IPC (see below). Do not use `require` in the renderer. Do not start a web server.

## Agent C — Electron main, preload, compose, scripts

### `main/preload.js`

`contextBridge.exposeInMainWorld('sidgen', { ... })`:

```js
window.sidgen.compose({ prompt, style, tempoBpm }) -> Promise<song>
window.sidgen.getDemoSong() -> Promise<song>
window.sidgen.exportSid(song) -> Promise<{ ok, path? }>
window.sidgen.exportWav(song) -> Promise<{ ok, path? }>
```

### `main/main.js`

- BrowserWindow loading `renderer/index.html`, title `SID Demo Composer`, ~1280x800, C64 blue background, `nodeIntegration: false`, `contextIsolation: true`, `preload` = `main/preload.js`
- IPC handlers matching the channels (use these exact names):
  - `sidgen:compose`
  - `sidgen:getDemoSong`
  - `sidgen:exportSid`
  - `sidgen:exportWav`
- `getDemoSong` reads `lib/demo-song.json` (repair/validate first)
- `exportSid` / `exportWav` show a Save dialog and write bytes from `SidEngine.buildPsid` / `SidEngine.renderWav`
- `compose` implemented in `main/compose.js`

### `main/compose.js`

```js
composeSong({ prompt, style, tempoBpm }) -> Promise<song>
```

- Spawn `claude` (`C:\Users\OscarNiklasson\.local\bin\claude.exe` or PATH) as:
  `claude -p --output-format text --dangerously-skip-permissions "<prompt>"`
- Timeout at least 4 minutes
- Composition prompt MUST include `styleGuide(style)` from song-schema, demand a single JSON object (strip markdown fences), demand an **original** tune (no rips / known SID melodies), the exact schema, 3-voice demo writing, tempo 120–150 unless the user overrides, and the style’s tricks (50Hz arps, punchy bass, filter sweeps, PWM, hard-restart drums, etc.)
- validate → repair → if still invalid, retry `claude -p` **once** with the errors
- On failure throw a clear Error; main should return `{ error: message }` on the IPC so the UI keeps the previous/demo song

### `scripts/create-shortcut.js`

Create `%USERPROFILE%\Desktop\SID Demo Composer.lnk` (and Start Menu if easy) pointing at a launcher in the project (`SID Demo Composer.cmd` or `.vbs`) that starts the Electron app **without** leaving a console window, using local `node_modules\electron`. Window title / shortcut name: **SID Demo Composer**.

### `scripts/smoke-test.js`

Must:

1. `require` demo song, `validate` (ok), `repair`
2. `SidEngine.buildPsid(demo)` — bytes 0–3 are `PSID`; write `sample.sid` in the project root
3. `SidEngine.renderWav(demo, 2)` — write `C:\Users\OscarNiklasson\sidgen\sample.wav`; assert size plausible and **not silent** (peak absolute sample > 0.01 or RMS > 0.001)
4. Exit 1 on failure, 0 on success, print a short report

Optional: a `--generate` flag that calls `composeSong` with a short Triad prompt and writes `sample-generated.json`.

### package.json

Set `"main": "main/main.js"`. Scripts already: `start` = `electron .`, `smoke` = `node scripts/smoke-test.js`, `shortcut` = `node scripts/create-shortcut.js`. You may `npm install` in the project (not global). Pin electron (33.x is already listed). Do not `git push`. You may `git init` and make a local commit only if Agents A and B have finished and smoke passes; otherwise leave git to the integration pass.

## When you are done

Append a short section to `BUILD_STATUS.md` (do not write the line `DONE`; integration will do that) named after your agent (A/B/C) listing files written and any issues.
