'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sidgen', {
  compose: (args) => ipcRenderer.invoke('sidgen:compose', args),
  getDemoSong: () => ipcRenderer.invoke('sidgen:getDemoSong'),
  exportSid: (song) => ipcRenderer.invoke('sidgen:exportSid', song),
  exportWav: (song) => ipcRenderer.invoke('sidgen:exportWav', song),
  onComposeProgress: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('sidgen:compose-progress', handler);
    return () => ipcRenderer.removeListener('sidgen:compose-progress', handler);
  }
});
