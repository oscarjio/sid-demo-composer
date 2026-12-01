'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const { validate, repair, styleGuide } = require('../lib/song-schema');
const { tryParse, songDurationSec } = require('../lib/compact-song');

const CLAUDE_PATH = 'C:\\Users\\OscarNiklasson\\.local\\bin\\claude.exe';
const TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes
const DEFAULT_MODEL = 'haiku';

function findClaude() {
  if (fs.existsSync(CLAUDE_PATH)) return CLAUDE_PATH;
  return 'claude';
}

function formatSpec() {
  return `Output ONLY SIDCOMPACT text. No markdown fences, no JSON, no commentary.

FORMAT:
TITLE <name>
STYLE <style-id>
TEMPO <bpm>
SPEED <1-4, typically 2>
RESTART <order index, usually 0>
FILTER lp|hp|bp|off <resonance 0-15> <cutoff 0-2047>
INS <id> <name> <wave> <ad_hex> <sr_hex> <pulseWidth> [hr] [filt] [arp=0,3,7] [pwm=depth,speed] [vib=depth,speed]
PAT <id> <rows 16 or 32>
B: <tokens>
A: <tokens>
L: <tokens>
ORDER <id> <id> ...

WAVES: saw tri pulse noise saw+tri pulse+tri pulse+saw
FLAGS: hr = hard restart, filt = routed through filter
TOKENS (one per row, space-separated, exactly <rows> tokens):
  .          rest/hold
  ===        gate off
  C-2        note (C-1..B-6, sharps as C#3)
  C-2:1      note + instrument id
  C-2:1:F18  note + instrument + command (Fxx cutoff, Txxx tempo)

VOICES: B=bass  A=chords/arp  L=lead (put kick/snare noise hits on a free slot, often A or L rests)
Write 4-8 patterns, 16 or 32 rows each, 4-8 order positions. Keep it a tight loop.`;
}

function buildPrompt({ prompt, style, tempoBpm, short }) {
  const guide = styleGuide(style);
  const bpm = tempoBpm
    ? `Tempo MUST be ${tempoBpm} BPM.`
    : 'Tempo 120-150 BPM unless the user says otherwise.';
  const size = short
    ? 'SHORT MODE: exactly 4 patterns, 16 rows each, 4 order positions. Be brief.'
    : 'Write 4-6 patterns of 32 rows (16 is ok), and 4-8 order steps.';

  return `You are a C64 SID tracker composer. Compose an ORIGINAL short SID loop.

STYLE: ${style}
STYLE GUIDE: ${guide}

USER REQUEST: ${prompt || 'Original demo tune in this style.'}
${bpm}
${size}

RULES:
- Completely original melody. Do NOT copy or quote known SID, game, or demo tunes.
- 3 voices: pumping/driving bass, 50Hz arpeggio chords, catchy lead. Noise drums with hard restart. Filter sweeps, PWM, punchy bass.
- ${formatSpec()}

Start with TITLE and end with the ORDER line. Output now:`;
}

