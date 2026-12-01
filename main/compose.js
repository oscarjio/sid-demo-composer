'use strict';

const { spawn } = require('child_process');
const path = require('path');
const { validate, repair, styleGuide } = require('../lib/song-schema');

const CLAUDE_PATH = 'C:\\Users\\OscarNiklasson\\.local\\bin\\claude.exe';
const TIMEOUT_MS = 8 * 60 * 1000; // 8 minutes

function findClaude() {
  // Try the known path first, then fall back to PATH
  const fs = require('fs');
  if (fs.existsSync(CLAUDE_PATH)) return CLAUDE_PATH;
  return 'claude';
}

function buildPrompt(userPrompt, style, tempoBpm) {
  const guide = styleGuide(style);
  const bpmNote = tempoBpm ? `The tempo should be exactly ${tempoBpm} BPM.` : 'Tempo should be 120â€“150 BPM unless the user specifies otherwise.';

  return `You are a C64 SID tracker composer. Compose an ORIGINAL SID tune in JSON format.

STYLE: ${style}
STYLE GUIDE: ${guide}

USER REQUEST: ${userPrompt || 'Create an original demo tune in this style.'}
${bpmNote}

CRITICAL RULES:
- Output ONLY a single JSON object â€” no markdown fences, no explanation, no commentary.
- The tune MUST be completely original. Do NOT copy, transcribe, or quote any known SID tunes, game music, demo music, or copyrighted melodies. Create new melodies from scratch.
- Write for exactly 3 SID voices: voice 0 = bass, voice 1 = chords/arpeggios, voice 2 = lead melody.
- Use real SID demo techniques: 50Hz arpeggio tables, punchy bass with hard restart, filter sweeps, PWM pads, vibrato, noise+hard-restart drums on a free voice slot.
- Include at least 4 order positions (intro-verse-chorus-verse or similar structure).
- Patterns should have 32 or 64 rows each.

EXACT JSON SCHEMA (follow precisely):
{
  "title": "string â€” original tune name",
  "author": "SID Demo Composer",
  "style": "${style}",
  "tempoBpm": <number 80â€“200>,
  "speed": <integer 1â€“16, typically 2â€“4>,
  "restart": <order index to loop to, usually 0 or 1>,
  "filter": { "mode": "lowpass"|"highpass"|"bandpass"|"off", "resonance": <0â€“15>, "cutoff": <0â€“2047> },
  "instruments": [
    {
      "id": <1â€“99>,
      "name": "string",
      "waveform": "tri"|"saw"|"pulse"|"noise"|"saw+tri"|"pulse+tri"|"pulse+saw",
      "ad": <0â€“255, attack nybble<<4 | decay nybble>,
      "sr": <0â€“255, sustain nybble<<4 | release nybble>,
      "pulseWidth": <0â€“4095>,
      "pwm": { "depth": <number>, "speed": <number> } | null,
      "vibrato": { "depth": <number>, "speed": <number> } | null,
      "hardRestart": <boolean>,
      "filter": <boolean>,
      "arpeggio": [<semitone offsets>] | null
    }
  ],
  "patterns": [
    {
      "id": <0â€“255>,
      "rows": <16, 32, or 64>,
      "tracks": [
        [ { "note": "C-2"|"C#3"|"---"|"===", "ins": <id or null>, "cmd": <string or null> }, ... ],
        [ ... ],
        [ ... ]
      ]
    }
  ],
  "order": [<patternId>, ...]
}

NOTES ON NOTES: Use format like "C-2", "C#3", "A-4", "---" (rest/hold), "===" (gate off/release).
Valid note range: C-1 through B-6. Sharps only (no flats). "---" = rest, "===" = release gate.

DEMO TIPS for ${style}:
- Bass: sawtooth waveform, hardRestart:true, short attack (ad: 0x00 or 0x01), mid release (sr: 0xC8 or 0xF8), filter:true
- Arpeggio: pulse or tri waveform, arpeggio array like [0,4,7] or [0,3,7] for minor, hardRestart:true, short notes
- Lead: triangle or pulse waveform, vibrato, medium attack/decay for expressiveness
- Drums: noise waveform on a voice, hardRestart:true, very short decay (sr: 0x80 or 0x90)
- Use cmd fields like "F480" to set filter cutoff, "T136" to set tempo mid-song

Output the JSON object now, starting with { and ending with }:`;
}

function extractJson(text) {
  // Strip markdown fences if present
  text = text.replace(/^```[a-z]*\n?/m, '').replace(/\n?```\s*$/m, '').trim();

  // Find the first { and last }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('No JSON object found in Claude output');
  }
  return text.slice(start, end + 1);
}

function runClaude(prompt) {
  return new Promise((resolve, reject) => {
    const claudeExe = findClaude();
    const child = spawn(claudeExe, [
      '-p',
      '--output-format', 'text',
      '--dangerously-skip-permissions',
      prompt
    ], {
      timeout: TIMEOUT_MS,
      windowsHide: true,
      env: { ...process.env }
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Claude timed out after 8 minutes'));
    }, TIMEOUT_MS);

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(`Claude exited with code ${code}. stderr: ${stderr.slice(0, 500)}`));
      } else {
        resolve(stdout);
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to spawn claude: ${err.message}`));
    });
  });
}

async function composeSong({ prompt, style = 'triad-intro', tempoBpm } = {}) {
  const compositionPrompt = buildPrompt(prompt, style, tempoBpm);

  let output;
  try {
    output = await runClaude(compositionPrompt);
  } catch (err) {
    throw new Error(`Generation failed: ${err.message}`);
  }

  let jsonStr;
  try {
    jsonStr = extractJson(output);
  } catch (err) {
    throw new Error(`Could not extract JSON from Claude output: ${err.message}\nOutput preview: ${output.slice(0, 300)}`);
  }

  let song;
  try {
    song = JSON.parse(jsonStr);
  } catch (err) {
    throw new Error(`JSON parse error: ${err.message}\nJSON preview: ${jsonStr.slice(0, 300)}`);
  }

  // Apply requested tempoBpm override if provided
  if (tempoBpm && typeof tempoBpm === 'number') {
    song.tempoBpm = tempoBpm;
  }

  const { ok, errors } = validate(song);
  if (!ok) {
    // Retry once with the validation errors
    const retryPrompt = compositionPrompt +
      `\n\nYour previous attempt had these validation errors:\n${errors.join('\n')}\nPlease fix them and output a valid JSON object:`;

    let retryOutput;
    try {
      retryOutput = await runClaude(retryPrompt);
    } catch (err) {
      // Repair and return best-effort
      return repair(song);
    }

    let retryJsonStr;
    try {
      retryJsonStr = extractJson(retryOutput);
      song = JSON.parse(retryJsonStr);
    } catch {
      // Fall back to repair of original
    }
  }

  // Always repair to ensure all fields are valid
  return repair(song);
}

module.exports = { composeSong };
