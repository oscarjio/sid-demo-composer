/* library-ui.js — song library panel, save/rename dialog and activity log.
   Runs after app.js and uses its globals (currentSong, currentSongId,
   lastPrompt, currentStyle, isGenerating, loadSongIntoPlayer, setStatus). */
'use strict';

// ── Activity log ─────────────────────────────────────────────────────────────
const elActLog    = document.getElementById('activity-log');
const elLive      = document.getElementById('live-output');
const elLiveStats = document.getElementById('live-stats');
let actStart = Date.now();
let liveText = '';
let liveMode = null; // 'thinking' | 'text'
let thinkChars = 0;

function actReset() {
  actStart = Date.now();
  liveText = '';
  liveMode = null;
  thinkChars = 0;
  elActLog.innerHTML = '';
  elLive.textContent = '';
  elLiveStats.textContent = '';
}

function actLog(kind, text) {
  const line = document.createElement('div');
  line.className = 'act-line act-' + (kind || 'info');
  const t = document.createElement('span');
  t.className = 'act-time';
  const sec = Math.round((Date.now() - actStart) / 1000);
  t.textContent = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  line.appendChild(t);
  line.appendChild(document.createTextNode(String(text)));
  elActLog.appendChild(line);
  while (elActLog.childNodes.length > 300) elActLog.removeChild(elActLog.firstChild);
  elActLog.scrollTop = elActLog.scrollHeight;
}

function actThinking(chunk) {
  if (liveMode !== 'thinking') {
    liveMode = 'thinking';
    liveText += (liveText ? '\n\n' : '') + '[ TÄNKER ]\n';
  }
  thinkChars += chunk.length;
  liveText += chunk;
  elLive.textContent = liveText.length > 20000 ? liveText.slice(-20000) : liveText;
  elLive.scrollTop = elLive.scrollHeight;
  elLiveStats.textContent = '· tänker, ' + thinkChars + ' tecken';
}

function actText(chunk) {
  if (liveMode !== 'text') {
    liveMode = 'text';
    if (liveText) liveText += '\n\n[ LÅTEN ]\n';
  }
  liveText += chunk;
  elLive.textContent = liveText.length > 20000 ? liveText.slice(-20000) : liveText;
  elLive.scrollTop = elLive.scrollHeight;
  const rows = liveText.split('\n').length;
  elLiveStats.textContent = '· ' + (liveText.length / 1024).toFixed(1) + ' KB, ' + rows + ' rader';
}

// ── Library ──────────────────────────────────────────────────────────────────
const elLibList   = document.getElementById('library-list');
const elOpenDir   = document.getElementById('btn-open-folder');
const elDialog    = document.getElementById('name-dialog');
const elDlgTitle  = document.getElementById('name-dialog-title');
const elNameInput = document.getElementById('name-input');
const elDice      = document.getElementById('btn-dice');
const elSuggest   = document.getElementById('name-suggestions');
const elNameOk    = document.getElementById('btn-name-ok');
const elNameCancel= document.getElementById('btn-name-cancel');

let libSongs = [];
let pendingDelete = null;
let dialogMode = null; // { type: 'save' } | { type: 'rename', id }

function fmtDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('sv-SE') + ' ' + d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  } catch (_) { return ''; }
}

async function refreshLibrary() {
  if (!window.sidgen || !window.sidgen.listSongs) return;
  const res = await window.sidgen.listSongs();
  libSongs = Array.isArray(res) ? res : [];
  if (res && res.error) actLog('error', 'Biblioteket: ' + res.error);
  renderLibrary();
}

function renderLibrary() {
  elLibList.innerHTML = '';
  if (!libSongs.length) {
    const e = document.createElement('div');
    e.className = 'lib-empty';
    e.textContent = 'INGA SPARADE LÅTAR ÄN. GENERERA EN OCH TRYCK SPARA.';
    elLibList.appendChild(e);
    return;
  }
  for (const s of libSongs) {
    const item = document.createElement('div');
    item.className = 'lib-item' + (s.id === currentSongId ? ' current' : '');
    item.title = s.name;

    const main = document.createElement('div');
    main.className = 'lib-main';
    const nm = document.createElement('div');
    nm.className = 'lib-name';
    nm.textContent = s.name;
    const meta = document.createElement('div');
    meta.className = 'lib-meta';
    const dur = s.durationSec ? Math.floor(s.durationSec / 60) + ':' + String(Math.round(s.durationSec % 60)).padStart(2, '0') : '';
    meta.textContent = [String(s.style || '').toUpperCase(), dur, s.tempoBpm ? s.tempoBpm + ' BPM' : '', fmtDate(s.savedAt)]
      .filter(Boolean).join(' · ');
    main.appendChild(nm);
    main.appendChild(meta);
    item.appendChild(main);

    const ren = document.createElement('button');
    ren.className = 'lib-btn';
    ren.textContent = '✎';
    ren.title = 'Byt namn';
    ren.addEventListener('click', (ev) => { ev.stopPropagation(); openDialog({ type: 'rename', id: s.id }, s.name, s.style); });

    const del = document.createElement('button');
    const armed = pendingDelete === s.id;
    del.className = 'lib-btn' + (armed ? ' danger' : '');
    del.textContent = armed ? 'SÄKER?' : '✕';
    del.title = 'Ta bort';
    del.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      if (pendingDelete !== s.id) { pendingDelete = s.id; renderLibrary(); return; }
      pendingDelete = null;
      const r = await window.sidgen.deleteSong(s.id);
      if (r && r.error) { setStatus('error', 'KUNDE INTE TA BORT'); actLog('error', r.error); }
      else { if (currentSongId === s.id) currentSongId = null; setStatus('idle', 'BORTTAGEN'); }
      refreshLibrary();
    });

    item.appendChild(ren);
    item.appendChild(del);
    item.addEventListener('click', () => loadFromLibrary(s.id));
    elLibList.appendChild(item);
  }
}

