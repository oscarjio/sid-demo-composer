# SID Demo Composer — handover

Windows desktop app (Electron) that composes original C64 SID tunes with Claude and plays them immediately with a SID-style chip emulator.

## Location

`C:\Users\OscarNiklasson\sidgen`

## How to start

- Double-click **SID Demo Composer** on the Desktop, or in the Start Menu.
- Or run `SID Demo Composer.vbs` in the project folder (no console window).
- Or, in the project folder: `npm start`

The window title is **SID Demo Composer**.

## How it works

1. The UI (C64 look: raster bars, sine scroller, oscilloscopes, tracker) loads a bundled demo song, **Azure Crack**, in Triad-intro style. Press **Spela** to hear it. Generation is not required for playback.
2. Choose a style (Triad intro, Fairlight crack-intro, CORE demo, Hubbard, Galway, Hülsbeck, Demoscene), type a prompt, optionally set tempo, and click **Generera**.
3. The Electron main process runs `claude -p` (Claude Code CLI, must be logged in) and asks for a single song JSON: 3 voices, instruments (PWM, filter, hard restart, arpeggios, drums), patterns and order list. The JSON is validated and repaired via `lib/song-schema.js`. One retry on invalid output. Timeout is 8 minutes.
4. When generation succeeds the new song auto-plays. Export **.sid** (PSID, for VICE/sidplayfp) or **WAV**.

## Requirements

- Claude Code CLI at `%USERPROFILE%\.local\bin\claude.exe`, logged in (`claude auth login`).
- Node.js is already used via the project-local Electron binary. No global installs needed after the first `npm install` (already done).

## Useful commands

```
cd C:\Users\OscarNiklasson\sidgen
npm start
npm run smoke
npm run shortcut
node scripts/smoke-test.js --generate
```

`npm run smoke` writes `sample.wav` and `sample.sid` in the project folder and checks that the WAV is not silent and the SID file starts with `PSID`.

## Limitations

- Composition needs a working Claude login and can take several minutes.
- The bundled player is a SID-style software synth + 50 Hz tracker (waveforms, ADSR, PWM, noise, filter), not a cycle-accurate reSID. Exported `.sid` files use a small 6502 play routine that replays dumped SID registers (PSID header is valid).
- ScriptProcessorNode is used for audio (fine in Electron).
- Do not `git push` unless Oscar asks. This repo is local only.

## Next steps

- Tighten the 6502 player so VICE playback is musically identical to the in-app synth.
- Optional electron-builder portable `.exe`.
- AudioWorklet instead of ScriptProcessorNode.

## Generation (updated)

Claude is asked for a compact text format (SIDCOMPACT, ~2 KB) instead of a 15–40 KB JSON song. `lib/compact-song.js` expands it to the internal JSON and validates it.

The app calls `claude -p --model haiku --output-format text --tools ""` with the prompt on stdin. Timeout is 3 minutes; on timeout or parse error it retries once with a shorter request on Haiku. Status in the UI: "Komponerar… x s".

Measured wall times for `npm run smoke -- --generate` (Europe/Stockholm):
- haiku + triad-intro: 86.2 s, "Neon Crack", loop 3.84 s
- haiku + fairlight-crack: 93.5 s, "CrackSurge", loop 7.68 s
- sonnet + triad-intro (earlier): timed out at 180 s

Use `--model sonnet` or `--style fairlight-crack` to try others:
`node scripts/smoke-test.js --generate --style triad-intro --model haiku --wav generated.wav`
