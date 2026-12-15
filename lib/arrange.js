'use strict';

/**
 * arrange.js — stretch a short composed loop into a full-length arrangement.
 *
 * Claude writes a handful of patterns (a few seconds of music). Asking it for
 * minutes of patterns would be slow, so the arrangement is built here instead:
 * intro without lead, the original sequence, transposed key changes, a
 * breakdown with only bass and drums, and so on until the target length is
 * reached. Derived patterns are new patterns appended to the song.
 */

const NOTES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];

function noteIndex(note) {
  const m = /^([A-G][-#])([1-6])$/.exec(String(note || ''));
  if (!m) return null;
  const i = NOTES.indexOf(m[1]);
  return i < 0 ? null : (Number(m[2]) - 1) * 12 + i;
}

function noteName(idx) {
  if (idx < 0 || idx > 71) return null;
  return NOTES[idx % 12] + (Math.floor(idx / 12) + 1);
}

function rowsPerSecond(song) {
  return 50 / (song.speed || 2);
}

function patternRows(song, id) {
  const p = song.patterns.find((x) => x.id === id);
  return (p && p.rows) || 32;
}

function orderSeconds(song, order) {
  let rows = 0;
  for (const id of order) rows += patternRows(song, id);
  return rows / rowsPerSecond(song);
}

function rest() { return { note: '---', ins: null, cmd: null }; }

function makeVariantFactory(song) {
  const noiseIns = new Set((song.instruments || []).filter((i) => i.waveform === 'noise').map((i) => i.id));
  let nextId = Math.max(-1, ...song.patterns.map((p) => Number(p.id) || 0)) + 1;
  const cache = new Map();
  const isDrum = (cell) => cell && cell.ins != null && noiseIns.has(cell.ins);

  // Voice layout from the composer: track 0 = bass, 1 = chords/arp, 2 = lead.
  const KINDS = {
    nolead(t, cell) { return t === 2 && !isDrum(cell) ? rest() : cell; },
    drop(t, cell) { return t === 0 || isDrum(cell) ? cell : rest(); },
    // Breakdown that keeps the chords but drops the bass
    airy(t, cell) { return t === 0 && !isDrum(cell) ? rest() : cell; }
  };

  return function variant(baseId, kind, semis) {
    const key = baseId + ':' + kind + ':' + (semis || 0);
    if (cache.has(key)) return cache.get(key);
    const base = song.patterns.find((p) => p.id === baseId);
    if (!base) return baseId;
    const copy = JSON.parse(JSON.stringify(base));
    copy.id = nextId++;
    copy.tracks = copy.tracks.map((track, t) => (track || []).map((cell) => {
      let c = cell || rest();
      if (KINDS[kind]) c = KINDS[kind](t, c);
      if (semis && c.note && !isDrum(c)) {
        const idx = noteIndex(c.note);
        if (idx != null) {
          const n = noteName(idx + semis);
          if (n) c = Object.assign({}, c, { note: n });
        }
      }
      return c;
    }));
    song.patterns.push(copy);
    cache.set(key, copy.id);
    return copy.id;
  };
}

/**
 * Returns a new song whose order list plays for at least targetSec seconds.
 * Songs that are already long enough are returned unchanged.
 */
function arrange(inputSong, targetSec) {
  const song = JSON.parse(JSON.stringify(inputSong));
  const target = Math.max(10, Number(targetSec) || 60);
  if (!Array.isArray(song.patterns) || !song.patterns.length) return song;
  let base = (Array.isArray(song.order) && song.order.length ? song.order : song.patterns.map((p) => p.id))
    .filter((id) => song.patterns.some((p) => p.id === id));
  if (!base.length) base = [song.patterns[0].id];
  // Patterns Claude wrote but forgot to put in the order list are used too.
  for (const p of song.patterns) if (!base.includes(p.id)) base.push(p.id);

  if (orderSeconds(song, base) >= target) {
    song.order = base;
    return song;
  }

  const variant = makeVariantFactory(song);
  const first = base[0];
  const second = base[1] != null ? base[1] : first;
  const map = (kind, semis) => base.map((id) => variant(id, kind, semis));

  const intro = [variant(first, 'nolead', 0), variant(second, 'nolead', 0)];
  // Sections cycled after the intro; each is a full pass over Claude's patterns.
  const plan = [
    base,
    base,
    [variant(first, 'drop', 0), variant(second, 'drop', 0)],
    map('none', 5),
    base,
    [variant(first, 'airy', 0), variant(second, 'airy', 0)],
    map('none', 2),
    map('nolead', 0),
    map('none', 7),
    base
  ];

  const order = intro.slice();
  const restart = order.length;
  let i = 0;
  while (orderSeconds(song, order) < target && i < 400) {
    order.push(...plan[i % plan.length]);
    i++;
  }
  // Finish on a plain pass if the last section was a breakdown.
  const lastPlan = plan[(i - 1) % plan.length];
  if (lastPlan !== base && orderSeconds(song, order) < target * 1.5) order.push(...base);

  song.order = order;
  song.restart = restart;
  return song;
}

module.exports = { arrange, orderSeconds };
