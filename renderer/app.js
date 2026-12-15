/* ═══════════════════════════════════════════════════════════════════════
   SID Demo Composer — Renderer app.js (Agent B)
   Implements: raster bars, sine scroller, oscilloscopes, tracker view,
   ADSR/filter meters, audio playback via ScriptProcessorNode.
   Uses window.SidEngine (from ../lib/sid/index.js) and window.sidgen IPC.
   ══════════════════════════════════════════════════════════════════════ */

'use strict';

// ── Availability guards ──────────────────────────────────────────────────────
const SID_OK = typeof window.SidEngine !== 'undefined';
const IPC_OK = typeof window.sidgen    !== 'undefined';

// ── State ────────────────────────────────────────────────────────────────────
let currentSong   = null;
let session       = null;
let currentStyle  = 'triad-intro';
let isPlaying     = false;
let isGenerating  = false;
let lastPrompt    = '';
let currentSongId = null;   // id in the library, null = unsaved

// Audio
let audioCtx      = null;
let scriptProc    = null;
const AUDIO_RATE  = 44100;
const BUFFER_SIZE = 4096;

// Animation
let rafId         = null;
let lastRow       = -1;
let lastPatId     = -1;

// ── DOM refs ─────────────────────────────────────────────────────────────────
const rasterCanvas  = document.getElementById('raster-canvas');
const rasterCtx     = rasterCanvas.getContext('2d');
const scrollerCanvas= document.getElementById('scroller-canvas');
const scrollerCtx   = scrollerCanvas.getContext('2d');
const scopeCanvases = [0,1,2].map(i => document.getElementById(`scope-${i}`));
const scopeCtxs     = scopeCanvases.map(c => c.getContext('2d'));

const elPrompt      = document.getElementById('prompt-input');
const elTempo       = document.getElementById('tempo-input');
const elLength      = document.getElementById('length-input');
const elThinking    = document.getElementById('thinking-input');
try { if (elThinking && localStorage.getItem('sidgen.thinking') === '1') elThinking.checked = true; } catch (_) {}
if (elThinking) elThinking.addEventListener('change', () => {
  try { localStorage.setItem('sidgen.thinking', elThinking.checked ? '1' : '0'); } catch (_) {}
});
try { const v = localStorage.getItem('sidgen.lengthSec'); if (v && elLength) elLength.value = v; } catch (_) {}
if (elLength) elLength.addEventListener('change', () => {
  const v = Math.min(600, Math.max(30, parseInt(elLength.value, 10) || 60));
  elLength.value = v;
  try { localStorage.setItem('sidgen.lengthSec', String(v)); } catch (_) {}
});
const elStyleBtns   = document.querySelectorAll('.style-btn');
const elBtnGen      = document.getElementById('btn-generate');
const elBtnPlay     = document.getElementById('btn-play');
const elBtnStop     = document.getElementById('btn-stop');
const elBtnSid      = document.getElementById('btn-export-sid');
const elBtnWav      = document.getElementById('btn-export-wav');
const elBtnSave     = document.getElementById('btn-save');
const elBtnCancel   = document.getElementById('btn-cancel');
const elStatusDot   = document.getElementById('status-dot');
const elStatusText  = document.getElementById('status-text');
const elSongTitle   = document.getElementById('song-title-disp');
const elSongStyle   = document.getElementById('song-style-disp');
const elSongBpm     = document.getElementById('song-bpm-disp');
const elTrkOrder    = document.getElementById('trk-order');
const elTrkPat      = document.getElementById('trk-pat');
const elTrkRow      = document.getElementById('trk-row');
const elTrackerRows = document.getElementById('tracker-rows');

// ── Scroller text state ──────────────────────────────────────────────────────
let scrollerText    = '  AZURE CRACK  ★  TRIAD-INTRO  ★  ORIGINAL TUNE — NOT A RIP  ★  SID DEMO COMPOSER  ★  ';
let scrollerOffset  = 0; // px offset (increases over time)
let scrollerCharW   = 0; // measured at runtime

// ── Status helpers ───────────────────────────────────────────────────────────
function setStatus(state, msg) {
  // state: 'idle' | 'playing' | 'busy' | 'error'
  elStatusDot.className = `dot-${state}`;
  elStatusText.textContent = msg.toUpperCase();
}

