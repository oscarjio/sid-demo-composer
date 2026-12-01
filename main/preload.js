'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sidgen', {
  compose: (args) => ipcRenderer.invoke('sidgen:compose', args),
  getDemoSong: () => ipcRenderer.invoke('sidgen:getDemoSong'),
  exportSid: (song) => ipcRenderer.invoke('sidgen:exportSid', song),
  exportWav: (song) => ipcRenderer.invoke('sidgen:exportWav', song)
});
