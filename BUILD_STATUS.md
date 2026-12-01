DONE

SID Demo Composer is usable on JobbdatorON.

## What works
- Electron desktop app, window title "SID Demo Composer"
- Desktop + Start Menu shortcuts
- Demo song "Azure Crack" (Triad-intro style) plays and exports
- Smoke test: 17/17 — valid PSID magic, non-silent sample.wav
- UI: C64 look, raster bars, sine scroller, oscilloscopes, tracker, style presets (Triad/Fairlight/CORE/Hubbard/Galway/Hülsbeck/Demoscene)
- Compose path wired to `claude -p` with validate/repair/retry, 8 minute timeout

## What does not (yet)
- A live `claude -p` generation timed out at 4 min and again at 8 min (no sample-generated.json). The demo song and UI still work. Try Generera in the app, or `node scripts/smoke-test.js --generate`.
- Agent A hung; SID engine was supplied as a SID-style software synth (not cycle-accurate reSID). Exported PSID uses a 6502 routine that replays dumped registers.
- No portable electron-builder .exe yet (shortcut to local Electron is enough).

## Paths
- Project: C:\Users\OscarNiklasson\sidgen
- Shortcut: Desktop "SID Demo Composer.lnk" (OneDrive Skrivbordet) and Start Menu
- Sample WAV: C:\Users\OscarNiklasson\sidgen\sample.wav
- Sample SID: C:\Users\OscarNiklasson\sidgen\sample.sid

## How to start
Double-click the Desktop shortcut, or run "SID Demo Composer.vbs", or `npm start` in the project folder.
