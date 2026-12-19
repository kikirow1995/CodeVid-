#!/usr/bin/env node
/**
 * Audio lab runner (development only): bundles dev/lab.ts, renders sounds offline in headless
 * Chromium and prints numeric checks (peak, loudness, DC, spectral centroid, tempo). WAVs go to
 * --out (default /tmp/cv-audio/lab).
 *
 *   node runtime/src/audio/dev/lab.mjs sfx [names…]        every (or the named) sound effect, raw
 *   node runtime/src/audio/dev/lab.mjs inst [ids…]         instrument test phrases, raw
 *   node runtime/src/audio/dev/lab.mjs amb [names…]        ambience beds (12 s), raw
 *   node runtime/src/audio/dev/lab.mjs music [genres…]     30 s per genre through the master chain
 *   options: --out=DIR --seconds=N --wav (write WAVs)
 */
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'sfx';
const names = argv.slice(1).filter((a) => !a.startsWith('--'));
const opt = (n, d) => {
  const hit = argv.find((a) => a.startsWith(`--${n}=`) || a === `--${n}`);
  return hit ? (hit.includes('=') ? hit.split('=')[1] : true) : d;
};
const out = path.resolve(String(opt('out', '/tmp/cv-audio/lab')));
const wav = !!opt('wav', false);
mkdirSync(out, { recursive: true });

