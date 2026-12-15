'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const { validate, repair } = require('../lib/song-schema');
const { composeSong, cancelCompose } = require('./compose');
const library = require('./library');

let SidEngine;
function getSidEngine() {
  if (!SidEngine) {
    try {
      SidEngine = require('../lib/sid/index');
    } catch (e) {
      console.warn('SidEngine not available:', e.message);
    }
  }
  return SidEngine;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'SID Demo Composer',
    backgroundColor: '#0010a0',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    show: false
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    win.show();
  });

  return win;
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// --- IPC handlers ---

ipcMain.handle('sidgen:getDemoSong', async () => {
  try {
    const demoPath = path.join(__dirname, '..', 'lib', 'demo-song.json');
    const raw = fs.readFileSync(demoPath, 'utf8');
    const song = JSON.parse(raw);
    return repair(song);
  } catch (err) {
    return { error: `Failed to load demo song: ${err.message}` };
  }
});

ipcMain.handle('sidgen:compose', async (event, { prompt, style, tempoBpm, model, lengthSec, thinking } = {}) => {
  try {
    const song = await composeSong({
      prompt,
      style,
      tempoBpm,
      model,
      lengthSec,
      thinking: !!thinking,
      onProgress: (msg) => {
        try { event.sender.send('sidgen:compose-progress', msg); } catch (_) {}
      },
      onActivity: (a) => {
        try { event.sender.send('sidgen:compose-activity', a); } catch (_) {}
      }
    });
    return song;
  } catch (err) {
    return { error: err.message, cancelled: !!err.cancelled };
  }
});

ipcMain.handle('sidgen:cancelCompose', async () => cancelCompose());

// --- Song library ---
ipcMain.handle('sidgen:listSongs', async () => {
  try { return library.list(); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('sidgen:saveSong', async (_e, { name, song, prompt } = {}) => {
  try { return library.save({ name, song, prompt }); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('sidgen:loadSong', async (_e, id) => {
  try { return library.load(id); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('sidgen:renameSong', async (_e, { id, name } = {}) => {
  try { return library.rename(id, name); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('sidgen:deleteSong', async (_e, id) => {
  try { return library.remove(id); } catch (err) { return { error: err.message }; }
});
ipcMain.handle('sidgen:openSongsFolder', async () => {
  const dir = library.ensureDir();
  const err = await shell.openPath(dir);
  return err ? { error: err } : { ok: true, path: dir };
});

ipcMain.handle('sidgen:exportSid', async (_event, song) => {
  const engine = getSidEngine();
  if (!engine) {
    return { ok: false, error: 'SID engine not available' };
  }

  const win = BrowserWindow.getFocusedWindow();
  const result = await dialog.showSaveDialog(win || undefined, {
    title: 'Export .sid file',
    defaultPath: `${(song && song.title) || 'tune'}.sid`,
    filters: [{ name: 'SID files', extensions: ['sid'] }]
  });

  if (result.canceled || !result.filePath) return { ok: false };

  try {
    const buf = engine.buildPsid(song);
    fs.writeFileSync(result.filePath, buf);
    return { ok: true, path: result.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('sidgen:exportWav', async (_event, song) => {
  const engine = getSidEngine();
  if (!engine) {
    return { ok: false, error: 'SID engine not available' };
  }

  const win = BrowserWindow.getFocusedWindow();
  const result = await dialog.showSaveDialog(win || undefined, {
    title: 'Export WAV file',
    defaultPath: `${(song && song.title) || 'tune'}.wav`,
    filters: [{ name: 'WAV files', extensions: ['wav'] }]
  });

  if (result.canceled || !result.filePath) return { ok: false };

  try {
    const { songDurationSec } = require('../lib/compact-song');
    const secs = Math.min(600, Math.max(5, Math.ceil(songDurationSec(song) || 30)));
    const buf = engine.renderWav(song, secs);
    fs.writeFileSync(result.filePath, buf);
    return { ok: true, path: result.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