function fmtSongLength(song) {
  let rows = 0;
  for (const id of (song.order || [])) {
    const p = (song.patterns || []).find((x) => x.id === id);
    rows += (p && p.rows) || 32;
  }
  const sec = Math.round(rows * (song.speed || 2) / 50);
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

function updateSongInfo(song) {
  if (!song) return;
  elSongTitle.textContent = (song.title || '???').toUpperCase();
  elSongStyle.textContent = (song.style || '').toUpperCase();
  elSongBpm.textContent   = `${song.tempoBpm || 136} BPM · ${fmtSongLength(song)}`;
  updateScrollerText(song);
}

function updateScrollerText(song) {
  const title = (song.title || 'UNTITLED').toUpperCase();
  const style = (song.style || 'DEMO').toUpperCase();
  scrollerText = `  ${title}  ★  ${style}  ★  ORIGINAL TUNE — NOT A RIP  ★  SID DEMO COMPOSER  ★  `;
  scrollerOffset = 0; // reset scroll position
}

// ── Button state helpers ──────────────────────────────────────────────────────
function updateButtonStates() {
  const hasSession = SID_OK && session !== null;
  elBtnPlay.disabled  = !hasSession || isPlaying  || isGenerating;
  elBtnStop.disabled  = !hasSession || !isPlaying || isGenerating;
  elBtnGen.disabled   = !IPC_OK || isGenerating;
  elBtnSid.disabled   = !IPC_OK || !currentSong   || isGenerating;
  elBtnWav.disabled   = !IPC_OK || !currentSong   || isGenerating;
  if (elBtnSave)   elBtnSave.disabled = !IPC_OK || !currentSong || isGenerating;
  if (elBtnCancel) elBtnCancel.classList.toggle('hidden', !isGenerating);
  if (elBtnGen)    elBtnGen.classList.toggle('hidden', isGenerating);
}

// ── Raster bars ───────────────────────────────────────────────────────────────
// Three "trains" of colour bands moving at different speeds/directions.
const RASTER_TRAINS = [
  { speed: 40,  dir:  1, colors: ['#000870','#0010a0','#1428b8','#2840d0','#4060e0','#5880f8','#4060e0','#2840d0','#1428b8','#0010a0','#000870'] },
  { speed: 25,  dir: -1, colors: ['#300060','#4800a0','#6010c8','#7828e0','#9040ff','#7828e0','#6010c8','#4800a0','#300060'] },
  { speed: 55,  dir:  1, colors: ['#005020','#007840','#00a060','#00c878','#00e090','#00c878','#00a060','#007840','#005020'] },
];

function resizeRasterCanvas() {
  rasterCanvas.width  = window.innerWidth;
  rasterCanvas.height = window.innerHeight;
}

function drawRasterBars(ts) {
  const W = rasterCanvas.width;
  const H = rasterCanvas.height;
  rasterCtx.clearRect(0, 0, W, H);

  const barH = 18;

  for (const train of RASTER_TRAINS) {
    const totalH  = train.colors.length * barH;
    const rawY    = (ts * train.speed / 1000 * train.dir) % (H + totalH);
    const baseY   = train.dir > 0 ? rawY - totalH : H - rawY;

    rasterCtx.globalAlpha = 0.38;
    train.colors.forEach((color, i) => {
      rasterCtx.fillStyle = color;
      rasterCtx.fillRect(0, baseY + i * barH, W, barH);
    });
  }
  rasterCtx.globalAlpha = 1;
}

// ── Sine scroller ─────────────────────────────────────────────────────────────
function resizeScrollerCanvas() {
  const wrap = document.getElementById('scroller-wrap');
  scrollerCanvas.width = wrap.clientWidth || window.innerWidth;
  // Measure char width once after font is loaded
  scrollerCtx.font = '12px "Press Start 2P", Courier New, monospace';
  scrollerCharW = scrollerCtx.measureText('M').width;
  if (scrollerCharW < 4) scrollerCharW = 10; // safe fallback
}

function drawScroller(ts) {
  const W  = scrollerCanvas.width;
  const H  = scrollerCanvas.height;
  const CW = scrollerCharW || 10;
  const totalW = scrollerText.length * CW;
  const amplitude = H * 0.3;
  const baseY = H / 2;

  scrollerCtx.clearRect(0, 0, W, H);
  scrollerCtx.font = `12px "Press Start 2P", Courier New, monospace`;
  scrollerCtx.textBaseline = 'middle';

  // Advance offset
  scrollerOffset = (scrollerOffset + 1.2) % (totalW + W);

  for (let i = 0; i < scrollerText.length; i++) {
    const x = W - scrollerOffset + i * CW;
    if (x < -CW - 2 || x > W + CW) continue;

    const sinY = Math.sin(x * 0.028 + ts * 0.0025) * amplitude;

    // Chromatic shift — chars cycle through blue tones
    const phase  = (x / (W || 1)) * Math.PI * 2 + ts * 0.001;
    const bright = 60 + Math.round(Math.abs(Math.sin(phase)) * 40);
    scrollerCtx.fillStyle = `hsl(210, 100%, ${bright}%)`;

    scrollerCtx.fillText(scrollerText[i], x, baseY + sinY);
  }
}

// ── Oscilloscopes ─────────────────────────────────────────────────────────────
const SCOPE_COLORS = ['#44ff88', '#44aaff', '#ff8844'];
const WAVEFORM_SHORT = {
  'tri':       'TRI', 'saw':       'SAW', 'pulse':     'PLS',
  'noise':     'NSE', 'saw+tri':   'S+T', 'pulse+tri': 'P+T',
  'pulse+saw': 'P+S'
};

function drawOscilloscopes(waveforms, voices) {
  for (let v = 0; v < 3; v++) {
    const ctx = scopeCtxs[v];
    const C   = scopeCanvases[v];
    const W   = C.width;
    const H   = C.height;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,30,0.85)';
    ctx.fillRect(0, 0, W, H);

    // Grid
    ctx.strokeStyle = 'rgba(68,136,255,0.15)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2);
    ctx.stroke();

    const samples = waveforms && waveforms[v];
    if (samples && samples.length > 0) {
      ctx.strokeStyle = SCOPE_COLORS[v];
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const step = W / samples.length;
      for (let i = 0; i < samples.length; i++) {
        const x = i * step;
        const y = H / 2 - samples[i] * (H / 2 - 3);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    } else {
      // Flat line when silent
      ctx.strokeStyle = `${SCOPE_COLORS[v]}44`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2);
      ctx.stroke();
    }

    // Update label above canvas
    const lbl = document.getElementById(`osc-label-${v}`);
    if (lbl && voices) {
      const vc    = voices[v] || {};
      const gate  = vc.gate ? '●' : '◯';
      const note  = vc.note || '---';
      const wave  = WAVEFORM_SHORT[vc.waveform] || '???';
      lbl.textContent = `V${v+1} ${gate} ${note}  ${wave}`;
      lbl.style.color = vc.gate ? SCOPE_COLORS[v] : '#4488ff';
    }
  }
}

