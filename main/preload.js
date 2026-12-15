'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sidgen', {
  compose: (args) => ipcRenderer.invoke('sidgen:compose', args),
  getDemoSong: () => ipcRenderer.invoke('sidgen:getDemoSong'),
  exportSid: (song) => ipcRenderer.invoke('sidgen:exportSid', song),
  exportWav: (song) => ipcRenderer.invoke('sidgen:exportWav', song),
  cancelCompose: () => ipcRenderer.invoke('sidgen:cancelCompose'),
  listSongs: () => ipcRenderer.invoke('sidgen:listSongs'),
  saveSong: (args) => ipcRenderer.invoke('sidgen:saveSong', args),
  loadSong: (id) => ipcRenderer.invoke('sidgen:loadSong', id),
  renameSong: (args) => ipcRenderer.invoke('sidgen:renameSong', args),
  deleteSong: (id) => ipcRenderer.invoke('sidgen:deleteSong', id),
  openSongsFolder: () => ipcRenderer.invoke('sidgen:openSongsFolder'),
  onComposeActivity: (cb) => {
    const handler = (_event, a) => cb(a);
    ipcRenderer.on('sidgen:compose-activity', handler);
    return () => ipcRenderer.removeListener('sidgen:compose-activity', handler);
  },
  onComposeProgress: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('sidgen:compose-progress', handler);
    return () => ipcRenderer.removeListener('sidgen:compose-progress', handler);
  }
});
