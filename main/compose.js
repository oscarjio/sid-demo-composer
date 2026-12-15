'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validate, repair, styleGuide } = require('../lib/song-schema');
const { tryParse, songDurationSec } = require('../lib/compact-song');
const { arrange } = require('../lib/arrange');

const CLAUDE_PATH = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
const TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes without thinking
const TIMEOUT_THINKING_MS = 6 * 60 * 1000; // thinking alone can take 2-3 minutes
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
- Make the patterns distinct sections (for example intro, verse, chorus, bridge). The app arranges them into a longer song with key changes and breakdowns, so variety between patterns matters more than length.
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

// ── Activity helpers ─────────────────────────────────────────────────────────
// Turns the SIDCOMPACT text Claude streams into short human-readable steps.
function describeLine(line) {
  const l = line.trim();
  if (!l) return null;
  let m;
  if ((m = l.match(/^TITLE\s+(.+)/i))) return 'Titel: ' + m[1];
  if ((m = l.match(/^STYLE\s+(.+)/i))) return 'Stil: ' + m[1];
  if ((m = l.match(/^TEMPO\s+(\d+)/i))) return 'Tempo: ' + m[1] + ' BPM';
  if ((m = l.match(/^FILTER\s+(\S+)/i))) return 'Filter: ' + m[1];
  if ((m = l.match(/^INS\s+(\S+)\s+(\S+)\s+(\S+)/i))) return 'Instrument ' + m[1] + ': ' + m[2] + ' (' + m[3] + ')';
  if ((m = l.match(/^PAT\s+(\S+)\s+(\d+)/i))) return 'Skriver mönster ' + m[1] + ' (' + m[2] + ' rader)';
  if ((m = l.match(/^ORDER\s+(.+)/i))) return 'Ordningslista: ' + m[1];
  return null;
}

function makeLineWatcher(onActivity) {
  let buf = '';
  return {
    push(text) {
      buf += text;
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const d = describeLine(line);
        if (d && onActivity) onActivity({ kind: 'step', text: d });
      }
    },
    flush() {
      const d = describeLine(buf);
      buf = '';
      if (d && onActivity) onActivity({ kind: 'step', text: d });
    }
  };
}

let activeChild = null;
let cancelRequested = false;

function cancelCompose() {
  cancelRequested = true;
  if (activeChild) {
    activeChild._sidCancelled = true;
    try { activeChild.kill(); } catch (_) {}
    activeChild = null;
  }
  return true;
}

function cancelledError() {
  return Object.assign(new Error('Avbruten'), { cancelled: true });
}

function runClaude(prompt, { model = DEFAULT_MODEL, timeoutMs = TIMEOUT_MS, onProgress, onActivity, stream = true, thinking = false, useSettings = true } = {}) {
  return new Promise((resolve, reject) => {
    const claudeExe = findClaude();
    const args = ['-p', '--model', model, '--tools', ''];
    // Thinking makes Claude reason for minutes before writing; off unless asked for.
    if (useSettings) args.push('--settings', JSON.stringify({ alwaysThinkingEnabled: !!thinking }));
    if (stream) {
      args.push('--output-format', 'stream-json', '--verbose', '--include-partial-messages');
    } else {
      args.push('--output-format', 'text');
    }

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    if (!thinking) env.MAX_THINKING_TOKENS = '0';
    else delete env.MAX_THINKING_TOKENS;

    if (cancelRequested) { reject(cancelledError()); return; }
    if (onActivity) onActivity({ kind: 'info', text: 'Startar Claude (' + model + (thinking ? ', med tänkande' : '') + ')…' });

    const child = spawn(claudeExe, args, { windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] });
    activeChild = child;

    let stdout = '';
    let stderr = '';
    let lineBuf = '';
    let streamedText = '';
    let resultText = null;
    let resultInfo = null;
    let sawJson = false;
    let firstToken = true;
    let cancelled = false;
    const watcher = makeLineWatcher(onActivity);
    const t0 = Date.now();

    const tick = setInterval(() => {
      if (onProgress) onProgress('Komponerar… ' + Math.round((Date.now() - t0) / 1000) + ' s');
    }, 1000);

    function finish() { clearTimeout(timer); clearInterval(tick); if (activeChild === child) activeChild = null; }

    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      finish();
      reject(new Error('Claude timed out after ' + Math.round(timeoutMs / 1000) + ' seconds'));
    }, timeoutMs);

    function addText(t) {
      if (!t) return;
      if (firstToken) {
        firstToken = false;
        if (onActivity) onActivity({ kind: 'info', text: 'Claude skriver låten…' });
      }
      streamedText += t;
      watcher.push(t);
      if (onActivity) onActivity({ kind: 'text', text: t });
    }

    function handleEvent(ev) {
      if (!ev || typeof ev !== 'object') return;
      if (ev.type === 'system' && ev.subtype === 'init') {
        if (onActivity) onActivity({ kind: 'info', text: 'Ansluten, modell ' + (ev.model || model) });
      } else if (ev.type === 'stream_event' && ev.event) {
        const e = ev.event;
        if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'text_delta') addText(e.delta.text);
        else if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'thinking_delta') {
          if (onActivity && e.delta.thinking) onActivity({ kind: 'thinking', text: e.delta.thinking });
        }
        else if (e.type === 'content_block_start' && e.content_block && e.content_block.type === 'tool_use') {
          if (onActivity) onActivity({ kind: 'tool', text: 'Verktyg: ' + e.content_block.name });
        } else if (e.type === 'content_block_start' && e.content_block && e.content_block.type === 'thinking') {
          if (onActivity) onActivity({ kind: 'info', text: 'Tänker…' });
        }
      } else if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
        for (const c of ev.message.content) {
          if (c.type === 'tool_use' && onActivity) onActivity({ kind: 'tool', text: 'Verktyg: ' + c.name });
        }
      } else if (ev.type === 'result') {
        resultText = typeof ev.result === 'string' ? ev.result : null;
        resultInfo = {
          durationMs: ev.duration_ms,
          costUsd: ev.total_cost_usd,
          outputTokens: ev.usage && ev.usage.output_tokens,
          isError: !!ev.is_error
        };
      }
    }

    child.stdout.on('data', (d) => {
      const s = d.toString();
      stdout += s;
      if (!stream) { addText(s); return; }
      lineBuf += s;
      let nl;
      while ((nl = lineBuf.indexOf('\n')) !== -1) {
        const line = lineBuf.slice(0, nl).trim();
        lineBuf = lineBuf.slice(nl + 1);
        if (!line) continue;
        try { handleEvent(JSON.parse(line)); sawJson = true; } catch (_) { /* not JSON */ }
      }
    });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    child.on('close', (code, signal) => {
      finish();
      if (lineBuf.trim()) { try { handleEvent(JSON.parse(lineBuf.trim())); sawJson = true; } catch (_) {} }
      watcher.flush();
      if (child._sidCancelled) cancelled = true;
      // Older CLI without stream-json support: fall back to plain text mode.
      if (!cancelled && !sawJson && code !== 0 && /unknown option|include-partial|stream-json|verbose|settings/i.test(stderr) && (stream || useSettings)) {
        if (onActivity) onActivity({ kind: 'info', text: 'Äldre Claude CLI, kör enklare variant…' });
        runClaude(prompt, { model, timeoutMs, onProgress, onActivity, thinking, stream: false, useSettings: false }).then(resolve, reject);
        return;
      }
      const text = resultText != null ? resultText : (stream && sawJson ? streamedText : stdout);
      if (resultInfo && onActivity) {
        const parts = [];
        if (resultInfo.durationMs) parts.push((resultInfo.durationMs / 1000).toFixed(1) + ' s');
        if (resultInfo.outputTokens) parts.push(resultInfo.outputTokens + ' tokens');
        if (typeof resultInfo.costUsd === 'number') parts.push('$' + resultInfo.costUsd.toFixed(4));
        onActivity({ kind: 'info', text: 'Claude klar' + (parts.length ? ' (' + parts.join(', ') + ')' : '') });
      }
      if (cancelled) {
        reject(cancelledError());
      } else if ((code !== 0 && !String(text || '').trim()) || (resultInfo && resultInfo.isError && !String(text || '').trim())) {
        reject(new Error('Claude exited with code ' + code + '. stderr: ' + stderr.slice(0, 500)));
      } else {
        resolve(text);
      }
    });

    child.on('error', (err) => {
      finish();
      reject(new Error('Failed to spawn claude: ' + err.message));
    });

    try {
      child.stdin.write(prompt, 'utf8');
      child.stdin.end();
    } catch (err) {
      finish();
      reject(new Error('Failed to write prompt to claude stdin: ' + err.message));
    }
  });
}