// ── Voice meters ──────────────────────────────────────────────────────────────
const PHASE_LABELS = { attack:'A', decay:'D', sustain:'S', release:'R', off:'·' };

function updateVoiceMeters(voices) {
  for (let v = 0; v < 3; v++) {
    const vc = (voices && voices[v]) || {};

    document.getElementById(`vm-note-${v}`).textContent = (vc.note || '---').padEnd(3);
    document.getElementById(`vm-wave-${v}`).textContent = WAVEFORM_SHORT[vc.waveform] || '···';

    const gateEl = document.getElementById(`vm-gate-${v}`);
    gateEl.textContent = vc.gate ? '●' : '◯';
    gateEl.className   = `vm-gate${vc.gate ? ' on' : ''}`;

    document.getElementById(`vm-phase-${v}`).textContent =
      PHASE_LABELS[vc.adsPhase] || '·';

    const peak  = Math.min(1, Math.abs(vc.pcmPeak || 0));
    document.getElementById(`vm-peak-${v}`).style.width = `${(peak * 100).toFixed(1)}%`;
  }
}

// ── Filter display ────────────────────────────────────────────────────────────
const FILTER_MODE_LABELS = {
  lowpass: 'LPF', highpass: 'HPF', bandpass: 'BPF', off: 'OFF'
};

