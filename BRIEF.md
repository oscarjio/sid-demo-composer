# SID Demo Composer — build brief

Build a complete, working Windows desktop app in this directory:
`C:\Users\OscarNiklasson\sidgen`

You are already in that directory. Implement everything below. Do not push to GitHub. Do not add a git remote. Local commits only. Do not install any global npm packages (`npm install` in this project folder is fine). Do not use `python`/`python3` (they are broken Store stubs); Node is available (v24). Claude Code CLI is at `C:\Users\OscarNiklasson\.local\bin\claude.exe` and is logged in.

When completely finished, write `BUILD_STATUS.md` in this folder with:
- first line exactly: `DONE`
- then a summary: what was built, how to start the app, shortcut path, commit hash, what was verified, known limitations, and approximate generation time if you ran a generation.

Write progress notes into `BUILD_STATUS.md` as you go (without the DONE line until finished). Also append key steps to `build-progress.log`.

---

## Product

Name: **SID Demo Composer**

A real Electron desktop app with its own native window (not a browser page, not a local web server the user has to open). The user types a prompt, picks a demoscene style, clicks Generate, and the app composes an original C64 SID tune via Claude (`claude -p`) and **plays it immediately** with a real 6502 + SID chip emulator in the renderer (Web Audio / AudioWorklet). Visuals look like a C64 crack-intro / demo: PETSCII-ish font, blue palette, raster bars, sine scroller with the song title, per-voice oscilloscopes, scrolling tracker/pattern view, ADSR / register meters.

Inspiration (ORIGINAL compositions only — never copy or transcribe copyrighted SID tunes, HVSC rips, or recognizable melodies from games/demos):
Classic crack-intro and demo music in the spirit of groups like **Triad**, **CORE**, **Fairlight**, and composers **Rob Hubbard**, **Martin Galway**, **Chris Hülsbeck**. Think: fast 50 Hz arpeggio chords, punchy driving basslines, sweeping resonant filters, PWM pads, noise + hard-restart drums, echo via a delayed voice, tempo about 120–150 BPM, catchy leads.

---

## Architecture

```
sidgen/
  package.json
  main.js                 # Electron main process
  preload.js              # contextBridge IPC
  renderer/
    index.html
    styles.css
    app.js                # UI, playback control, visuals
    worklet/              # AudioWorklet if used
  lib/
    compose.js            # spawn claude -p, parse/validate/repair JSON, retry once
    song-schema.js        # JSON schema + validator + auto-repair
    sid-file.js           # song JSON -> valid PSID (.sid) bytes (player + data)
    player-6502.js        # 6502 music player routine (machine code bytes) used in .sid
    demo-song.json        # fallback demo tune (original, Triad-intro vibe)
    wav-export.js         # offline render song JSON -> PCM WAV (also used by smoke test)
  vendor/                 # vendored JS 6502+SID emulator (MIT or GPL-compatible, keep LICENSE)
  scripts/
    smoke-test.js         # headless verification (see Verify section)
    create-shortcut.js    # creates Desktop + Start Menu shortcuts
  assets/icon.ico         # simple C64-ish icon if you can generate one; else skip
  HANDOVER.md
  BRIEF.md                # this file, keep it
```

### Electron main process

- BrowserWindow, nodeIntegration off, contextIsolation on, preload.
- IPC:
  - `compose` ({ prompt, style, tempo }) -> calls compose.js, returns song JSON or error
  - `exportSid` / `exportWav` -> show save dialog, write file
  - `getDemoSong` -> demo-song.json
  - optional `renderWavBuffer` for tests
- Window title: `SID Demo Composer`
- Start maximized or a comfortable size (~1280x800), background `#0010a0` / C64 blue.
- App must work offline for playback of the demo song (generation requires `claude`).

### Composition (`lib/compose.js`)

Spawn `claude` (resolve via PATH or `C:\Users\OscarNiklasson\.local\bin\claude.exe`) non-interactively:

```
claude -p --output-format text --dangerously-skip-permissions "<composition prompt>"
```

The composition prompt MUST:
- Ask for a **single JSON object** only (no markdown fences if possible; you must still strip fences if present).
- Include the selected style guide (see presets).
- Demand an **original** tune, not a copy of any known SID.
- Specify the exact JSON schema (voices, patterns, order, instruments).
- Request 3 SID voices used musically: bass, arpeggio/chords, lead (drums may be scheduled on a voice via instrument tables when a voice is free, typically mixed into bass or a pattern column).
- Request typical demo tricks encoded in instruments: PWM, filter cutoff/resonance sweeps, vibrato, hard restart, fast arpeggio tables, noise drums.

