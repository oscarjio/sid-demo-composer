'use strict';

const STYLES = [
  'triad-intro',
  'fairlight-crack',
  'core-demo',
  'hubbard',
  'galway',
  'hulsbeck',
  'demoscene'
];

const NOTE_REGEX = /^(---|===|[A-G]#?-?[1-6])$/;

const WAVEFORMS = ['tri', 'saw', 'pulse', 'noise', 'saw+tri', 'pulse+tri', 'pulse+saw'];
const FILTER_MODES = ['lowpass', 'highpass', 'bandpass', 'off'];

const STYLE_GUIDES = {
  'triad-intro':
    'Tight 50 Hz major/minor arpeggio chords, walking or pumping bass eighths, short catchy lead motifs, bright filter opens on the chorus, snare-like noise hits, 128–140 BPM, confident crack-intro energy. Original melody only.',
  'fairlight-crack':
    'Driving ostinato bass, glittering arps, slightly darker minor key, tight drums, memorable hook, 130–145 BPM. Original melody only.',
  'core-demo':
    'Bigger demo-part arrangement, more filter movement, dramatic breaks, thicker PWM pad if a voice can spare it, 125–140 BPM. Original melody only.',
  hubbard:
    'Heroic/melodic lead, busy bass, strong motifs, 130–150 BPM. Original — do not quote Commando, Monty, or any other known Hubbard tune.',
  galway:
    'Ornate arpeggios, elegant phrasing, clean counterpoint. Original — do not quote known Galway game tunes.',
  hulsbeck:
    'Warm, rounded leads, tuneful, slightly softer articulations, still SID-faithful. Original — do not quote known Hülsbeck tunes.',
  demoscene:
    'Classic crack-intro / demo energy: fast 50 Hz arpeggio chords, punchy driving bass, sweeping resonant filters, PWM pads, noise + hard-restart drums, optional echo via a delayed voice, tempo 120–150 BPM, catchy lead. Original melody only.'
};

function styleGuide(style) {
  return STYLE_GUIDES[style] || STYLE_GUIDES.demoscene;
}

function isIntIn(n, lo, hi) {
  return Number.isInteger(n) && n >= lo && n <= hi;
}

function validate(song) {
  const errors = [];
  if (!song || typeof song !== 'object') {
    return { ok: false, errors: ['song is not an object'] };
  }
  if (typeof song.title !== 'string' || !song.title.trim()) errors.push('title missing');
  if (song.style && !STYLES.includes(song.style)) errors.push('unknown style: ' + song.style);
  if (song.tempoBpm != null && (typeof song.tempoBpm !== 'number' || song.tempoBpm < 80 || song.tempoBpm > 200)) {
    errors.push('tempoBpm out of range');
  }
  if (song.speed != null && !isIntIn(song.speed, 1, 16)) errors.push('speed out of range');
  if (song.restart != null && !isIntIn(song.restart, 0, 255)) errors.push('restart out of range');
  if (song.filter) {
    if (song.filter.mode && !FILTER_MODES.includes(song.filter.mode)) errors.push('bad filter.mode');
    if (song.filter.resonance != null && !isIntIn(song.filter.resonance, 0, 15)) errors.push('filter.resonance out of range');
    if (song.filter.cutoff != null && !isIntIn(song.filter.cutoff, 0, 2047)) errors.push('filter.cutoff out of range');
  }
  const instIds = new Set();
  if (!Array.isArray(song.instruments) || song.instruments.length < 1) {
    errors.push('instruments missing');
  } else {
    for (const ins of song.instruments) {
      if (!isIntIn(ins.id, 1, 99)) errors.push('instrument id invalid');
      instIds.add(ins.id);
      if (ins.waveform && !WAVEFORMS.includes(ins.waveform)) errors.push('bad waveform on ins ' + ins.id);
      if (ins.ad != null && !isIntIn(ins.ad, 0, 255)) errors.push('ad out of range ins ' + ins.id);
      if (ins.sr != null && !isIntIn(ins.sr, 0, 255)) errors.push('sr out of range ins ' + ins.id);
      if (ins.pulseWidth != null && !isIntIn(ins.pulseWidth, 0, 4095)) errors.push('pulseWidth out of range ins ' + ins.id);
    }
  }
  const patIds = new Set();
  if (!Array.isArray(song.patterns) || song.patterns.length < 1) {
    errors.push('patterns missing');
  } else {
    for (const pat of song.patterns) {
      if (!isIntIn(pat.id, 0, 255)) errors.push('pattern id invalid');
      patIds.add(pat.id);
      const rows = pat.rows || (pat.tracks && pat.tracks[0] && pat.tracks[0].length) || 0;
      if (!isIntIn(rows, 1, 128)) errors.push('pattern ' + pat.id + ' bad rows');
      if (!Array.isArray(pat.tracks) || pat.tracks.length !== 3) {
        errors.push('pattern ' + pat.id + ' must have exactly 3 tracks');
      } else {
        for (let t = 0; t < 3; t++) {
          const tr = pat.tracks[t];
          if (!Array.isArray(tr) || tr.length < 1) {
            errors.push('pattern ' + pat.id + ' track ' + t + ' empty');
            continue;
          }
          for (const cell of tr) {
            if (!cell || typeof cell !== 'object') continue;
            if (cell.note && !NOTE_REGEX.test(cell.note)) errors.push('bad note ' + cell.note);
            if (cell.ins != null && !instIds.has(cell.ins) && instIds.size) {
              errors.push('unknown instrument ' + cell.ins);
            }
          }
        }
      }
    }
  }
  if (!Array.isArray(song.order) || song.order.length < 1) {
    errors.push('order missing');
  } else {
    for (const id of song.order) {
      if (!patIds.has(id)) errors.push('order references missing pattern ' + id);
    }
  }
  return { ok: errors.length === 0, errors };
}

function clampInt(n, lo, hi, fallback) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  n = Math.round(n);
  if (n < lo) return lo;
  if (n > hi) return hi;
  return n;
}