function updateFilterDisplay(filterState) {
  if (!filterState) return;
  document.getElementById('filter-mode-val').textContent =
    FILTER_MODE_LABELS[filterState.mode] || 'LPF';

  const cutoffPct = ((filterState.cutoff || 0) / 2047 * 100).toFixed(1);
  document.getElementById('filter-cutoff-bar').style.width = `${cutoffPct}%`;
  document.getElementById('filter-cutoff-val').textContent = filterState.cutoff || 0;

  const resPct = ((filterState.resonance || 0) / 15 * 100).toFixed(1);
  document.getElementById('filter-res-bar').style.width = `${resPct}%`;
  document.getElementById('filter-res-val').textContent = filterState.resonance || 0;
}

// ── Tracker view ──────────────────────────────────────────────────────────────
function formatNote(n) { return n ? String(n).padEnd(3).substring(0,3) : '---'; }
function formatIns(ins) { return ins != null ? String(ins).padStart(2,'0') : '--'; }
function formatCmd(c)  { return c ? String(c).padEnd(3).substring(0,3) : '---'; }

function buildTrackerRows(patId) {
  if (!currentSong) return;
  const pat = currentSong.patterns.find(p => p.id === patId);
  if (!pat) return;

  elTrackerRows.innerHTML = '';
  const frag = document.createDocumentFragment();
  const numRows = pat.rows || (pat.tracks && pat.tracks[0] ? pat.tracks[0].length : 0);

  for (let r = 0; r < numRows; r++) {
    const row = document.createElement('div');
    row.className = 'tr-row' + (r % 4 === 0 ? ' beat-mark' : '');
    row.dataset.row = r;

    const rnSpan = document.createElement('span');
    rnSpan.className = 'trk-rn';
    rnSpan.textContent = r.toString(16).toUpperCase().padStart(2,'0');
    row.appendChild(rnSpan);

    for (let t = 0; t < 3; t++) {
      const sep = document.createElement('span');
      sep.className = 'trk-sep';
      sep.textContent = '│';
      row.appendChild(sep);

      const cell = document.createElement('span');
      cell.className = 'trk-cell';

      const track  = pat.tracks && pat.tracks[t];
      const entry  = track && track[r];

      const noteSpan = document.createElement('span');
      noteSpan.className = 'trk-note';
      noteSpan.textContent = formatNote(entry && entry.note);

      const insSpan = document.createElement('span');
      insSpan.className = 'trk-ins';
      insSpan.textContent = formatIns(entry && entry.ins);

      const cmdSpan = document.createElement('span');
      cmdSpan.className = 'trk-cmd';
      cmdSpan.textContent = formatCmd(entry && entry.cmd);

      cell.appendChild(noteSpan);
      cell.appendChild(insSpan);
      cell.appendChild(cmdSpan);
      row.appendChild(cell);
    }

    frag.appendChild(row);
  }
  elTrackerRows.appendChild(frag);
}

function highlightTrackerRow(row) {
  if (row === lastRow) return; // no change, skip DOM work
  lastRow = row;

  elTrkRow.textContent = row.toString(16).toUpperCase().padStart(2,'0');

  const rows = elTrackerRows.querySelectorAll('.tr-row');
  rows.forEach((el, i) => el.classList.toggle('current', i === row));

  // Scroll to keep current row centered
  const rowEl = elTrackerRows.querySelector(`.tr-row[data-row="${row}"]`);
  if (rowEl) {
    const container   = elTrackerRows;
    const containerH  = container.clientHeight;
    const rowTop      = rowEl.offsetTop;
    const rowH        = rowEl.offsetHeight;
    container.scrollTop = rowTop - containerH / 2 + rowH / 2;
  }
}