async function loadFromLibrary(id) {
  if (isGenerating) return;
  pendingDelete = null;
  const res = await window.sidgen.loadSong(id);
  if (!res || res.error || !res.song) {
    setStatus('error', 'KUNDE INTE LADDA');
    if (res && res.error) actLog('error', res.error);
    return;
  }
  loadSongIntoPlayer(res.song);
  currentSongId = res.id;
  lastPrompt = res.prompt || '';
  renderLibrary();
  setStatus('idle', 'LADDAD: ' + res.name);
  startPlayback();
}

// ── Name dialog ──────────────────────────────────────────────────────────────
function fillSuggestions(style, keep) {
  elSuggest.innerHTML = '';
  const list = window.SidNames ? window.SidNames.several(style, 4, [keep]) : [];
  for (const n of list) {
    const chip = document.createElement('button');
    chip.className = 'name-chip';
    chip.textContent = n;
    chip.addEventListener('click', () => { elNameInput.value = n; elNameInput.focus(); });
    elSuggest.appendChild(chip);
  }
}

function openDialog(mode, initialName, style) {
  dialogMode = mode;
  elDlgTitle.textContent = mode.type === 'rename' ? '★ BYT NAMN ★' : '★ SPARA LÅT ★';
  elNameOk.textContent = mode.type === 'rename' ? 'BYT NAMN' : 'SPARA';
  const st = style || (currentSong && currentSong.style) || currentStyle;
  elNameInput.value = initialName || (window.SidNames ? window.SidNames.generate(st) : '');
  fillSuggestions(st, elNameInput.value);
  elDialog.classList.remove('hidden');
  setTimeout(() => { elNameInput.focus(); elNameInput.select(); }, 0);
}

function closeDialog() {
  elDialog.classList.add('hidden');
  dialogMode = null;
}

async function confirmDialog() {
  if (!dialogMode) return;
  const name = elNameInput.value.trim() || (window.SidNames ? window.SidNames.generate(currentStyle) : 'Namnlös låt');
  const mode = dialogMode;
  closeDialog();
  if (mode.type === 'save') {
    if (!currentSong) return;
    const res = await window.sidgen.saveSong({ name, song: currentSong, prompt: lastPrompt });
    if (!res || res.error) { setStatus('error', 'KUNDE INTE SPARA'); if (res && res.error) actLog('error', res.error); return; }
    currentSongId = res.id;
    currentSong.title = res.name;
    updateSongInfo(currentSong);
    setStatus('idle', 'SPARAD: ' + res.name);
    actLog('done', 'Sparad i biblioteket som "' + res.name + '"');
  } else if (mode.type === 'rename') {
    const res = await window.sidgen.renameSong({ id: mode.id, name });
    if (!res || res.error) { setStatus('error', 'KUNDE INTE BYTA NAMN'); if (res && res.error) actLog('error', res.error); return; }
    if (currentSongId === mode.id && currentSong) { currentSong.title = res.name; updateSongInfo(currentSong); }
    setStatus('idle', 'NYTT NAMN: ' + res.name);
  }
  refreshLibrary();
}

elBtnSave.addEventListener('click', () => {
  if (!currentSong || isGenerating) return;
  // Suggest Claude's own title first, the dice gives demoscene alternatives.
  openDialog({ type: 'save' }, currentSong.title, currentSong.style);
});
elDice.addEventListener('click', () => {
  const st = (currentSong && currentSong.style) || currentStyle;
  elNameInput.value = window.SidNames.generate(st);
  fillSuggestions(st, elNameInput.value);
  elNameInput.focus();
});
elNameOk.addEventListener('click', confirmDialog);
elNameCancel.addEventListener('click', closeDialog);
elNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') confirmDialog();
  else if (e.key === 'Escape') closeDialog();
});
elDialog.addEventListener('click', (e) => { if (e.target === elDialog) closeDialog(); });
elOpenDir.addEventListener('click', () => { if (window.sidgen.openSongsFolder) window.sidgen.openSongsFolder(); });

actLog('info', 'Redo. Tryck GENERERA så syns här vad Claude gör.');
refreshLibrary();