function finishArrangement(song, lengthSec, act) {
  const target = Math.max(10, Number(lengthSec) || 60);
  const arranged = repair(arrange(song, target));
  const secs = songDurationSec(arranged);
  if (act) act('info', 'Arrangerar till ' + Math.floor(secs / 60) + ':' + String(Math.round(secs % 60)).padStart(2, '0') +
    ' (' + arranged.order.length + ' steg: intro, tonartsbyten, breaks)');
  return arranged;
}

async function composeSong({
  prompt,
  style = 'triad-intro',
  tempoBpm,
  model = DEFAULT_MODEL,
  lengthSec = 60,
  thinking = false,
  onProgress,
  onActivity
} = {}) {
  const act = (kind, text) => { if (onActivity) onActivity({ kind, text }); };
  cancelRequested = false;
  const opts = { model, timeoutMs: thinking ? TIMEOUT_THINKING_MS : TIMEOUT_MS, onProgress, onActivity, thinking };
  const compositionPrompt = buildPrompt({ prompt, style, tempoBpm, short: false });

  let output;
  try {
    if (onProgress) onProgress('Komponerar… 0 s');
    output = await runClaude(compositionPrompt, opts);
  } catch (err) {
    if (err.cancelled) throw err;
    act('warn', 'Misslyckades: ' + err.message.slice(0, 120));
    act('info', 'Försöker igen med kortare låt…');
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
      songEarly = finishArrangement(songEarly, lengthSec, act);
      songEarly._composeMeta = { via: parsedEarly.via, model: 'haiku', durationSec: songDurationSec(songEarly), retried: true };
      return songEarly;
    } catch (err2) {
      if (err2.cancelled) throw err2;
      throw new Error('Generation failed: ' + err.message + ' / retry: ' + err2.message);
    }
  }

  let parsed;
  act('info', 'Tolkar SIDCOMPACT…');
  try {
    parsed = parseClaudeOutput(output);
  } catch (err) {
    act('warn', 'Kunde inte tolka svaret: ' + err.message.slice(0, 120));
    act('info', 'Försöker igen med kortare format…');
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
      if (err2.cancelled) throw err2;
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
  act('info', 'Validerad: ' + (song.patterns || []).length + ' mönster, ' + (song.instruments || []).length + ' instrument, grundloop ' + songDurationSec(song).toFixed(1) + ' s');
  song = finishArrangement(song, lengthSec, act);
  song._composeMeta = { via: parsed.via, model, durationSec: songDurationSec(song) };
  return song;
}

module.exports = {
  composeSong,
  cancelCompose,
  runClaude,
  buildPrompt,
  parseClaudeOutput,
  TIMEOUT_MS,
  DEFAULT_MODEL
};