// ── Audio ─────────────────────────────────────────────────────────────────────
function ensureAudioCtx() {
  if (!audioCtx) {
    audioCtx = new AudioContext({ sampleRate: AUDIO_RATE });
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

function startPlayback() {
  if (!SID_OK || !session) return;
  if (isPlaying) return;

  ensureAudioCtx();
  session.play();
  isPlaying = true;

  // ScriptProcessorNode — deprecated but reliable for single-thread PCM
  // Buffer size 4096 ≈ 93 ms latency at 44100 Hz; acceptable for tracker use
  scriptProc = audioCtx.createScriptProcessor(BUFFER_SIZE, 0, 1);
  scriptProc.onaudioprocess = (e) => {
    const out = e.outputBuffer.getChannelData(0);
    if (session && isPlaying) {
      try {
        const pcm = session.renderSamples(out.length, AUDIO_RATE);
        out.set(pcm);
      } catch (_) {
        out.fill(0);
      }
    } else {
      out.fill(0);
    }
  };
  scriptProc.connect(audioCtx.destination);

  setStatus('playing', 'SPELAR');
  updateButtonStates();
}

function stopPlayback() {
  if (!isPlaying) return;

  if (scriptProc) {
    scriptProc.disconnect();
    scriptProc.onaudioprocess = null;
    scriptProc = null;
  }
  if (session) session.stop();
  if (audioCtx && audioCtx.state === 'running') {
    audioCtx.suspend();
  }

  isPlaying = false;
  setStatus('idle', 'IDLE');
  updateButtonStates();
}

// ── Create / recreate session ─────────────────────────────────────────────────
function createSession(song) {
  if (!SID_OK) return;
  if (session) {
    try { session.stop(); } catch(_) {}
  }
  session = window.SidEngine.createSession(song);
  lastRow   = -1;
  lastPatId = -1;
}

// ── Main animation loop ───────────────────────────────────────────────────────
function animLoop(ts) {
  rafId = requestAnimationFrame(animLoop);

  // ── Background raster bars
  drawRasterBars(ts);

  // ── Sine scroller
  drawScroller(ts);

  // ── Gather playback state
  let state    = null;
  let waveforms= null;
  if (SID_OK && session) {
    try {
      state     = session.getState();
      waveforms = session.getVoiceWaveforms(256);
    } catch(_) {}
  }

  // ── Oscilloscopes
  drawOscilloscopes(waveforms, state && state.voices);

  // ── Voice meters
  updateVoiceMeters(state && state.voices);

  // ── Filter display
  updateFilterDisplay(state && state.filter || (currentSong && currentSong.filter));

  // ── Tracker
  if (state) {
    const patId = state.patternId;
    if (patId !== lastPatId) {
      lastPatId = patId;
      buildTrackerRows(patId);
      elTrkPat.textContent   = String(patId).padStart(2,'0');
      elTrkOrder.textContent = String(state.orderIndex || 0).padStart(2,'0');
    }
    highlightTrackerRow(state.row || 0);

    // Keep tempo display in sync
    if (state.tempoBpm) {
      const t = `${state.tempoBpm} BPM · ${fmtSongLength(currentSong)}`;
      if (elSongBpm.textContent !== t) elSongBpm.textContent = t;
    }
  }
}

// ── Event handlers ────────────────────────────────────────────────────────────

// Style buttons
elStyleBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    elStyleBtns.forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    currentStyle = btn.dataset.style;
  });
});

// Tempo input → update session in real time
elTempo.addEventListener('change', () => {
  const bpm = parseInt(elTempo.value, 10);
  if (bpm >= 80 && bpm <= 200 && session && SID_OK) {
    try { session.setTempo(bpm); } catch(_) {}
  }
});

// Play
elBtnPlay.addEventListener('click', () => {
  if (!SID_OK || !session) {
    setStatus('error', 'ENGINE SAKNAS');
    return;
  }
  startPlayback();
});

// Stop
elBtnStop.addEventListener('click', stopPlayback);

