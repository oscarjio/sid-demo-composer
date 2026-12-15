# SID Demo Composer

A Windows desktop app (Electron) that composes original Commodore 64 SID tunes with Claude and plays them right away through a SID-style software synth, with a C64 crack-intro look: raster bars, sine scroller, oscilloscopes and a tracker view.

![SID Demo Composer playing a song from the library](docs/screenshots/01-player.png)

## Features

- **Generate** an original tune from a prompt and a style preset (Triad intro, Fairlight crack-intro, CORE demo, Hubbard, Galway, Hülsbeck, Demoscene).
- **Song length**: set a minimum length in seconds (default 60). Claude writes a set of distinct patterns and the app arranges them into a full song with an intro, key changes and breakdowns.
- **Live activity view**: see what Claude is doing while it composes: model, title, instruments, each pattern as it is written, the raw streamed output, time, tokens and cost. Generation can be cancelled.
- **Library**: save songs under a name of your own or a suggested one (Claude's own title, a 🎲 random demoscene name or one of several suggestions). Saved songs are listed in the app; click to play, rename or delete. Songs are stored as JSON files in `songs/`.
- **Export** to `.sid` (PSID, plays in VICE/sidplayfp, up to about 40 s fits in C64 memory) or WAV (full song length).

## Screenshots

Generating a tune: the AKTIVITET panel shows each step Claude takes, and LIVE shows the text as it streams in.

![Generating a new tune with the live activity view](docs/screenshots/02-generating.png)

Saving to the library: Claude's own title is suggested, with random demoscene-style names below.

![Save dialog with name suggestions](docs/screenshots/04-save-dialog.png)

## Requirements

- Windows, Node.js and npm for the first `npm install`. The pixel font is bundled, so the app runs offline.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) installed (`%USERPROFILE%\.local\bin\claude.exe` or on `PATH`) and logged in. Only needed to generate; playback works without it.

## Install and run

```
git clone https://github.com/oscarjio/sid-demo-composer.git
cd sid-demo-composer
npm install
npm start
```

`npm run shortcut` writes the launcher `SID Demo Composer.vbs` (no console window) and adds Desktop and Start Menu shortcuts.

If the window never appears, the environment variable `ELECTRON_RUN_AS_NODE` is probably set (some editors and tools set it). The launcher and `Starta-debug.cmd` clear it; `Starta-debug.cmd` also writes `start-log.txt`.

## How generation works

The main process runs `claude -p --model haiku --tools "" --output-format stream-json` with the prompt on stdin and asks for a compact text format (SIDCOMPACT). `lib/compact-song.js` expands it into the internal song JSON, `lib/song-schema.js` validates and repairs it, and `lib/arrange.js` builds the full-length arrangement. A typical generation takes about 1.5 minutes.

## Layout

```
main/       Electron main process: window, IPC, Claude call (compose.js), song library (library.js)
renderer/   UI: app.js (player, visuals), library-ui.js (library, save dialog, activity log), names.js
lib/        song format, validation, arrangement, SID-style synth and PSID export (lib/sid)
scripts/    smoke test and shortcut creation
```

`npm run smoke` renders the demo song to `sample.wav` and `sample.sid` and checks them.

## Notes

The synth is a SID-style software synth (waveforms, ADSR, PWM, noise, filter) driven by a 50 Hz tracker, not a cycle-accurate reSID. Exported `.sid` files replay dumped SID registers with a small 6502 routine.

The Press Start 2P font in `renderer/fonts` is under the SIL Open Font License 1.1.

`vendor/jsSID.js` is jsSID 0.9.1 by Mihaly Horvath (Hermit), WTFPL, kept for reference and not used at runtime.

## License

MIT