After output:
1. Extract JSON.
2. Validate against schema.
3. Auto-repair minor issues (missing fields, out-of-range ADSR, empty patterns).
4. If still invalid, retry `claude -p` **once** with the validation errors.
5. If still failing, return a clear error; the UI should keep the previous/demo song playable.

Timeout: at least 3–4 minutes for generation (Claude can be slow). Show status in the UI.

### Song JSON schema (define precisely in song-schema.js)

Suggested shape (you may refine, but keep it consistent and documented in HANDOVER.md):

```json
{
  "title": "string",
  "author": "SID Demo Composer",
  "style": "triad-intro",
  "tempoBpm": 135,
  "speed": 2,
  "restart": 0,
  "filter": { "mode": "lowpass", "resonance": 10, "cutoff": 20 },
  "instruments": [
    {
      "id": 1,
      "name": "bass",
      "waveform": "saw",
      "ad": 0x00,
      "sr": 0xF8,
      "pulseWidth": 0x800,
      "pwm": { "depth": 0, "speed": 0 },
      "vibrato": { "depth": 0, "speed": 0 },
      "hardRestart": true,
      "filter": true,
      "arpeggio": null
    }
  ],
  "patterns": [
    {
      "id": 0,
      "rows": 64,
      "tracks": [
        [ { "note": "C-2", "ins": 1, "cmd": null } ]
      ]
    }
  ],
  "order": [0, 1, 0, 2]
}
```

Notes like `C-2`, `C#3`, `---`, `===` (release/gate off). 3 tracks per pattern. `cmd` optional (e.g. filter cutoff change). Include enough patterns for a short but musical loop (at least 4 order positions, verses/chorus or intro-main-break-main). Default tempo 120–150.

### Playback — real SID emulation (required)

Do **not** fake this with simple Web Audio oscillators.

Vendor a real JS/WASM SID + 6502 (or a SID emulator driven by your player at 50 Hz register writes) under `vendor/`, MIT or GPL-compatible, include its license. Reasonable choices: jsSID, WebSID, reSID-wasm, or another well-known open implementation. If you use register-write playback (player in JS writing SID registers every CIA tick) that is acceptable **if the sound chip itself is a real SID emulation** (waveforms, ADSR envelope, analog filter, sync/ring if possible).

Play via Web Audio / AudioWorklet. Hitting Play (or automatic play when generation finishes) must start audio immediately.

Also implement **offline render** in Node (`lib/wav-export.js` + `scripts/smoke-test.js`) using the same player/emulator so we can write a WAV without opening the window and assert it is not silent (RMS or peak above a small threshold).

### PSID export

`lib/sid-file.js` must produce a valid **PSID** file:
- Magic `PSID` at offset 0
- Correct header (version 2 or 3 is fine), data offset, load/init/play addresses, songs=1, start song=1, name/author/copyright ASCII fields
- A small 6502 init/play routine + packed song data
- Play called at 50 Hz (CIA) or as declared in the header flags
- The file should be loadable in VICE / sidplayfp in principle

The 6502 player should implement: note trigger, ADSR/waveform/pulse, hard restart, arpeggio table, PWM, vibrato, simple filter sweeps, and drum instruments via noise/waveform tables. Keep it robust rather than enormous.

### UI (renderer)

C64 look:
- Palette: classic blue/light-blue/white (`#0010a0`, `#4488ff`, `#a0c8ff`, `#ffffff`), maybe a touch of magenta/green raster bars
- PETSCII-like or monospaced pixel font (bundle a free font, e.g. C64 Pro Mono / Press Start 2P / another OFL/SIL font, or a CSS approximation)
- Top: title “SID DEMO COMPOSER” and a **sine scroller** with the current song title + style + “ORIGINAL TUNE — NOT A RIP”
- Animated **raster bars** in the background
- Prompt textarea (placeholder e.g. `mörk Rob Hubbard-aktig låt, 140 bpm` or `Triad-style crack intro, fast arp, punchy bass`)
- Style preset buttons/dropdown:
  - Triad intro
  - Fairlight crack-intro
  - CORE demo
  - Hubbard
  - Galway
  - Hülsbeck
  - Demoscene (generic)