// Generate
elBtnGen.addEventListener('click', async () => {
  if (!IPC_OK) { setStatus('error', 'IPC SAKNAS'); return; }
  if (isGenerating) return;

  const prompt   = elPrompt.value.trim() || `${currentStyle} original tune`;
  const tempoBpm = parseInt(elTempo.value, 10) || 136;
  const lengthSec = Math.min(600, Math.max(30, parseInt(elLength && elLength.value, 10) || 60));

  isGenerating = true;
  stopPlayback();
  setStatus('busy', 'KOMPONERAR… 0 S');
  updateButtonStates();
  const unsubProgress = window.sidgen.onComposeProgress
    ? window.sidgen.onComposeProgress((msg) => setStatus('busy', String(msg).toUpperCase()))
    : null;
  if (typeof actReset === 'function') actReset();
  if (typeof actLog === 'function') actLog('info', 'Ny låt: ' + currentStyle + ', ' + tempoBpm + ' BPM, minst ' + lengthSec + ' s. "' + prompt + '"');
  const unsubActivity = window.sidgen.onComposeActivity
    ? window.sidgen.onComposeActivity((a) => {
        if (!a) return;
        if (a.kind === 'text') { if (typeof actText === 'function') actText(a.text); }
        else if (a.kind === 'thinking') { if (typeof actThinking === 'function') actThinking(a.text); }
        else if (typeof actLog === 'function') actLog(a.kind, a.text);
      })
    : null;

  try {
    const thinking = !!(elThinking && elThinking.checked);
    const song = await window.sidgen.compose({ prompt, style: currentStyle, tempoBpm, lengthSec, thinking });
    if (song && song.title) {
      currentSong = song;
      currentSongId = null;
      lastPrompt = prompt;
      if (typeof actLog === 'function') actLog('done', '"' + song.title + '" klar. Spelar upp. Tryck SPARA för att behålla den.');
      if (typeof renderLibrary === 'function') renderLibrary();
      if (SID_OK) {
        createSession(song);
        // Build tracker for first pattern
        const firstPatId = song.order && song.order[0] != null ? song.order[0] : 0;
        buildTrackerRows(firstPatId);
        elTrkPat.textContent = String(firstPatId).padStart(2,'0');
      }
      updateSongInfo(song);
      setStatus('idle', 'KLAR');
      // Auto-play after successful generation
      startPlayback();
    } else if (song && song.cancelled) {
      setStatus('idle', 'AVBRUTEN');
      if (typeof actLog === 'function') actLog('warn', 'Avbruten.');
    } else {
      setStatus('error', song && song.error ? 'FEL: ' + song.error.substring(0,30) : 'GENERATION MISSLYCKADES');
      if (typeof actLog === 'function') actLog('error', song && song.error ? song.error : 'Generering misslyckades');
    }
  } catch (err) {
    setStatus('error', 'FEL: ' + String(err.message || err).substring(0,30));
    if (typeof actLog === 'function') actLog('error', String(err.message || err));
  } finally {
    if (typeof unsubProgress === 'function') unsubProgress();
    if (typeof unsubActivity === 'function') unsubActivity();
    isGenerating = false;
    updateButtonStates();
  }
});

// Cancel generation
if (elBtnCancel) {
  elBtnCancel.addEventListener('click', async () => {
    if (!isGenerating || !window.sidgen.cancelCompose) return;
    setStatus('busy', 'AVBRYTER…');
    try { await window.sidgen.cancelCompose(); } catch (_) {}
  });
}

// Load a song object into the player (used by the library)
function loadSongIntoPlayer(song) {
  stopPlayback();
  currentSong = song;
  if (SID_OK) createSession(song);
  updateSongInfo(song);
  elTempo.value = song.tempoBpm || 136;
  const firstPatId = song.order && song.order[0] != null ? song.order[0] : 0;
  buildTrackerRows(firstPatId);
  elTrkPat.textContent = String(firstPatId).padStart(2,'0');
  updateButtonStates();
}

// Export .sid
elBtnSid.addEventListener('click', async () => {
  if (!IPC_OK || !currentSong) return;
  setStatus('busy', 'EXPORTERAR…');
  try {
    const res = await window.sidgen.exportSid(currentSong);
    setStatus('idle', res && res.ok ? `SPARAD: ${(res.path || '').split(/[\\/]/).pop()}` : 'EXPORT MISSLYCKADES');
  } catch (err) {
    setStatus('error', 'FEL VID EXPORT');
  }
});

// Export WAV
elBtnWav.addEventListener('click', async () => {
  if (!IPC_OK || !currentSong) return;
  setStatus('busy', 'RENDERAR WAV…');
  try {
    const res = await window.sidgen.exportWav(currentSong);
    setStatus('idle', res && res.ok ? `SPARAD: ${(res.path || '').split(/[\\/]/).pop()}` : 'EXPORT MISSLYCKADES');
  } catch (err) {
    setStatus('error', 'FEL VID WAV-EXPORT');
  }
});