const bundle = await build({
  entryPoints: [path.join(here, 'lab.ts')], bundle: true, write: false, format: 'iife', target: 'es2020', logLevel: 'error',
});
const js = bundle.outputFiles[0].text;

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
page.on('console', (m) => (m.type() === 'warning' || m.type() === 'error') && console.log('  [page]', m.text()));
await page.route('https://lab.test/**', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><script>${js.replace(/<\/script/g, '<\\/script')}</script>` }));
await page.goto('https://lab.test/');

/** Render in the page; channels come back as base64 float32. */
async function render(expr, args) {
  const res = await page.evaluate(
    async ([expr, args]) => {
      const lab = window.__AUDIO_LAB__;
      const r = await lab[expr](...args);
      const data = Array.isArray(r) ? r : r.data;
      const meta = Array.isArray(r) ? {} : { ...r, data: undefined };
      const enc = (f) => {
        const u8 = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
        let s = '';
        for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        return btoa(s);
      };
      return { ch: data.map(enc), meta };
    },
    [expr, args],
  );
  const ch = res.ch.map((b) => {
    const buf = Buffer.from(b, 'base64');
    return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  });
  return { ch, meta: res.meta };
}

// ───────────── metrics ─────────────

const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const SR = 48000;

function metrics(ch) {
  const n = ch[0].length;
  let peak = 0;
  const dc = ch.map((c) => c.reduce((a, b) => a + b, 0) / n);
  for (const c of ch) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]));
  // 100 ms windows (50 ms hop) on the mono mix.
  const win = Math.round(0.1 * SR);
  const hop = Math.round(0.05 * SR);
  let maxRms = 0;
  let sumActive = 0;
  let nActive = 0;
  for (let i = 0; i + win <= n; i += hop) {
    let s = 0;
    for (let j = i; j < i + win; j++) {
      const m = (ch[0][j] + ch[1][j]) * 0.5;
      s += m * m;
    }
    const r = Math.sqrt(s / win);
    maxRms = Math.max(maxRms, r);
    if (r > 0.003) {
      sumActive += r * r;
      nActive++;
    }
  }
  return { peak: db(peak), maxRms: db(maxRms), rms: db(Math.sqrt(sumActive / Math.max(1, nActive))), active: (nActive * hop) / SR, dc: Math.max(...dc.map(Math.abs)), centroid: centroid(ch), ...loudness(ch) };
}

/** ITU-R BS.1770 K-weighting at 48 kHz (shelf + RLB high-pass). */
function kWeight(x) {
  const stages = [
    [[1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]],
    [[1, -2, 1], [-1.99004745483398, 0.99007225036621]],
  ];
  let y = Float64Array.from(x);
  for (const [b, a] of stages) {
    const o = new Float64Array(y.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = b[0] * y[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
      x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v;
    }
    y = o;
  }
  return y;
}

/** Integrated loudness (LUFS, gated) and the loudest momentary (400 ms) block. */
function loudness(ch) {
  const k = ch.map(kWeight);
  const block = Math.round(0.4 * SR);
  const hop = Math.round(0.1 * SR);
  const ms = [];
  for (let i = 0; i + block <= k[0].length; i += hop) {
    let s = 0;
    for (const c of k) for (let j = i; j < i + block; j++) s += c[j] * c[j];
    ms.push(s / block);
  }
  const L = (z) => -0.691 + 10 * Math.log10(z);
  const abs = ms.filter((z) => L(z) > -70);
  if (!abs.length) return { lufs: -Infinity, mMax: -Infinity };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const rel = L(mean(abs)) - 10;
  const gated = abs.filter((z) => L(z) > rel);
  return { lufs: L(mean(gated)), mMax: L(Math.max(...ms)) };
}

function fftMag(re) {
  const N = re.length;
  const im = new Float64Array(N);
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ar = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const ai = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
      }
    }
  }
  const mag = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

function centroid(ch) {
  const N = 4096;
  const acc = new Float64Array(N / 2);
  const n = ch[0].length;
  for (let i = 0; i + N <= n; i += N) {
    const re = new Float64Array(N);
    let e = 0;
    for (let j = 0; j < N; j++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (N - 1));
      re[j] = ((ch[0][i + j] + ch[1][i + j]) / 2) * w;
      e += re[j] * re[j];
    }
    if (e < 1e-6) continue;
    const m = fftMag(re);
    for (let k = 0; k < N / 2; k++) acc[k] += m[k] * m[k];
  }
  let num = 0;
  let den = 0;
  for (let k = 1; k < N / 2; k++) {
    num += ((k * SR) / N) * acc[k];
    den += acc[k];
  }
  return den > 0 ? num / den : 0;
}

/** Tempo from the autocorrelation of a 10 ms onset envelope (60–200 BPM). */
function tempo(ch) {
  const hop = Math.round(0.01 * SR);
  const env = [];
  let prev = 0;
  for (let i = 0; i + hop <= ch[0].length; i += hop) {
    let s = 0;
    for (let j = i; j < i + hop; j++) s += ch[0][j] * ch[0][j] + ch[1][j] * ch[1][j];
    const e = Math.log10(1e-9 + s);
    env.push(Math.max(0, e - prev));
    prev = e;
  }
  let best = 0;
  let bestLag = 0;
  for (let lag = 30; lag <= 100; lag++) {
    let s = 0;
    for (let i = 0; i + lag < env.length; i++) s += env[i] * env[i + lag];
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  return bestLag ? 6000 / bestLag : 0;
}

/** Beat-grid coherence: mean onset strength within ±20 ms of the plan's beats ÷ mean onset strength. */
function gridScore(ch, bpm) {
  const hop = Math.round(0.01 * SR);
  const env = [];
  let prev = 0;
  for (let i = 0; i + hop <= ch[0].length; i += hop) {
    let s = 0;
    for (let j = i; j < i + hop; j++) s += ch[0][j] * ch[0][j] + ch[1][j] * ch[1][j];
    const e = Math.log10(1e-9 + s);
    env.push(Math.max(0, e - prev));
    prev = e;
  }
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  const beat = 60 / bpm;
  let on = 0;
  let n = 0;
  for (let t = 0; t < env.length / 100; t += beat) {
    const c = Math.round(t * 100);
    let m = 0;
    for (let k = c - 2; k <= c + 2; k++) if (k >= 0 && k < env.length) m = Math.max(m, env[k]);
    on += m;
    n++;
  }
  return mean > 0 ? on / n / mean : 0;
}

function writeWav(file, ch) {
  const n = ch[0].length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 2; c++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(ch[c][i] * 32767))), 44 + i * 4 + c * 2);
  }
  writeFileSync(file, buf);
}

const INST_IDS = ['pad', 'warmPad', 'airPad', 'strings', 'lowStrings', 'stringOstinato', 'pizz', 'brass', 'brassLead', 'synthBass', 'softBass', 'subBass', 'pickBass', 'funkBass', 'upright', 'lead', 'pluck', 'arpSynth', 'chipPulse', 'chipPulse2', 'chipTri', 'piano', 'pianoArp', 'housePiano', 'epiano', 'bell', 'bellArp', 'organ', 'clav', 'guitar', 'guitarMute', 'leadGuitar', 'braam', 'sax', 'timpani', 'kick', 'snare', 'clap', 'hat', 'openhat', 'ride', 'crash', 'tomLo', 'taiko', 'shaker', 'rim', 'chipKick', 'chipSnare'];

/** Test phrase: four single notes (root, 3rd, 5th, octave) then a held fifth. */
function phrase(id) {
  const bass = /bass|Bass|upright|lowStrings|chipTri|timpani/.test(id);
  const base = bass ? 36 : /lead|Lead|bell|chipPulse$|sax/.test(id) ? 72 : 60;
  const notes = [0, 4, 7, 12].map((iv, i) => ({ t: 0.1 + i * 0.6, dur: 0.5, midi: base + iv, vel: 0.8 }));
  notes.push({ t: 2.6, dur: 1.5, midi: base, vel: 0.8 }, { t: 2.6, dur: 1.5, midi: base + 7, vel: 0.8 });
  return notes;
}

const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-inf');
const row = (name, m, extra = '') =>
  console.log(`${name.padEnd(14)} peak ${fmt(m.peak).padStart(6)}  maxRMS ${fmt(m.maxRms).padStart(6)}  rms ${fmt(m.rms).padStart(6)}  LUFS ${fmt(m.lufs).padStart(6)}  Mmax ${fmt(m.mMax).padStart(6)}  active ${fmt(m.active, 2).padStart(5)}s  dc ${m.dc.toExponential(1)}  centroid ${fmt(m.centroid, 0).padStart(5)} Hz${extra}`);

try {
  if (cmd === 'sfx') {
    const all = await page.evaluate(() => window.__AUDIO_LAB__.sfxNames);
    for (const name of names.length ? names : all) {
      const { ch } = await render('sfx', [name, {}, {}]);
      const m = metrics(ch);
      row(name, m);
      if (wav) writeWav(path.join(out, `sfx-${name}.wav`), ch);
    }
  } else if (cmd === 'inst') {
    const ids = names.length ? names : INST_IDS;
    for (const id of ids) {
      const notes = phrase(id);
      const { ch } = await render('notes', [id, notes, 5.5, 'electronic', {}]);
      const m = metrics(ch);
      row(id, m);
      if (wav) writeWav(path.join(out, `inst-${id}.wav`), ch);
    }
  } else if (cmd === 'amb') {
    const list = names.length ? names : ['rain', 'storm', 'wind', 'ocean', 'forest', 'night', 'city', 'fire', 'space', 'cave', 'underwater', 'crowd', 'cafe', 'river', 'birds', 'room-tone'];
    const secs = Number(opt('seconds', 12));
    for (const name of list) {
      const { ch } = await render('ambience', [name, secs, 5, {}]);
      const m = metrics(ch);
      row(name, m);
      if (wav) writeWav(path.join(out, `amb-${name}.wav`), ch);
    }
  } else if (cmd === 'music') {
    const list = names.length ? names : ['cinematic', 'orchestral', 'electronic', 'synthwave', 'lofi', 'chiptune', 'ambient', 'rock', 'hiphop', 'house', 'piano', 'trailer', 'funk', 'jazz'];
    const secs = Number(opt('seconds', 30));
    for (const genre of list) {
      const { ch, meta } = await render('music', [{ genre, duration: secs, intensity: Number(opt('intensity', 0.6)) }, secs, { master: true }]);
      const m = metrics(ch);
      const bpm = tempo(ch);
      const ratio = bpm / meta.bpm;
      const ok = [0.5, 1, 2, 1.5, 2 / 3].some((r) => Math.abs(ratio / r - 1) < 0.04);
      row(genre, m, ` plan ${meta.bpm} bpm ${meta.key} (${meta.mood}) detected ${fmt(bpm, 0)} ${ok ? 'OK' : 'CHECK'} grid ${fmt(gridScore(ch, meta.bpm))} | ${meta.sections}`);
      if (wav) writeWav(path.join(out, `music-${genre}.wav`), ch);
    }
  } else if (cmd === 'estimate') {
    // Analyser calibration: estimated vs measured RMS (power mean over active 10 ms frames, dB).
    const kind = names[0] ?? 'inst';
    const list = names.slice(1);
    const actualSeries = (ch) => {
      const hop = 480;
      const out = [];
      for (let i = 0; i + hop <= ch[0].length; i += hop) {
        let s = 0;
        for (let j = i; j < i + hop; j++) s += ((ch[0][j] + ch[1][j]) / 2) ** 2;
        out.push(s / hop);
      }
      // 100 ms moving average of power, like a meter.
      return out.map((_, i) => Math.sqrt(out.slice(Math.max(0, i - 9), i + 1).reduce((a, b) => a + b, 0) / Math.min(10, i + 1)));
    };
    const compare = (name, est, act) => {
      let pe = 0, pa = 0, n = 0;
      for (let i = 0; i < Math.min(est.length, act.length); i++) {
        if (act[i] < 0.003) continue;
        pe += est[i] ** 2; pa += act[i] ** 2; n++;
      }
      const ratio = Math.sqrt(pa / Math.max(1e-12, pe));
      console.log(`${name.padEnd(14)} est ${fmt(db(Math.sqrt(pe / Math.max(1, n)))).padStart(6)}  act ${fmt(db(Math.sqrt(pa / Math.max(1, n)))).padStart(6)}  cal x${ratio.toFixed(3)} (${fmt(db(ratio))} dB)`);
    };
    if (kind === 'sfx') {
      const all = list.length ? list : await page.evaluate(() => window.__AUDIO_LAB__.sfxNames);
      for (const name of all) {
        const { ch } = await render('sfx', [name, {}, {}]);
        const dur = ch[0].length / SR;
        const est = await page.evaluate(([n, d]) => window.__AUDIO_LAB__.estimateSfx(n, d), [name, dur]);
        compare(name, est, actualSeries(ch));
      }
    } else {
      const ids = list.length ? list : INST_IDS;
      for (const id of ids) {
        const notes = phrase(id);
        const { ch } = await render('notes', [id, notes, 5.5, 'electronic', {}]);
        const est = await page.evaluate(([i, n]) => window.__AUDIO_LAB__.estimateNotes(i, n, 5.5), [id, notes]);
        compare(id, est, actualSeries(ch));
      }
    }
  } else if (cmd === 'chain') {
    // Master-chain transfer curve for a steady sine (RMS in → RMS out).
    const levels = [-50, -40, -30, -24, -20, -16, -12, -8, -6, -4, -2, 0, 3];
    const outs = await page.evaluate((lv) => window.__AUDIO_LAB__.chain(lv), levels);
    levels.forEach((l, i) => console.log(`in ${String(l).padStart(4)} dB  out ${fmt(outs[i]).padStart(6)} dB  gain ${fmt(outs[i] - l).padStart(5)} dB`));
  } else if (cmd === 'stems') {
    // Balance check: each instrument group's RMS relative to the raw full mix.
    const list = names.length ? names : ['cinematic', 'orchestral', 'electronic', 'synthwave', 'lofi', 'chiptune', 'ambient', 'rock', 'hiphop', 'house', 'piano', 'trailer', 'funk', 'jazz'];
    const secs = Number(opt('seconds', 30));
    const intensity = Number(opt('intensity', 0.6));
    for (const genre of list) {
      const full = metrics((await render('music', [{ genre, duration: secs, intensity }, secs, { master: false }])).ch);
      const parts = [];
      for (const stem of ['drums', 'bass', 'chords', 'lead', 'fx']) {
        const m = metrics((await render('music', [{ genre, duration: secs, intensity, stem }, secs, { master: false }])).ch);
        parts.push(`${stem} ${Number.isFinite(m.lufs) ? fmt(m.lufs - full.lufs).padStart(5) : '  -  '}`);
      }
      console.log(`${genre.padEnd(11)} mix ${fmt(full.lufs)} LUFS peak ${fmt(full.peak)} | ${parts.join(' | ')}`);
    }
  }
} finally {
  await browser.close();
}