- Tempo control (default from preset, user-adjustable)
- Buttons: Generate, Play, Stop, Export .sid, Export WAV
- Status line: Idle / Generating… / Playing / Error (Swedish or English is fine; Swedish labels welcome)
- Per-voice oscilloscopes (3)
- Tracker/pattern view that scrolls with playback (3 columns, current row highlighted)
- ADSR / gate / waveform meters or SID register readout
- After Generate succeeds, **auto-play** the new song

### Style guides (embed in the Claude composition prompt)

- **Triad intro:** tight 50 Hz major/minor arpeggio chords, walking or pumping bass eighths, short catchy lead motifs, bright filter opens on the chorus, snare-like noise hits, 128–140 BPM, confident crack-intro energy.
- **Fairlight crack-intro:** driving ostinato bass, glittering arps, slightly darker minor key, tight drums, memorable hook, 130–145 BPM.
- **CORE demo:** bigger “demo part” arrangement, more filter movement, dramatic breaks, thicker PWM pad if a voice can spare it, 125–140 BPM.
- **Hubbard:** heroic/melodic lead, busy bass, strong motifs, 130–150 BPM (original, not commando/monty).
- **Galway:** ornate arpeggios, elegant phrasing, clean counterpoint.
- **Hülsbeck:** warm, rounded leads, tuneful, slightly softer articulations, still SID-faithful.
- Always: original melody, 3-voice writing that actually sounds full, not random notes.

### Fallback demo song

Ship `lib/demo-song.json`: an original short loop in Triad-intro style (bass + arpeggio + lead + some drums). The app must open and play this immediately without calling Claude. Use this for smoke tests.

---

## Packaging / shortcut (required)

- `npm` scripts:
  - `start` / `npm start` -> `electron .`
  - `smoke` -> `node scripts/smoke-test.js`
  - `shortcut` -> `node scripts/create-shortcut.js`
- Create a Desktop shortcut named **SID Demo Composer** (and if possible a Start Menu shortcut) pointing at a launcher that opens the Electron app window. Prefer a small `SID Demo Composer.vbs` or `.cmd` launcher in the project that starts Electron without leaving a console window, and a `.lnk` on the Desktop (`%USERPROFILE%\Desktop\SID Demo Composer.lnk`).
- If `electron-builder` can produce a portable exe in a reasonable time without extra global installs, do that too (`dist/SID Demo Composer.exe` or similar) and point the shortcut at it. If electron-builder is too heavy or fails, the shortcut to `npx electron` / local `node_modules/electron` launcher is acceptable — do not get stuck on packaging.
- Pin the Electron version in package.json (a current stable, e.g. 33–39).

---

## Git

```
git init
git add .
git commit -m "Initial SID Demo Composer desktop app"
```

No `git remote`, no `git push`. If user.name/email missing, set **local** (not global) repo identity to `Oscar Niklasson` / `oscar.niklasson@jio.se`.

---

## HANDOVER.md

Write a clear HANDOVER.md: how it works, how to start, how generation calls `claude -p`, schema, how to export, limitations (generation time, need to be logged into Claude Code), next steps.

---

## Verify (you must run these before DONE)

1. `npm install` succeeds.
2. `node scripts/smoke-test.js`:
   - Loads demo song, validates JSON
   - Builds a `.sid` and asserts bytes 0–3 are `PSID`
   - Offline-renders at least 2 seconds of WAV from the demo song, asserts file size is plausible and audio is **not silent** (peak or RMS threshold)
   - Writes `C:\Users\OscarNiklasson\sidgen\sample.wav` (and optionally `sample.sid`)
3. If feasible, launch the app briefly (`electron .`) and confirm the process starts; then quit it (do not leave it running). If a headless launch is awkward on Windows, at least ensure main.js loads and the shortcut is created.
4. One **real** generation: run compose.js (or a small script) with style `triad-intro` and prompt like `kort original crack-intro, 136 bpm, punchig bas och snabba arpeggion`. Assert returned JSON validates. Save it as `sample-generated.json`. Record how long it took. If generation fails (auth/quota/timeout), document it in BUILD_STATUS.md but still finish the app with the demo song working.
5. Shortcut exists on the Desktop.

Do not delete BRIEF.md. Do not push. Finish with `DONE` on the first line of BUILD_STATUS.md.

---

## Implementation rule (mandatory)

Implement INCREMENTALLY. Write one file or a small batch of files per turn with the Write/Edit tools. Never generate the entire application in a single model response. Stay well under 32,000 output tokens every turn. After writing a batch, continue with the next files until the whole brief is done, then run Verify, then write DONE as the first line of BUILD_STATUS.md.
