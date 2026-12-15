'use strict';

/**
 * library.js — saved songs, one JSON file per song in <project>/songs/.
 * File format: { id, name, savedAt, updatedAt, style, tempoBpm, prompt, song }
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SONGS_DIR = path.join(__dirname, '..', 'songs');

function ensureDir() {
  fs.mkdirSync(SONGS_DIR, { recursive: true });
  return SONGS_DIR;
}

function cleanName(name) {
  const n = String(name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
  return n || 'Namnlös låt';
}

function fileFor(id) {
  if (!/^[a-z0-9-]+$/i.test(String(id || ''))) throw new Error('Ogiltigt låt-id');
  return path.join(ensureDir(), id + '.json');
}

function readEntry(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || !data.id || !data.song) throw new Error('Trasig låtfil: ' + path.basename(file));
  return data;
}

function summary(e) {
  const meta = (e.song && e.song._composeMeta) || {};
  return {
    id: e.id,
    name: e.name,
    savedAt: e.savedAt,
    updatedAt: e.updatedAt || e.savedAt,
    style: e.style || (e.song && e.song.style) || '',
    tempoBpm: e.tempoBpm || (e.song && e.song.tempoBpm) || null,
    durationSec: meta.durationSec || null
  };
}

function list() {
  ensureDir();
  const out = [];
  for (const f of fs.readdirSync(SONGS_DIR)) {
    if (!f.endsWith('.json')) continue;
    try { out.push(summary(readEntry(path.join(SONGS_DIR, f)))); } catch (_) { /* skip broken files */ }
  }
  out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  return out;
}

function save({ name, song, prompt } = {}) {
  if (!song || !Array.isArray(song.patterns)) throw new Error('Ingen låt att spara');
  const id = Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
  const now = new Date().toISOString();
  const entry = {
    id,
    name: cleanName(name || song.title),
    savedAt: now,
    updatedAt: now,
    style: song.style || '',
    tempoBpm: song.tempoBpm || null,
    prompt: prompt || '',
    song: Object.assign({}, song, { title: cleanName(name || song.title) })
  };
  fs.writeFileSync(fileFor(id), JSON.stringify(entry, null, 2), 'utf8');
  return summary(entry);
}

function load(id) {
  const e = readEntry(fileFor(id));
  return Object.assign({}, e, { summary: summary(e) });
}

function rename(id, name) {
  const file = fileFor(id);
  const e = readEntry(file);
  e.name = cleanName(name);
  e.song.title = e.name;
  e.updatedAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(e, null, 2), 'utf8');
  return summary(e);
}

function remove(id) {
  fs.unlinkSync(fileFor(id));
  return { ok: true };
}

module.exports = { list, save, load, rename, remove, ensureDir, SONGS_DIR };
