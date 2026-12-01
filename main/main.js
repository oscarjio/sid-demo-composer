'use strict';

const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const { validate, repair } = require('../lib/song-schema');
const { composeSong } = require('./compose');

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
    width: 1280,
    height: 800,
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

ipcMain.handle('sidgen:compose', async (event, { prompt, style, tempoBpm, model } = {}) => {
  try {
    const song = await composeSong({
      prompt,
      style,
      tempoBpm,
      model,
      onProgress: (msg) => {
        try { event.sender.send('sidgen:compose-progress', msg); } catch (_) {}
      }
    });
    return song;
  } catch (err) {
    return { error: err.message };
  }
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
    const buf = engine.renderWav(song, 30);
    fs.writeFileSync(result.filePath, buf);
    return { ok: true, path: result.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
