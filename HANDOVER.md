# SID Demo Composer — handover

Windows desktop app (Electron) that composes original C64 SID tunes with Claude and plays them immediately with a SID-style chip emulator.

## Location

`C:\dev\sidgen`

## How to start

- Double-click **SID Demo Composer** on the Desktop, or in the Start Menu. Both shortcuts point to `C:\dev\sidgen\SID Demo Composer.vbs`.
- If nothing opens, run `Starta-debug.cmd` and read `start-log.txt`. The launcher clears `ELECTRON_RUN_AS_NODE`, which otherwise makes Electron exit silently.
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
cd C:\dev\sidgen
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
- GitHub: https://github.com/oscarjio/sid-demo-composer (public). Saved songs (`songs/`) and generated WAV/SID files are not committed.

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

## Library, length and activity view (Dec 2026)

- **Spara i bibliotek** saves the current song as `songs/<id>.json`. The name defaults to Claude's title; the 🎲 button and the chips give demoscene-style names (`renderer/names.js`). The BIBLIOTEK panel lists saved songs: click to play, ✎ rename, ✕ delete (click twice).
- **LÄNGD S** sets the minimum song length (30–600 s, default 60, remembered). `lib/arrange.js` turns Claude's patterns into a full arrangement: intro without lead, the original sequence, key changes (+5, +2, +7), breakdowns with only bass and drums or without bass. The loop restarts after the intro.
- The AKTIVITET panel shows the generation live: model, each SIDCOMPACT line as a step (title, instruments, patterns, order), the raw streamed text, then parse, validation, arrangement, time, tokens and cost. Claude is run with `--output-format stream-json --verbose --include-partial-messages`; older CLIs fall back to plain text. **Avbryt** kills the running `claude` process.
- WAV export renders the whole song (max 10 min). `.sid` export holds as much as fits in C64 memory, about 40 s.
- Thinking is off by default (`--settings {"alwaysThinkingEnabled":false}` and `MAX_THINKING_TOKENS=0`); with it on, Claude spent about 150 s reasoning before writing. The checkbox LÅT CLAUDE TÄNKA turns it on and raises the timeout to 6 minutes.
