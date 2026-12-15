/* names.js — random demoscene-style song names (no network, no Claude). */
'use strict';

(function () {
  const COMMON_A = ['Neon', 'Cyber', 'Azure', 'Crystal', 'Turbo', 'Hyper', 'Silicon', 'Pixel', 'Vector',
    'Raster', 'Chrome', 'Midnight', 'Laser', 'Plasma', 'Electric', 'Frozen', 'Cosmic', 'Digital', 'Velvet',
    'Golden', 'Shadow', 'Infinite', 'Binary', 'Solar', 'Lunar', 'Phantom', 'Atomic', 'Retro', 'Sonic', 'Copper'];
  const COMMON_B = ['Crack', 'Dreams', 'Rider', 'Storm', 'Pulse', 'Odyssey', 'Overdrive', 'Groove', 'Zone',
    'Wave', 'Runner', 'Fever', 'Machine', 'Horizon', 'Voyage', 'Rush', 'Echo', 'Sunset', 'Paradise',
    'Circuit', 'Mirage', 'Nights', 'Express', 'Dimension', 'Legacy', 'Tears', 'Arcade', 'Engine'];
  const STYLE_WORDS = {
    'triad-intro':     { a: ['Triple', 'Prism', 'Shining'], b: ['Intro', 'Trainer', 'Release'] },
    'fairlight-crack': { a: ['Royal', 'Northern', 'Viking'], b: ['Crack', 'Loader', 'Crown'] },
    'core-demo':       { a: ['Hard', 'Deep', 'Molten'], b: ['Core', 'Demo', 'Megademo'] },
    'hubbard':         { a: ['Wild', 'Thunder', 'Galactic'], b: ['Commando', 'Monty', 'Warrior'] },
    'galway':          { a: ['Ocean', 'Misty', 'Highland'], b: ['Ballad', 'Quest', 'Saga'] },
    'hulsbeck':        { a: ['Iron', 'Turrican', 'Steel'], b: ['Anthem', 'Fortress', 'Battle'] },
    'demoscene':       { a: ['Scene', 'Party', 'Oldskool'], b: ['Compo', 'Vibes', 'Groove'] }
  };
  const SUFFIX = ['', '', '', '', ' II', ' III', ' Remix', " '86", " '89", ' +3', ' Mix', ' Deluxe', ' 64'];

  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function generate(style) {
    const sw = STYLE_WORDS[style] || { a: [], b: [] };
    const a = Math.random() < 0.3 && sw.a.length ? pick(sw.a) : pick(COMMON_A);
    const b = Math.random() < 0.3 && sw.b.length ? pick(sw.b) : pick(COMMON_B);
    return a + ' ' + b + pick(SUFFIX);
  }

  function several(style, n, avoid) {
    const out = new Set();
    const skip = new Set((avoid || []).map((x) => String(x).toLowerCase()));
    let guard = 0;
    while (out.size < n && guard++ < 100) {
      const nm = generate(style);
      if (!skip.has(nm.toLowerCase())) out.add(nm);
    }
    return Array.from(out);
  }

  window.SidNames = { generate, several };
})();
