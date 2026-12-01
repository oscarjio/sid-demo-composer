'use strict';

/**
 * smoke-test.js — headless verification for SID Demo Composer
 *
 * Tests:
 * 1. Load demo-song.json, validate (must be ok), repair
 * 2. SidEngine.buildPsid(demo) — bytes 0-3 must be "PSID"; writes sample.sid
 * 3. SidEngine.renderWav(demo, 2) — writes sample.wav; asserts size plausible and not silent
 * 4. Exit 0 on success, 1 on failure
 *
 * Optional flag: --generate  calls composeSong and writes sample-generated.json
 */

const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let failed = 0;

function pass(msg) {
  console.log(`  [PASS] ${msg}`);
  passed++;
}

function fail(msg) {
  console.error(`  [FAIL] ${msg}`);
  failed++;
}

function assert(condition, msg) {
  if (condition) pass(msg);
  else fail(msg);
}

async function main() {
  const doGenerate = process.argv.includes('--generate');

  console.log('=== SID Demo Composer smoke test ===\n');

  // --- Step 1: Load and validate demo song ---
  console.log('Step 1: Load demo-song.json');
  let demo;
  try {
    const raw = fs.readFileSync(path.join(ROOT, 'lib', 'demo-song.json'), 'utf8');
    demo = JSON.parse(raw);
    pass('demo-song.json parsed');
  } catch (e) {
    fail(`Failed to load demo-song.json: ${e.message}`);
    process.exit(1);
  }

  let schema;
  try {
    schema = require(path.join(ROOT, 'lib', 'song-schema'));
    pass('song-schema.js loaded');
  } catch (e) {
    fail(`Failed to load song-schema.js: ${e.message}`);
    process.exit(1);
  }

  const { ok: validOk, errors: validErrors } = schema.validate(demo);
  assert(validOk, `demo song validates (errors: ${validErrors.join(', ') || 'none'})`);

  demo = schema.repair(demo);
  pass('demo song repaired');

  // --- Step 2: Load SID engine ---
  console.log('\nStep 2: Load SID engine');
  let SidEngine;
  try {
    SidEngine = require(path.join(ROOT, 'lib', 'sid', 'index'));
    pass('lib/sid/index.js loaded');
  } catch (e) {
    fail(`Failed to load lib/sid/index.js: ${e.message}`);
    console.error('  (Agent A must implement lib/sid/index.js)');
    process.exit(1);
  }

  // --- Step 3: buildPsid ---
  console.log('\nStep 3: buildPsid');
  let psidBuf;
  try {
    psidBuf = SidEngine.buildPsid(demo);
    pass('buildPsid() returned without error');
  } catch (e) {
    fail(`buildPsid() threw: ${e.message}`);
    process.exit(1);
  }

  assert(Buffer.isBuffer(psidBuf), 'buildPsid() returned a Buffer');
  assert(psidBuf.length >= 128, `PSID buffer size >= 128 (got ${psidBuf.length})`);

  const magic = psidBuf.slice(0, 4).toString('ascii');
  assert(magic === 'PSID', `First 4 bytes are "PSID" (got "${magic}")`);

  const sidPath = path.join(ROOT, 'sample.sid');
  try {
    fs.writeFileSync(sidPath, psidBuf);
    pass(`Wrote ${sidPath} (${psidBuf.length} bytes)`);
  } catch (e) {
    fail(`Failed to write sample.sid: ${e.message}`);
  }

  // --- Step 4: renderWav ---
  console.log('\nStep 4: renderWav');
  let wavBuf;
  try {
    wavBuf = SidEngine.renderWav(demo, 2, 44100);
    pass('renderWav(demo, 2) returned without error');
  } catch (e) {
    fail(`renderWav() threw: ${e.message}`);
    process.exit(1);
  }

  assert(Buffer.isBuffer(wavBuf), 'renderWav() returned a Buffer');

  // Minimum plausible size: RIFF header (44 bytes) + 2s * 44100 * 2 bytes = ~176444 bytes
  const minSize = 44 + 2 * 44100 * 2;
  assert(wavBuf.length >= minSize, `WAV size ${wavBuf.length} >= ${minSize}`);

  // Check RIFF header
  const riffMagic = wavBuf.slice(0, 4).toString('ascii');
  assert(riffMagic === 'RIFF', `WAV starts with "RIFF" (got "${riffMagic}")`);

  // Check not silent: read PCM samples (16-bit little-endian, skip 44-byte header)
  let peak = 0;
  let sumSq = 0;
  const dataOffset = 44;
  const numSamples = Math.floor((wavBuf.length - dataOffset) / 2);
  for (let i = 0; i < numSamples; i++) {
    const sample = wavBuf.readInt16LE(dataOffset + i * 2) / 32768;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / numSamples);

  assert(peak > 0.01, `WAV peak > 0.01 (got ${peak.toFixed(4)}) — not silent`);
  assert(rms > 0.001, `WAV RMS > 0.001 (got ${rms.toFixed(4)}) — not silent`);

  const wavPath = path.join(ROOT, 'sample.wav');
  try {
    fs.writeFileSync(wavPath, wavBuf);
    pass(`Wrote ${wavPath} (${wavBuf.length} bytes, peak=${peak.toFixed(4)}, rms=${rms.toFixed(4)})`);
  } catch (e) {
    fail(`Failed to write sample.wav: ${e.message}`);
  }

  // --- Step 5 (optional): generate ---
  if (doGenerate) {
    console.log('\nStep 5: --generate (composeSong)');
    const startTime = Date.now();
    try {
      const { composeSong } = require(path.join(ROOT, 'main', 'compose'));
      const generated = await composeSong({
        prompt: 'kort original crack-intro, 136 bpm, punchig bas och snabba arpeggion',
        style: 'triad-intro',
        tempoBpm: 136
      });
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      const { ok: genOk, errors: genErrors } = schema.validate(generated);
      assert(genOk, `Generated song validates (${elapsed}s, errors: ${genErrors.join(', ') || 'none'})`);
      const genPath = path.join(ROOT, 'sample-generated.json');
      fs.writeFileSync(genPath, JSON.stringify(generated, null, 2));
      pass(`Wrote ${genPath} (title: "${generated.title}", elapsed: ${elapsed}s)`);
    } catch (e) {
      fail(`Generation failed: ${e.message}`);
    }
  }

  // --- Summary ---
  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Unexpected error:', err);
  process.exit(1);
});
