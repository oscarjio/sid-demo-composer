/* SID Demo Composer — SID-style engine + tracker + WAV/PSID export.
 * Works in Node (CommonJS) and in the browser as window.SidEngine.
 * Original player/synth for this app. Optional vendor/jsSID.js is not required at runtime.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SidEngine = api;
  if (typeof self !== 'undefined' && typeof window === 'undefined') self.SidEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var NOTE_BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  var PAL_CLOCK = 985248;
  var TICK_HZ = 50;

  function clamp(n, lo, hi) {
    if (n < lo) return lo;
    if (n > hi) return hi;
    return n;
  }

  function parseNote(n) {
    if (!n || n === '---' || n === '===') return null;
    var m = /^([A-G])(#?)-?([1-6])$/.exec(n);
    if (!m) return null;
    var sem = NOTE_BASE[m[1]] + (m[2] ? 1 : 0) + (parseInt(m[3], 10) + 1) * 12; // C-1 ~ 24
    return sem;
  }

  function sidFreq(semitone) {
    // SID frequency register: freq = noteHz * 16777216 / clock
    var hz = 440 * Math.pow(2, (semitone - 69) / 12);
    var f = Math.round(hz * 16777216 / PAL_CLOCK);
    return clamp(f, 0, 65535);
  }

  function waveMask(name) {
    switch (name) {
      case 'tri': return 0x10;
      case 'saw': return 0x20;
      case 'pulse': return 0x40;
      case 'noise': return 0x80;
      case 'saw+tri': return 0x30;
      case 'pulse+tri': return 0x50;
      case 'pulse+saw': return 0x60;
      default: return 0x20;
    }
  }

  function instById(song, id) {
    if (!song.instruments) return null;
    for (var i = 0; i < song.instruments.length; i++) {
      if (song.instruments[i].id === id) return song.instruments[i];
    }
    return null;
  }

  // --- tiny SID chip ---
  function Chip() {
    this.voices = [new Voice(), new Voice(), new Voice()];
    this.cutoff = 400;
    this.resonance = 8;
    this.mode = 'lowpass';
    this.voiceFilter = [false, false, false];
    this.lp = 0; this.bp = 0; this.hp = 0;
    this.vol = 15;
  }

  function Voice() {
    this.freq = 0;
    this.pw = 0x800;
    this.wave = 0x20;
    this.gate = false;
    this.ad = 0; this.sr = 0xf8;
    this.phase = 0;
    this.lfsr = 0x7ffff8;
    this.env = 0;
    this.envState = 0; // 0 rel/off, 1 atk, 2 dec, 3 sus
    this.out = 0;
  }

  // SID envelope rates (approx, in samples at 44100 for 0-255 range)
  var ATK_MS = [2, 8, 16, 24, 38, 56, 68, 80, 100, 250, 500, 800, 1000, 3000, 5000, 8000];
  var DR_MS = [6, 24, 48, 72, 114, 168, 204, 240, 300, 750, 1500, 2400, 3000, 9000, 15000, 24000];

  Voice.prototype.setControl = function (wave, gate) {
    var was = this.gate;
    this.wave = wave;
    this.gate = gate;
    if (gate && !was) {
      this.envState = 1;
      this.env = 0;
    } else if (!gate && was) {
      this.envState = 0;
    }
  };

  Voice.prototype.tickEnv = function (sr) {
    var a = (this.ad >> 4) & 0xf;
    var d = this.ad & 0xf;
    var s = (this.sr >> 4) & 0xf;
    var r = this.sr & 0xf;
    var sus = (s / 15) * 1;
    var step;
    if (this.envState === 1) {
      step = 1 / (sr * (ATK_MS[a] / 1000) + 1);
      this.env += step;
      if (this.env >= 1) { this.env = 1; this.envState = 2; }
    } else if (this.envState === 2) {
      step = 1 / (sr * (DR_MS[d] / 1000) + 1);
      this.env -= step;
      if (this.env <= sus) { this.env = sus; this.envState = 3; }
    } else if (this.envState === 3) {
      this.env = sus;
      if (!this.gate) this.envState = 0;
    } else {
      step = 1 / (sr * (DR_MS[r] / 1000) + 1);
      this.env -= step;
      if (this.env < 0) this.env = 0;
    }
  };

  Voice.prototype.sample = function (sr) {
    this.tickEnv(sr);
    if (this.env <= 0 && !this.gate) { this.out = 0; return 0; }
    var inc = (this.freq * PAL_CLOCK / 16777216) / sr;
    this.phase += inc;
    this.phase -= Math.floor(this.phase);
    var p = this.phase;
    var v = 0, n = 0;
    var w = this.wave;
    if (w & 0x80) {
      // clock LFSR roughly once per phase wrap region
      var bit = ((this.lfsr >> 22) ^ (this.lfsr >> 17)) & 1;
      this.lfsr = ((this.lfsr << 1) | bit) & 0x7fffff;
      n = ((this.lfsr >> 22) & 1) ? 1 : -1;
      v = n;
    }
    if (w & 0x20) v = (w & 0x80) ? v * ((p * 2 - 1)) : (p * 2 - 1);
    if (w & 0x10) {
      var tri = p < 0.5 ? p * 4 - 1 : 3 - p * 4;
      v = (w & 0x20) || (w & 0x80) ? (v + tri) * 0.5 : tri;
    }
    if (w & 0x40) {
      var pulse = p < (this.pw / 4096) ? 1 : -1;
      v = (w & ~0x40) ? (v + pulse) * 0.5 : pulse;
    }
    if (!w) v = 0;
    this.out = v * this.env;
    return this.out;
  };

  Chip.prototype.render = function (sr) {
    var mix = 0, flt = 0, dry = 0;
    for (var i = 0; i < 3; i++) {
      var s = this.voices[i].sample(sr);
      if (this.voiceFilter[i]) flt += s;
      else dry += s;
    }
    var cutoffHz = 30 + (this.cutoff / 2047) * 8000;
    var f = 2 * Math.PI * cutoffHz / sr;
    if (f > 0.95) f = 0.95;
    var q = 0.5 + (this.resonance / 15) * 3.5;
    this.hp = flt - this.lp - this.bp / q;
    this.bp += this.hp * f;
    this.lp += this.bp * f;
    var fo = 0;
    if (this.mode === 'lowpass') fo = this.lp;
    else if (this.mode === 'highpass') fo = this.hp;
    else if (this.mode === 'bandpass') fo = this.bp;
    else fo = flt;
    mix = (dry + fo) * (this.vol / 15) * 0.35;
    if (mix > 1) mix = 1;
    if (mix < -1) mix = -1;
    return mix;
  };

  // --- tracker session ---
  function Session(song) {
    this.song = JSON.parse(JSON.stringify(song));
    this.chip = new Chip();
    this.sampleRate = 44100;
    this.playing = false;
    this.orderIndex = 0;
    this.row = 0;
    this.tick = 0;
    this.tempoBpm = this.song.tempoBpm || 136;
    this.speed = this.song.speed || 2;
    this.voices = [
      { note: '---', ins: null, gate: false, inst: null, arpOff: 0, pwmPhase: 0, vibPhase: 0, baseSem: null, hardPending: 0 },
      { note: '---', ins: null, gate: false, inst: null, arpOff: 0, pwmPhase: 0, vibPhase: 0, baseSem: null, hardPending: 0 },
      { note: '---', ins: null, gate: false, inst: null, arpOff: 0, pwmPhase: 0, vibPhase: 0, baseSem: null, hardPending: 0 }
    ];
    this.samplesToTick = 0;
    this._waveCache = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
    this.reset();
  }

  Session.prototype.reset = function () {
    this.orderIndex = 0;
    this.row = 0;
    this.tick = 0;
    this.playing = false;
    this.chip = new Chip();
    if (this.song.filter) {
      this.chip.cutoff = this.song.filter.cutoff || 400;
      this.chip.resonance = this.song.filter.resonance || 8;
      this.chip.mode = this.song.filter.mode || 'lowpass';
    }
    this.samplesToTick = 0;
    for (var i = 0; i < 3; i++) {
      this.voices[i] = { note: '---', ins: null, gate: false, inst: null, arpOff: 0, pwmPhase: 0, vibPhase: 0, baseSem: null, hardPending: 0 };
    }
  };

  Session.prototype.setTempo = function (bpm) {
    this.tempoBpm = clamp(bpm | 0, 80, 200);
    // keep configured speed unless tempo implies a change; speed stays authoritative for row timing
  };

  Session.prototype.play = function () { this.playing = true; };
  Session.prototype.stop = function () {
    this.playing = false;
    for (var i = 0; i < 3; i++) {
      this.chip.voices[i].setControl(this.chip.voices[i].wave, false);
      this.voices[i].gate = false;
    }
  };
  Session.prototype.isPlaying = function () { return this.playing; };

  Session.prototype.currentPattern = function () {
    var id = this.song.order[this.orderIndex];
    for (var i = 0; i < this.song.patterns.length; i++) {
      if (this.song.patterns[i].id === id) return this.song.patterns[i];
    }
    return this.song.patterns[0];
  };

  Session.prototype.trigger = function (vi, cell) {
    var v = this.voices[vi];
    var ch = this.chip.voices[vi];
    if (cell.note === '===') {
      ch.setControl(ch.wave, false);
      v.gate = false;
      v.baseSem = null;
      return;
    }
    if (cell.ins != null) {
      v.inst = instById(this.song, cell.ins);
      v.ins = cell.ins;
    }
    if (cell.note && cell.note !== '---') {
      var inst = v.inst;
      if (inst && inst.hardRestart) {
        ch.env = 0;
        ch.envState = 0;
        ch.setControl(0, false);
        v.hardPending = 1;
      }
      v.note = cell.note;
      v.baseSem = parseNote(cell.note);
      v.gate = true;
      v.arpOff = 0;
      if (inst) {
        ch.ad = inst.ad | 0;
        ch.sr = inst.sr | 0;
        ch.pw = inst.pulseWidth | 0;
        this.chip.voiceFilter[vi] = !!inst.filter;
        if (!inst.hardRestart) ch.setControl(waveMask(inst.waveform), true);
      } else {
        ch.setControl(0x20, true);
      }
      if (v.baseSem != null) ch.freq = sidFreq(v.baseSem);
    }
    if (cell.cmd && cell.cmd.charAt(0) === 'F') {
      var cut = parseInt(cell.cmd.slice(1), 16);
      if (!isNaN(cut)) this.chip.cutoff = clamp(cut * 80, 0, 2047);
    }
    if (cell.cmd && cell.cmd.charAt(0) === 'T') {
      var bpm = parseInt(cell.cmd.slice(1), 10);
      if (!isNaN(bpm)) this.setTempo(bpm);
    }
  };

  Session.prototype.modulate = function () {
    for (var i = 0; i < 3; i++) {
      var v = this.voices[i];
      var ch = this.chip.voices[i];
      var inst = v.inst;
      if (!inst) continue;
      if (v.hardPending) {
        v.hardPending--;
        if (v.hardPending <= 0) ch.setControl(waveMask(inst.waveform), v.gate);
      }
      var sem = v.baseSem;
      if (sem == null) continue;
      if (inst.arpeggio && inst.arpeggio.length) {
        sem += inst.arpeggio[v.arpOff % inst.arpeggio.length] | 0;
        v.arpOff++;
      }
      if (inst.vibrato && inst.vibrato.depth) {
        v.vibPhase += (inst.vibrato.speed || 3) * 0.15;
        sem += Math.sin(v.vibPhase) * (inst.vibrato.depth / 400);
      }
      ch.freq = sidFreq(sem);
      if (inst.pwm && inst.pwm.depth) {
        v.pwmPhase += (inst.pwm.speed || 2) * 0.2;
        var d = inst.pwm.depth;
        ch.pw = clamp((inst.pulseWidth || 0x800) + Math.sin(v.pwmPhase) * d, 0, 4095) | 0;
      }
    }
  };

  Session.prototype.tickFrame = function () {
    if (this.playing) {
      if (this.tick === 0) {
        var pat = this.currentPattern();
        var rows = pat.rows || pat.tracks[0].length;
        for (var t = 0; t < 3; t++) {
          var cell = pat.tracks[t][this.row] || { note: '---', ins: null, cmd: null };
          this.trigger(t, cell);
        }
        this.row++;
        if (this.row >= rows) {
          this.row = 0;
          this.orderIndex++;
          if (this.orderIndex >= this.song.order.length) {
            this.orderIndex = this.song.restart || 0;
          }
        }
      }
      this.modulate();
      this.tick++;
      if (this.tick >= this.speed) this.tick = 0;
    } else {
      this.modulate();
    }
    return this.getState();
  };

  Session.prototype.getState = function () {
    var pat = this.currentPattern();
    var voices = [];
    for (var i = 0; i < 3; i++) {
      var v = this.voices[i];
      var ch = this.chip.voices[i];
      voices.push({
        note: v.note,
        ins: v.ins,
        gate: v.gate,
        waveform: (v.inst && v.inst.waveform) || 'saw',
        freq: ch.freq,
        pulseWidth: ch.pw,
        ad: ch.ad,
        sr: ch.sr,
        adsPhase: ch.envState,
        pcmPeak: Math.abs(ch.out)
      });
    }
    return {
      orderIndex: this.orderIndex,
      patternId: pat.id,
      row: this.row,
      rows: pat.rows || 32,
      tempoBpm: this.tempoBpm,
      playing: this.playing,
      filter: { cutoff: this.chip.cutoff, resonance: this.chip.resonance, mode: this.chip.mode },
      voices: voices
    };
  };

  Session.prototype.renderSamples = function (n, sampleRate) {
    var sr = sampleRate || this.sampleRate || 44100;
    this.sampleRate = sr;
    var out = new Float32Array(n);
    var perTick = sr / TICK_HZ;
    for (var i = 0; i < n; i++) {
      this.samplesToTick--;
      if (this.samplesToTick <= 0) {
        this.tickFrame();
        this.samplesToTick += perTick;
      }
      out[i] = this.chip.render(sr);
      for (var v = 0; v < 3; v++) {
        var c = this._waveCache[v];
        c.copyWithin(0, 1);
        c[c.length - 1] = this.chip.voices[v].out;
      }
    }
    return out;
  };

  Session.prototype.getVoiceWaveforms = function (nSamples) {
    var n = nSamples || 256;
    return this._waveCache.map(function (c) {
      if (c.length === n) return c;
      var a = new Float32Array(n);
      a.set(c.subarray(Math.max(0, c.length - n)));
      return a;
    });
  };

  function createSession(song) {
    return new Session(song);
  }

  function writeWav(samples, sampleRate) {
    var sr = sampleRate || 44100;
    var n = samples.length;
    var buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sr, 24);
    buf.writeUInt32LE(sr * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(n * 2, 40);
    for (var i = 0; i < n; i++) {
      var s = samples[i];
      if (s > 1) s = 1;
      if (s < -1) s = -1;
      buf.writeInt16LE((s * 32767) | 0, 44 + i * 2);
    }
    return buf;
  }

  // Browser has no Buffer — provide a minimal shim when needed
  function asBuffer(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes);
    return bytes;
  }

  function renderWav(song, seconds, sampleRate) {
    var sr = sampleRate || 44100;
    var secs = seconds == null ? 2 : seconds;
    var session = createSession(song);
    session.play();
    var samples = session.renderSamples(Math.max(1, Math.round(sr * secs)), sr);
    if (typeof Buffer === 'undefined') {
      // return ArrayBuffer WAV in browser
      var n = samples.length;
      var buf = new ArrayBuffer(44 + n * 2);
      var view = new DataView(buf);
      function str(o, s) { for (var i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); }
      str(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true);
      str(8, 'WAVE'); str(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, sr, true); view.setUint32(28, sr * 2, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      str(36, 'data'); view.setUint32(40, n * 2, true);
      for (var i = 0; i < n; i++) {
        var s = samples[i]; if (s > 1) s = 1; if (s < -1) s = -1;
        view.setInt16(44 + i * 2, (s * 32767) | 0, true);
      }
      return buf;
    }
    return writeWav(samples, sr);
  }

  function padStr(s, n) {
    s = (s || '').slice(0, n);
    while (s.length < n) s += '\0';
    return s;
  }

  // Minimal 6502 player: init RTS, play writes 25 SID regs from a packed 50Hz table.
  function buildPsid(song) {
    var session = createSession(song);
    session.play();
    var frames = [];
    // As much of the song as fits in C64 memory: table at $1100 up to $D000, 25 bytes per frame (~40 s).
    var songFrames = 0;
    (song.order || []).forEach(function (id) {
      var p = (song.patterns || []).filter(function (x) { return x.id === id; })[0];
      songFrames += ((p && p.rows) || 32) * (song.speed || 2);
    });
    var maxFrames = Math.max(50, Math.min(2000, songFrames || 50 * 16));
    for (var f = 0; f < maxFrames; f++) {
      session.tickFrame();
      var regs = [];
      for (var v = 0; v < 3; v++) {
        var ch = session.chip.voices[v];
        var freq = ch.freq | 0;
        regs.push(freq & 0xff, (freq >> 8) & 0xff, ch.pw & 0xff, (ch.pw >> 8) & 0x0f);
        var ctrl = (ch.wave & 0xf0) | (ch.gate ? 1 : 0);
        regs.push(ctrl, ch.ad & 0xff, ch.sr & 0xff);
      }
      var fc = session.chip.cutoff | 0;
      regs.push((fc << 1) & 0xff); // FC lo (bits 0-2 unused-ish)
      var modeBits = 0;
      if (session.chip.mode === 'lowpass') modeBits = 0x10;
      else if (session.chip.mode === 'bandpass') modeBits = 0x20;
      else if (session.chip.mode === 'highpass') modeBits = 0x40;
      var filtMask = (session.chip.voiceFilter[0] ? 1 : 0) | (session.chip.voiceFilter[1] ? 2 : 0) | (session.chip.voiceFilter[2] ? 4 : 0);
      regs.push(((fc >> 7) & 0x07) | ((session.chip.resonance & 0xf) << 4));
      regs.push(filtMask | modeBits);
      regs.push(0x0f);
      frames.push(regs);
    }

    var load = 0x1000;
    // player at $1000: init, play, table pointer, data
    // INIT: reset frame index, RTS
    // PLAY: apply 25 bytes at table+frame*25 to $D400, inc frame, wrap
    var player = [
      0xA9, 0x00,             // INIT: LDA #0
      0x8D, 0x20, 0x10,       // STA $1020 frame lo
      0x8D, 0x21, 0x10,       // STA $1021 frame hi
      0x60,                   // RTS
      // PLAY at $1009
      0xAD, 0x20, 0x10,       // LDA frame lo
      0x85, 0xFB,             // STA $FB
      0xAD, 0x21, 0x10,       // LDA frame hi
      0x85, 0xFC,             // STA $FC
      // ptr = $1030 + frame*25
      0xA9, 0x30, 0x85, 0xFD, // LDA #$30 / STA $FD
      0xA9, 0x10, 0x85, 0xFE, // LDA #$10 / STA $FE
      0xA0, 0x00,             // LDY #0  (add frame*25)
      // *25 = *16+*8+*1
      0xA6, 0xFB,             // LDX $FB
      0xA5, 0xFC,             // LDA $FC
      // Use a simple 16-bit increment loop would be long; precompute 25*frame in 6502:
      // For robustness, do: tmp=0; for(i=0;i<25;i++) tmp+=frame — too slow but OK
      0xA9, 0x00, 0x85, 0xF9, 0x85, 0xFA, // tmp=0
      0xA0, 0x19,             // LDY #25
      0x18,                   // loop: CLC
      0xA5, 0xF9, 0x65, 0xFB, 0x85, 0xF9,
      0xA5, 0xFA, 0x65, 0xFC, 0x85, 0xFA,
      0x88, 0xD0, 0xF1,       // DEY, BNE
      0x18, 0xA5, 0xFD, 0x65, 0xF9, 0x85, 0xFD,
      0xA5, 0xFE, 0x65, 0xFA, 0x85, 0xFE,
      // copy 25 bytes
      0xA0, 0x00,             // LDY #0
      0xB1, 0xFD,             // LDA ($FD),Y
      0x99, 0x00, 0xD4,       // STA $D400,Y
      0xC8, 0xC0, 0x19, 0xD0, 0xF6,
      // inc frame, wrap at maxFrames
      0xEE, 0x20, 0x10,
      0xD0, 0x03, 0xEE, 0x21, 0x10,
      // compare to maxFrames
      0xAD, 0x20, 0x10, 0xC9, (maxFrames & 0xff),
      0xD0, 0x0A,
      0xAD, 0x21, 0x10, 0xC9, ((maxFrames >> 8) & 0xff),
      0xD0, 0x03,
      0x20, 0x00, 0x10,       // JSR init (reset)
      0x60                    // RTS
    ];

    // We need fixed addresses. Keep it simpler: put frame at $1020, table at $1100, init $1000, play $1009.
    // Rebuild a cleaner player with known sizes.
    player = assemblePlayer(0x1000, 0x1100, maxFrames);
    var tableOff = 0x100; // $1100 - $1000
    var body = Buffer.alloc(tableOff + frames.length * 25);
    for (var i = 0; i < player.length; i++) body[i] = player[i] & 0xff;
    for (var fr = 0; fr < frames.length; fr++) {
      for (var r = 0; r < 25; r++) body[tableOff + fr * 25 + r] = frames[fr][r] & 0xff;
    }

    var header = Buffer.alloc(0x7c);
    header.write('PSID', 0);
    header.writeUInt16BE(2, 0x04);
    header.writeUInt16BE(0x7c, 0x06);
    header.writeUInt16BE(load, 0x08);
    header.writeUInt16BE(load, 0x0a);       // init
    header.writeUInt16BE(load + 9, 0x0c);   // play
    header.writeUInt16BE(1, 0x0e);
    header.writeUInt16BE(1, 0x10);
    header.writeUInt32BE(0, 0x12); // speed: 0 = CIA/50Hz? actually bit per song, 0=VBI, 1=CIA. Use 0 and flags for 50Hz PAL
    header.write(padStr(song.title || 'SID Demo', 32), 0x16, 32, 'ascii');
    header.write(padStr(song.author || 'SID Demo Composer', 32), 0x36, 32, 'ascii');
    header.write(padStr('2026 SID Demo Composer', 32), 0x56, 32, 'ascii');
    header.writeUInt16BE(0x0014, 0x76); // flags: Built-in player, PAL, 6581 (bit 2-3 = 01 PAL? flags: bit0 musPlayer, bit1 playSID, bits 2-3 clock 10=PAL, bits 4-5 01=6581)
    // PSID flags: bits 2-3: 01=PAL, 10=NTSC; bits 4-5: 01=6581, 10=8580. So PAL+6581 = 0b00010100 = 0x14. Good.
    return Buffer.concat([header, body]);
  }

  function assemblePlayer(load, tableAddr, maxFrames) {
    // INIT at load+0 (9 bytes), PLAY at load+9
    var frameZP = 0x20; // unused — we use abs $1020
    var code = [];
    function emit() { for (var i = 0; i < arguments.length; i++) code.push(arguments[i] & 0xff); }
    // INIT
    emit(0xA9, 0x00);
    emit(0x8D, 0x20, 0x10);
    emit(0x8D, 0x21, 0x10);
    emit(0x60);
    if (code.length !== 9) {
      // pad or it must be 9
    }
    // PLAY
    // tmp = frame * 25; ptr = table + tmp; copy 25 to D400; inc frame; wrap
    emit(0xA9, 0x00, 0x85, 0xF9, 0x85, 0xFA); // tmp=0
    emit(0xA0, 0x19); // Y=25
    emit(0x18); // loop
    emit(0xA5, 0xF9, 0x6D, 0x20, 0x10, 0x85, 0xF9);
    emit(0xA5, 0xFA, 0x6D, 0x21, 0x10, 0x85, 0xFA);
    emit(0x88, 0xD0, 0xF1);
    emit(0x18);
    emit(0xA9, tableAddr & 0xff, 0x65, 0xF9, 0x85, 0xFD);
    emit(0xA9, (tableAddr >> 8) & 0xff, 0x65, 0xFA, 0x85, 0xFE);
    emit(0xA0, 0x00);
    emit(0xB1, 0xFD);
    emit(0x99, 0x00, 0xD4);
    emit(0xC8, 0xC0, 0x19, 0xD0, 0xF6);
    emit(0xEE, 0x20, 0x10);
    emit(0xD0, 0x03, 0xEE, 0x21, 0x10);
    emit(0xAD, 0x20, 0x10, 0xC9, maxFrames & 0xff);
    emit(0xD0, 0x0A);
    emit(0xAD, 0x21, 0x10, 0xC9, (maxFrames >> 8) & 0xff);
    emit(0xD0, 0x03);
    emit(0x20, load & 0xff, (load >> 8) & 0xff);
    emit(0x60);
    return code;
  }

  return {
    createSession: createSession,
    buildPsid: buildPsid,
    renderWav: renderWav,
    parseNote: parseNote
  };
});