// ── Resize handling ───────────────────────────────────────────────────────────
function onResize() {
  resizeRasterCanvas();
  resizeScrollerCanvas();
}

window.addEventListener('resize', onResize);

// ── Initialisation ────────────────────────────────────────────────────────────
async function init() {
  resizeRasterCanvas();
  resizeScrollerCanvas();

  // Warn if engine or IPC is missing
  if (!SID_OK) {
    setStatus('error', 'SID ENGINE SAKNAS — PLAYBACK INAKTIVERAT');
    console.warn('[sidgen] window.SidEngine not found — playback disabled.');
  }
  if (!IPC_OK) {
    console.warn('[sidgen] window.sidgen IPC not found — running outside Electron?');
  }

  // Load demo song
  let song = null;
  if (IPC_OK) {
    try {
      song = await window.sidgen.getDemoSong();
    } catch (err) {
      console.warn('[sidgen] getDemoSong failed:', err);
    }
  }

  if (!song) {
    // Minimal inline fallback so the UI shows something
    song = {
      title: 'Azure Crack', author: 'SID Demo Composer',
      style: 'triad-intro', tempoBpm: 136, speed: 2, restart: 0,
      filter: { mode: 'lowpass', resonance: 10, cutoff: 480 },
      instruments: [
        { id:1, name:'bass',  waveform:'saw',   ad:0,  sr:200, pulseWidth:2048, pwm:null, vibrato:null, hardRestart:true,  filter:true,  arpeggio:null },
        { id:2, name:'arp',   waveform:'pulse', ad:1,  sr:167, pulseWidth:1024, pwm:{depth:200,speed:3}, vibrato:null, hardRestart:true, filter:true, arpeggio:[0,3,7] },
        { id:3, name:'lead',  waveform:'tri',   ad:18, sr:200, pulseWidth:2048, pwm:null, vibrato:{depth:80,speed:4}, hardRestart:true, filter:false, arpeggio:null },
        { id:4, name:'noise', waveform:'noise', ad:0,  sr:16,  pulseWidth:0,    pwm:null, vibrato:null, hardRestart:true,  filter:false, arpeggio:null }
      ],
      patterns: [{
        id: 0, rows: 16,
        tracks: [
          [ {note:'C-2',ins:1,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'G-2',ins:1,cmd:null},
            {note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'A-2',ins:1,cmd:null},{note:'---',ins:null,cmd:null},
            {note:'---',ins:null,cmd:null},{note:'F-2',ins:1,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},
            {note:'G-2',ins:1,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null} ],
          [ {note:'C-3',ins:2,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},
            {note:'F-3',ins:2,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},
            {note:'A-3',ins:2,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},
            {note:'G-3',ins:2,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null} ],
          [ {note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'E-4',ins:3,cmd:null},{note:'---',ins:null,cmd:null},
            {note:'---',ins:null,cmd:null},{note:'D-4',ins:3,cmd:null},{note:'---',ins:null,cmd:null},{note:'C-4',ins:3,cmd:null},
            {note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'D-4',ins:3,cmd:null},{note:'---',ins:null,cmd:null},
            {note:'E-4',ins:3,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null},{note:'---',ins:null,cmd:null} ]
        ]
      }],
      order: [0,0,0,0]
    };
  }

  currentSong = song;

  if (SID_OK) {
    createSession(song);
  }

  updateSongInfo(song);

  // Set tempo input to match song
  elTempo.value = song.tempoBpm || 136;

  // Build initial tracker for first pattern
  const firstPatId = song.order && song.order[0] != null ? song.order[0] : 0;
  buildTrackerRows(firstPatId);
  elTrkPat.textContent = String(firstPatId).padStart(2,'0');

  updateButtonStates();
  if (SID_OK) {
    setStatus('idle', 'IDLE');
  }

  // Start animation loop
  rafId = requestAnimationFrame(animLoop);
}

// ── Wait for fonts then initialise ───────────────────────────────────────────
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(init).catch(init);
} else {
  window.addEventListener('DOMContentLoaded', init);
}
