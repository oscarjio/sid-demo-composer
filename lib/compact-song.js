'use strict';

/**
 * Compact SID song text format (SIDCOMPACT) <-> internal song JSON.
 *
 * Example:
 *   TITLE Azure Crack
 *   STYLE triad-intro
 *   TEMPO 136
 *   SPEED 2
 *   RESTART 0
 *   FILTER lp 10 480
 *   INS 1 bass saw 00 C8 2048 hr filt
 *   INS 2 arp pulse 01 A7 1024 hr filt arp=0,3,7 pwm=200,3
 *   INS 3 lead tri 12 C8 2048 hr vib=80,4
 *   INS 4 kick noise 00 60 2048 hr filt
 *   INS 5 snare noise 00 80 2048 hr
 *   PAT 0 32
 *   B: A-1:1 . A-1:1 . A-2:1 . A-1:1 . G-1:1 . ...
 *   A: A-3:2 . . . . . . . G-3:2 ...
 *   L: A-3:4 . . . A-4:5 ...
 *   ORDER 0 1 0 2
 *
 * Track lines may be labelled B:/A:/L: or V0:/V1:/V2: or T0:/T1:/T2: or unlabelled in order.
 * Tokens: . or ---  rest;  === or =  release;  C-2  C#3  C2 (hyphen optional);
 *         C-2:1  note+instrument;  C-2:1:F18  + command.
 */

const { repair, validate } = require('./song-schema');

const WAVE_ALIAS = {
  saw: 'saw',
  sawtooth: 'saw',
  tri: 'tri',
  triangle: 'tri',
  pulse: 'pulse',
  pul: 'pulse',
  sqr: 'pulse',
  square: 'pulse',
  noise: 'noise',
  nse: 'noise',
  n: 'noise',
  'saw+tri': 'saw+tri',
  'pulse+tri': 'pulse+tri',
  'pulse+saw': 'pulse+saw',
  sawtri: 'saw+tri',
  pulsetri: 'pulse+tri',
  pulsesaw: 'pulse+saw'
};

const FILTER_ALIAS = {
  lp: 'lowpass',
  lowpass: 'lowpass',
  low: 'lowpass',
  hp: 'highpass',
  highpass: 'highpass',
  high: 'highpass',
  bp: 'bandpass',
  bandpass: 'bandpass',
  band: 'bandpass',
  off: 'off',
  none: 'off'
};