function extractJsonObject(text) {
  const stripped = text.replace(/^```[a-z]*\n?/im, '').replace(/\n?```\s*$/m, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(stripped.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseClaudeOutput(output) {
  const compactTry = tryParse(output);
  if (compactTry.ok) return { song: compactTry.song, via: 'compact' };

  const json = extractJsonObject(output);
  if (json) {
    const repaired = repair(json);
    const v = validate(repaired);
    if (v.ok || repaired.title) return { song: repaired, via: 'json', errors: v.errors };
  }

  const err = compactTry.errors && compactTry.errors.length
    ? compactTry.errors.join('; ')
    : 'no SIDCOMPACT or JSON song found';
  const preview = String(output || '').slice(0, 400);
  throw new Error(`Could not parse Claude output (${err}). Preview: ${preview}`);
}

function runClaude(prompt, { model = DEFAULT_MODEL, timeoutMs = TIMEOUT_MS, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const claudeExe = findClaude();
    const args = [
      '-p',
      '--model', model,
      '--output-format', 'text',
      '--tools', ''
    ];
    const child = spawn(claudeExe, args, {
      windowsHide: true,
      env: { ...process.env },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    const t0 = Date.now();
    const tick = setInterval(() => {
      if (onProgress) {
        const s = Math.round((Date.now() - t0) / 1000);
        onProgress('Komponerar… ' + s + ' s');
      }
    }, 1000);

    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      clearInterval(tick);
      reject(new Error('Claude timed out after ' + Math.round(timeoutMs / 1000) + ' seconds'));
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    child.on('close', (code) => {
      clearTimeout(timer);
      clearInterval(tick);
      if (code !== 0 && !stdout.trim()) {
        reject(new Error('Claude exited with code ' + code + '. stderr: ' + stderr.slice(0, 500)));
      } else {
        resolve(stdout);
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      clearInterval(tick);
      reject(new Error('Failed to spawn claude: ' + err.message));
    });

    try {
      child.stdin.write(prompt, 'utf8');
      child.stdin.end();
    } catch (err) {
      clearTimeout(timer);
      clearInterval(tick);
      reject(new Error('Failed to write prompt to claude stdin: ' + err.message));
    }
  });
}

async function composeSong({
  prompt,
  style = 'triad-intro',
  tempoBpm,
  model = DEFAULT_MODEL,
  onProgress
} = {}) {
  const opts = { model, timeoutMs: TIMEOUT_MS, onProgress };
  const compositionPrompt = buildPrompt({ prompt, style, tempoBpm, short: false });

  let output;
  try {
    if (onProgress) onProgress('Komponerar… 0 s');
    output = await runClaude(compositionPrompt, opts);
  } catch (err) {
    if (onProgress) onProgress('Försöker igen, kortare och snabbare…');
    const retryOpts = Object.assign({}, opts, { model: 'haiku' });
    const retryPrompt = buildPrompt({
      prompt: (prompt || 'Original crack-intro loop') + ' Keep it very short.',
      style,
      tempoBpm,
      short: true
    });
    try {
      output = await runClaude(retryPrompt, retryOpts);
      const parsedEarly = parseClaudeOutput(output);
      let songEarly = parsedEarly.song;
      if (tempoBpm && typeof tempoBpm === 'number') songEarly.tempoBpm = tempoBpm;
      songEarly = repair(songEarly);
      songEarly._composeMeta = { via: parsedEarly.via, model: 'haiku', durationSec: songDurationSec(songEarly), retried: true };
      return songEarly;
    } catch (err2) {
      throw new Error('Generation failed: ' + err.message + ' / retry: ' + err2.message);
    }
  }

  let parsed;
  try {
    parsed = parseClaudeOutput(output);
  } catch (err) {
    if (onProgress) onProgress('Försöker igen med kortare format…');
    const retryPrompt = buildPrompt({
      prompt: (prompt || 'Original crack-intro loop') + ' Keep it very short.',
      style,
      tempoBpm,
      short: true
    }) + '\n\nPrevious output could not be parsed:\n' + err.message.slice(0, 300) +
      '\n\nOutput ONLY valid SIDCOMPACT this time.';
    let retryOut;
    try {
      retryOut = await runClaude(retryPrompt, opts);
      parsed = parseClaudeOutput(retryOut);
    } catch (err2) {
      throw new Error('Generation failed after retry: ' + err2.message);
    }
  }

  let song = parsed.song;
  if (tempoBpm && typeof tempoBpm === 'number') song.tempoBpm = tempoBpm;
  if (style) song.style = song.style || style;
  song = repair(song);
  const v = validate(song);
  if (!v.ok) {
    song = repair(song);
  }
  song._composeMeta = { via: parsed.via, model, durationSec: songDurationSec(song) };
  return song;
}

module.exports = {
  composeSong,
  runClaude,
  buildPrompt,
  parseClaudeOutput,
  TIMEOUT_MS,
  DEFAULT_MODEL
};