function defaultInstrument(id, name, waveform) {
  return {
    id,
    name,
    waveform: waveform || 'saw',
    ad: 0x00,
    sr: 0xf8,
    pulseWidth: 0x800,
    pwm: null,
    vibrato: null,
    hardRestart: true,
    filter: false,
    arpeggio: null
  };
}

function emptyCell() {
  return { note: '---', ins: null, cmd: null };
}

function repair(song) {
  const s = song && typeof song === 'object' ? JSON.parse(JSON.stringify(song)) : {};
  if (typeof s.title !== 'string' || !s.title.trim()) s.title = 'Untitled';
  if (typeof s.author !== 'string' || !s.author.trim()) s.author = 'SID Demo Composer';
  if (!STYLES.includes(s.style)) s.style = 'triad-intro';
  s.tempoBpm = clampInt(s.tempoBpm, 80, 200, 136);
  s.speed = clampInt(s.speed, 1, 16, 2);
  s.restart = clampInt(s.restart, 0, 255, 0);
  s.filter = s.filter && typeof s.filter === 'object' ? s.filter : {};
  if (!FILTER_MODES.includes(s.filter.mode)) s.filter.mode = 'lowpass';
  s.filter.resonance = clampInt(s.filter.resonance, 0, 15, 8);
  s.filter.cutoff = clampInt(s.filter.cutoff, 0, 2047, 400);
  if (!Array.isArray(s.instruments) || s.instruments.length < 1) {
    s.instruments = [
      defaultInstrument(1, 'bass', 'saw'),
      defaultInstrument(2, 'arp', 'pulse'),
      defaultInstrument(3, 'lead', 'tri'),
      Object.assign(defaultInstrument(4, 'drum', 'noise'), { ad: 0x00, sr: 0x80, hardRestart: true })
    ];
  }
  const instIds = new Set();
  for (const ins of s.instruments) {
    ins.id = clampInt(ins.id, 1, 99, instIds.size + 1);
    instIds.add(ins.id);
    if (!WAVEFORMS.includes(ins.waveform)) ins.waveform = 'saw';
    ins.ad = clampInt(ins.ad, 0, 255, 0x00);
    ins.sr = clampInt(ins.sr, 0, 255, 0xf8);
    ins.pulseWidth = clampInt(ins.pulseWidth, 0, 4095, 0x800);
    ins.hardRestart = !!ins.hardRestart;
    ins.filter = !!ins.filter;
    if (ins.arpeggio && !Array.isArray(ins.arpeggio)) ins.arpeggio = null;
    if (ins.pwm && typeof ins.pwm !== 'object') ins.pwm = null;
    if (ins.vibrato && typeof ins.vibrato !== 'object') ins.vibrato = null;
    if (typeof ins.name !== 'string') ins.name = 'ins' + ins.id;
  }
  if (!Array.isArray(s.patterns) || s.patterns.length < 1) {
    const rows = 32;
    const tracks = [0, 1, 2].map(() => Array.from({ length: rows }, emptyCell));
    tracks[0][0] = { note: 'C-2', ins: s.instruments[0].id, cmd: null };
    s.patterns = [{ id: 0, rows, tracks }];
  }
  for (const pat of s.patterns) {
    pat.id = clampInt(pat.id, 0, 255, 0);
    if (!Array.isArray(pat.tracks)) pat.tracks = [[], [], []];
    while (pat.tracks.length < 3) pat.tracks.push([]);
    if (pat.tracks.length > 3) pat.tracks = pat.tracks.slice(0, 3);
    const maxLen = Math.max(pat.rows || 0, ...pat.tracks.map((t) => (t && t.length) || 0), 16);
    pat.rows = clampInt(pat.rows || maxLen, 1, 128, 32);
    for (let t = 0; t < 3; t++) {
      if (!Array.isArray(pat.tracks[t])) pat.tracks[t] = [];
      while (pat.tracks[t].length < pat.rows) pat.tracks[t].push(emptyCell());
      if (pat.tracks[t].length > pat.rows) pat.tracks[t] = pat.tracks[t].slice(0, pat.rows);
      pat.tracks[t] = pat.tracks[t].map((cell) => {
        const c = cell && typeof cell === 'object' ? cell : emptyCell();
        let note = typeof c.note === 'string' ? c.note : '---';
        if (!NOTE_REGEX.test(note)) note = '---';
        let ins = c.ins == null ? null : c.ins;
        if (ins != null && !instIds.has(ins)) ins = null;
        return { note, ins, cmd: c.cmd == null ? null : String(c.cmd) };
      });
    }
  }
  const patIds = new Set(s.patterns.map((p) => p.id));
  if (!Array.isArray(s.order) || s.order.length < 1) s.order = [s.patterns[0].id];
  s.order = s.order.filter((id) => patIds.has(id));
  if (s.order.length < 1) s.order = [s.patterns[0].id];
  if (s.restart >= s.order.length) s.restart = 0;
  return s;
}

module.exports = {
  STYLES,
  NOTE_REGEX,
  WAVEFORMS,
  FILTER_MODES,
  styleGuide,
  validate,
  repair
};