function parseHexOrInt(s, fallback) {
  if (s == null || s === '') return fallback;
  s = String(s).trim();
  if (/^0x/i.test(s)) {
    const n = parseInt(s, 16);
    return Number.isFinite(n) ? n : fallback;
  }
  if (/^[0-9a-fA-F]{1,2}$/.test(s) && /[a-fA-F]/.test(s)) {
    return parseInt(s, 16);
  }
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeNote(tok) {
  if (!tok) return '---';
  const u = tok.toUpperCase();
  if (u === '.' || u === '-' || u === '---' || u === 'R' || u === 'REST') return '---';
  if (u === '=' || u === '===' || u === 'OFF' || u === 'REL') return '===';
  // C#3, C#-3, C-3, C3, CS3
  let m = /^([A-G])(?:#|S)?-?([1-6])$/.exec(u.replace('S', u.indexOf('S') === 1 ? '#' : 'S'));
  // redo more carefully
  m = /^([A-G])(#|S)?-?([1-6])$/.exec(u);
  if (!m) return null;
  const sharp = m[2] ? '#' : '';
  return m[1] + sharp + '-' + m[3];
}

function parseCell(token) {
  token = String(token || '').trim();
  if (!token) return { note: '---', ins: null, cmd: null };
  const parts = token.split(':');
  const note = normalizeNote(parts[0]);
  if (!note) {
    // maybe just an instrument-less typo
    return { note: '---', ins: null, cmd: null };
  }
  let ins = null;
  let cmd = null;
  if (parts[1] != null && parts[1] !== '' && parts[1] !== '.') {
    const n = parseInt(parts[1], 10);
    if (Number.isFinite(n)) ins = n;
  }
  if (parts[2] != null && parts[2] !== '') cmd = parts[2];
  return { note, ins, cmd };
}

function parseInsLine(rest) {
  // INS 1 bass saw 00 C8 2048 hr filt arp=0,3,7 pwm=200,3 vib=80,4
  const tokens = rest.trim().split(/\s+/);
  const id = parseInt(tokens.shift(), 10);
  const flags = [];
  const kv = {};
  const positional = [];
  for (const t of tokens) {
    if (t.includes('=')) {
      const eq = t.indexOf('=');
      kv[t.slice(0, eq).toLowerCase()] = t.slice(eq + 1);
    } else if (/^(hr|hard|hardrestart|filt|filter|pwm|vib)$/i.test(t)) {
      flags.push(t.toLowerCase());
    } else {
      positional.push(t);
    }
  }
  // positional: name wave ad sr pw   OR name may have spaces? no
  const name = positional[0] || ('ins' + id);
  const waveform = WAVE_ALIAS[(positional[1] || 'saw').toLowerCase()] || 'saw';
  const ad = parseHexOrInt(positional[2], 0x00);
  const sr = parseHexOrInt(positional[3], 0xf8);
  const pulseWidth = parseHexOrInt(positional[4], 0x800);
  let arpeggio = null;
  if (kv.arp || kv.arpeggio) {
    arpeggio = String(kv.arp || kv.arpeggio)
      .split(',')
      .map((x) => parseInt(x, 10))
      .filter((n) => Number.isFinite(n));
    if (!arpeggio.length) arpeggio = null;
  }
  function pair(val) {
    if (!val) return null;
    const [d, s] = String(val).split(',');
    return { depth: parseHexOrInt(d, 0), speed: parseHexOrInt(s, 0) };
  }
  let pwm = pair(kv.pwm);
  let vibrato = pair(kv.vib || kv.vibrato);
  if (flags.includes('pwm') && !pwm) pwm = { depth: 200, speed: 3 };
  if (flags.includes('vib') && !vibrato) vibrato = { depth: 80, speed: 4 };
  const hardRestart = flags.some((f) => f === 'hr' || f === 'hard' || f === 'hardrestart');
  const filter = flags.some((f) => f === 'filt' || f === 'filter');
  return {
    id,
    name,
    waveform,
    ad,
    sr,
    pulseWidth,
    pwm,
    vibrato,
    hardRestart,
    filter,
    arpeggio
  };
}

function parseFilter(rest) {
  const t = rest.trim().split(/\s+/);
  const mode = FILTER_ALIAS[(t[0] || 'lp').toLowerCase()] || 'lowpass';
  const resonance = parseHexOrInt(t[1], 8);
  const cutoff = parseHexOrInt(t[2], 400);
  return { mode, resonance, cutoff };
}

function parseCompact(text) {
  if (typeof text !== 'string') throw new Error('compact song text must be a string');
  // strip fences
  text = text.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '');
  const lines = text.replace(/\r\n/g, '\n').split('\n');

  const song = {
    title: 'Untitled',
    author: 'SID Demo Composer',
    style: 'triad-intro',
    tempoBpm: 136,
    speed: 2,
    restart: 0,
    filter: { mode: 'lowpass', resonance: 8, cutoff: 400 },
    instruments: [],
    patterns: [],
    order: []
  };

  let currentPat = null;
  let trackBuf = [];

  function flushPat() {
    if (!currentPat) return;
    while (trackBuf.length < 3) trackBuf.push([]);
    const rows = currentPat.rows || Math.max(16, ...trackBuf.map((t) => t.length));
    currentPat.rows = rows;
    currentPat.tracks = [0, 1, 2].map((i) => {
      const t = trackBuf[i] || [];
      const out = t.slice(0, rows);
      while (out.length < rows) out.push({ note: '---', ins: null, cmd: null });
      return out;
    });
    song.patterns.push(currentPat);
    currentPat = null;
    trackBuf = [];
  }

  function addTrack(index, tokens) {
    if (!currentPat) {
      currentPat = { id: song.patterns.length, rows: tokens.length || 32 };
    }
    const cells = tokens.filter((t) => t.length).map(parseCell);
    if (index == null) {
      trackBuf.push(cells);
    } else {
      trackBuf[index] = cells;
    }
  }

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const m = /^([A-Za-z][A-Za-z0-9]*|V[0-2]|T[0-2]|B|A|L)\s*[: ]\s*(.*)$/.exec(line);
    const key = m ? m[1].toUpperCase() : '';
    const rest = m ? m[2] : '';

    if (key === 'TITLE') song.title = rest.trim() || song.title;
    else if (key === 'AUTHOR') song.author = rest.trim() || song.author;
    else if (key === 'STYLE') song.style = rest.trim().toLowerCase() || song.style;
    else if (key === 'TEMPO' || key === 'BPM' || key === 'TEMPOBPM') song.tempoBpm = parseHexOrInt(rest, song.tempoBpm);
    else if (key === 'SPEED') song.speed = parseHexOrInt(rest, song.speed);
    else if (key === 'RESTART') song.restart = parseHexOrInt(rest, 0);
    else if (key === 'FILTER') song.filter = parseFilter(rest);
    else if (key === 'INS' || key === 'INST' || key === 'INSTRUMENT') song.instruments.push(parseInsLine(rest));
    else if (key === 'PAT' || key === 'PATTERN') {
      flushPat();
      const p = rest.trim().split(/\s+/);
      currentPat = { id: parseHexOrInt(p[0], song.patterns.length), rows: parseHexOrInt(p[1], 32) };
      trackBuf = [];
    } else if (key === 'ORDER' || key === 'ORD') {
      flushPat();
      song.order = rest
        .trim()
        .split(/[\s,]+/)
        .map((x) => parseInt(x, 10))
        .filter((n) => Number.isFinite(n));
    } else if (key === 'B' || key === 'V0' || key === 'T0' || key === 'BASS') addTrack(0, rest.split(/\s+/));
    else if (key === 'A' || key === 'V1' || key === 'T1' || key === 'ARP' || key === 'CHORD') addTrack(1, rest.split(/\s+/));
    else if (key === 'L' || key === 'V2' || key === 'T2' || key === 'LEAD') addTrack(2, rest.split(/\s+/));
    else if (/^PAT\s+/i.test(line)) {
      // already handled
    } else if (!key && line) {
      // unlabelled track row if inside a pattern
      if (currentPat) addTrack(null, line.split(/\s+/));
    }
  }
  flushPat();
  return song;
}

function expand(text) {
  const song = parseCompact(text);
  return repair(song);
}

function tryParse(text) {
  const errors = [];
  try {
    const song = expand(text);
    const v = validate(song);
    if (!v.ok) errors.push(...v.errors);
    return { ok: v.ok, song, errors };
  } catch (e) {
    return { ok: false, song: null, errors: [e.message] };
  }
}

function songDurationSec(song) {
  if (!song || !Array.isArray(song.order) || !Array.isArray(song.patterns)) return 0;
  const speed = song.speed || 2;
  let rows = 0;
  for (const id of song.order) {
    const p = song.patterns.find((x) => x.id === id);
    rows += (p && p.rows) || 32;
  }
  return (rows * speed) / 50;
}

function formatCompact(song) {
  // optional helper for tests / debugging
  const s = repair(song);
  const lines = [];
  lines.push('TITLE ' + s.title);
  lines.push('AUTHOR ' + s.author);
  lines.push('STYLE ' + s.style);
  lines.push('TEMPO ' + s.tempoBpm);
  lines.push('SPEED ' + s.speed);
  lines.push('RESTART ' + s.restart);
  const fm = s.filter.mode === 'highpass' ? 'hp' : s.filter.mode === 'bandpass' ? 'bp' : s.filter.mode === 'off' ? 'off' : 'lp';
  lines.push('FILTER ' + fm + ' ' + s.filter.resonance + ' ' + s.filter.cutoff);
  for (const ins of s.instruments) {
    let l = 'INS ' + ins.id + ' ' + ins.name + ' ' + ins.waveform + ' ' +
      (ins.ad).toString(16).toUpperCase().padStart(2, '0') + ' ' +
      (ins.sr).toString(16).toUpperCase().padStart(2, '0') + ' ' + ins.pulseWidth;
    if (ins.hardRestart) l += ' hr';
    if (ins.filter) l += ' filt';
    if (ins.arpeggio && ins.arpeggio.length) l += ' arp=' + ins.arpeggio.join(',');
    if (ins.pwm && ins.pwm.depth) l += ' pwm=' + ins.pwm.depth + ',' + ins.pwm.speed;
    if (ins.vibrato && ins.vibrato.depth) l += ' vib=' + ins.vibrato.depth + ',' + ins.vibrato.speed;
    lines.push(l);
  }
  const labels = ['B', 'A', 'L'];
  for (const pat of s.patterns) {
    lines.push('PAT ' + pat.id + ' ' + pat.rows);
    for (let t = 0; t < 3; t++) {
      const toks = pat.tracks[t].map((c) => {
        if (c.note === '---' && c.ins == null && !c.cmd) return '.';
        let tok = c.note === '===' ? '===' : c.note;
        if (c.ins != null) tok += ':' + c.ins;
        if (c.cmd) tok += ':' + c.cmd;
        return tok;
      });
      lines.push(labels[t] + ': ' + toks.join(' '));
    }
  }
  lines.push('ORDER ' + s.order.join(' '));
  return lines.join('\n') + '\n';
}

module.exports = {
  parseCompact,
  expand,
  tryParse,
  formatCompact,
  songDurationSec,
  normalizeNote,
  parseCell
};
