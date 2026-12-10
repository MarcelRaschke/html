#!/usr/bin/env node
// Phase 50: Messung zur Robustheit eines Audio-Wasserzeichens (Bewertungsgrundlage, nicht Teil der App).
//
// Verfahren: Direct-Sequence-Spread-Spectrum im Zeitbereich. Eine Pseudo-Zufallsfolge (±1, Seed fest) wird fuer jedes
// Nutzbit mit +1 oder -1 multipliziert, auf das Band 1 bis 6 kHz begrenzt und mit fester Staerke relativ zum
// Kurzzeit-Effektivwert der Musik addiert (einfache Pegelanpassung, kein psychoakustisches Modell).
// Erkennung: normierte Korrelation des gefilterten Empfangssignals mit derselben Folge je Bit. Der Detektor kennt
// Folge und Rahmenbeginn; ein Versatz durch Encoder-Verzoegerung wird per Suche im Bereich ±4096 Samples ausgeglichen.
//
// Angriffe: MP3 und AAC mit 128 und 64 kbit/s (ffmpeg libmp3lame bzw. eingebauter AAC-Encoder), Pegel -6 dB und +3 dB
// mit Begrenzung auf 0 dBFS, MP3 128 kbit/s kombiniert mit -6 dB.
// Messgroessen: Bitfehlerrate (BER) einer 32-Bit-Nutzlast, mittlere Korrelation und Abstand des schwaechsten Bits zur
// Rauschschwelle (z-Wert), ausserdem der Signal-zu-Wasserzeichen-Abstand (SWR) als grobe Hoerbarkeits-Naeherung.
// Grenzen: Die Hoerbarkeit ist nicht gemessen (kein PEAQ, kein Hoertest); Zeitstreckung, Schnitt und Tonhoehenaenderung
// sind nicht geprueft. Ergebnisse siehe docs/WASSERZEICHEN-BEWERTUNG.md.
//
// Aufruf: node tools/watermark-eval.cjs [--json]   (benoetigt ffmpeg im PATH, sonst keine npm-Pakete)
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SR = 48000, SECONDS = 24, BITS = 32, N = SR * SECONDS;
const CHIPS_PER_BIT = Math.floor(N / BITS);           // 0,75 s je Bit
const STRENGTHS_DB = [-20, -26, -32, -38];             // Wasserzeichen relativ zum lokalen Musikpegel
const PAYLOAD = Array.from({ length: BITS }, (_, i) => ((0xB3A7C15E >>> (31 - i)) & 1));

// Deterministischer PRNG (xorshift32), damit jede Messung reproduzierbar ist
function prng(seed) {
  let s = seed >>> 0;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// Biquad-Bandpass (RBJ), zweimal hintereinander fuer steilere Flanken
function bandpass(x, lo, hi) {
  const f0 = Math.sqrt(lo * hi), q = f0 / (hi - lo), w = 2 * Math.PI * f0 / SR, alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha, b0 = alpha / a0, b2 = -alpha / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - alpha) / a0;
  let y = x;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float64Array(y.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = b0 * y[i] + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = y[i]; y2 = y1; y1 = v; out[i] = v;
    }
    y = out;
  }
  return y;
}

// Testmusik: Kick, Snare, Hi-Hat und Bass bei 128 BPM, dazu eine Akkordflaeche (Mono, -14 dBFS Effektivwert ungefaehr)
function music() {
  const rnd = prng(0x5eed), out = new Float64Array(N), step = SR * 60 / 128 / 4;
  const bassNotes = [55, 55, 65.41, 49];
  for (let s = 0; s * step < N; s++) {
    const t0 = Math.floor(s * step);
    const env = (len, decay, f) => { for (let i = 0; i < len && t0 + i < N; i++) out[t0 + i] += f(i, Math.exp(-i / decay)); };
    if (s % 4 === 0) env(SR * 0.35, SR * 0.06, (i, e) => 0.8 * e * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-i / (SR * 0.02))) * i / SR));
    if (s % 8 === 4) env(SR * 0.2, SR * 0.04, (i, e) => 0.35 * e * (rnd() * 2 - 1) + 0.2 * e * Math.sin(2 * Math.PI * 190 * i / SR));
    if (s % 2 === 1) env(SR * 0.06, SR * 0.012, (i, e) => 0.18 * e * (rnd() * 2 - 1));
    const f = bassNotes[Math.floor(s / 16) % 4];
    env(step, SR * 0.15, (i, e) => 0.25 * e * (2 * ((f * i / SR) % 1) - 1));
  }
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    out[i] += 0.05 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.18 * t) + Math.sin(2 * Math.PI * 329.63 * t));
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < N; i++) out[i] *= 0.7 / peak;
  return out;
}

function chips() {
  const rnd = prng(0xC0FFEE), c = new Float64Array(N);
  for (let i = 0; i < N; i++) c[i] = rnd() < 0.5 ? -1 : 1;
  return bandpass(c, 1000, 6000);
}

// Kurzzeit-Effektivwert (Fenster 2048) als Huellkurve fuer die Pegelanpassung
function envelope(x) {
  const win = 2048, env = new Float64Array(x.length);
  let acc = 0;
  for (let i = 0; i < x.length; i++) {
    acc += x[i] * x[i];
    if (i >= win) acc -= x[i - win] * x[i - win];
    env[i] = Math.sqrt(Math.max(acc, 0) / Math.min(i + 1, win));
  }
  return env;
}

function embed(host, pn, strengthDb) {
  const env = envelope(host), g = Math.pow(10, strengthDb / 20);
  let rmsPn = 0;
  for (const v of pn) rmsPn += v * v;
  rmsPn = Math.sqrt(rmsPn / pn.length);
  const out = new Float64Array(N), wm = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const bit = PAYLOAD[Math.min(BITS - 1, Math.floor(i / CHIPS_PER_BIT))] ? 1 : -1;
    wm[i] = bit * g * env[i] * pn[i] / rmsPn;
    out[i] = host[i] + wm[i];
  }
  return { out, wm };
}

function rms(x) { let a = 0; for (const v of x) a += v * v; return Math.sqrt(a / x.length); }

// ref ist die eingebettete Folge, durch denselben Bandpass wie das Empfangssignal geschickt (Matched Filter):
// so haben Wasserzeichen-Anteil und Referenz denselben Phasengang und die Korrelation ist beim echten Versatz maximal
function detect(received, ref) {
  const y = bandpass(received, 1000, 6000), pn = ref;
  // Versatz suchen: Korrelation der ersten 4 Bits mit der Folge, Betrag (das Vorzeichen traegt das Bit)
  let bestLag = 0, best = -1;
  for (let lag = -4096; lag <= 4096; lag += 1) {
    let acc = 0;
    for (let b = 0; b < 4; b++) {
      let s = 0;
      for (let i = b * CHIPS_PER_BIT + 2000; i < (b + 1) * CHIPS_PER_BIT - 2000; i += 8) { const j = i + lag; if (j >= 0 && j < y.length) s += y[j] * pn[i]; }
      acc += Math.abs(s);
    }
    if (acc > best) { best = acc; bestLag = lag; }
  }
  const bits = [], corr = [], z = [];
  for (let b = 0; b < BITS; b++) {
    let s = 0, yy = 0, pp = 0;
    for (let i = b * CHIPS_PER_BIT + 1000; i < (b + 1) * CHIPS_PER_BIT - 1000; i++) {
      const j = i + bestLag;
      if (j < 0 || j >= y.length) continue;
      s += y[j] * pn[i]; yy += y[j] * y[j]; pp += pn[i] * pn[i];
    }
    const r = s / Math.sqrt(yy * pp || 1);
    // Rauschschwelle: Korrelation mit einer unabhaengigen Folge hat die Standardabweichung ~ 1/sqrt(effektive Laenge)
    const effective = (CHIPS_PER_BIT - 2000) * (5000 / (SR / 2)); // Bandbreite 5 kHz von 24 kHz
    bits.push(r > 0 ? 1 : 0); corr.push(r); z.push(Math.abs(r) * Math.sqrt(effective));
  }
  const errors = bits.reduce((n, v, i) => n + (v !== PAYLOAD[i]), 0);
  return { lag: bestLag, ber: errors / BITS, meanCorr: corr.reduce((a, v) => a + Math.abs(v), 0) / BITS, minZ: Math.min(...z), maxZ: Math.max(...z) };
}

function writeF32(file, x) {
  const f = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) f[i] = x[i];
  fs.writeFileSync(file, Buffer.from(f.buffer));
}

function readF32(file) {
  const b = fs.readFileSync(file), f = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
  return Float64Array.from(f);
}

// Angriff ueber ffmpeg: Rohdaten -> Codec -> zurueck nach Float32 Mono 48 kHz
// cutSeconds schneidet den Anfang ab (Ausschnitt), resample geht ueber 44,1 kHz und zurueck
function attack(dir, x, name, encodeArgs, ext, gainDb, cutSeconds, resample) {
  const raw = path.join(dir, 'in.f32'), coded = path.join(dir, `${name}.${ext}`), back = path.join(dir, `${name}.f32`);
  let y = x;
  if (gainDb) { const g = Math.pow(10, gainDb / 20); y = x.map(v => Math.max(-1, Math.min(1, v * g))); }
  if (cutSeconds) y = y.subarray(Math.round(cutSeconds * SR));
  if (resample) {
    writeF32(raw, y);
    const mid = path.join(dir, `${name}.441.f32`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', raw, '-ar', '44100', '-f', 'f32le', mid]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', '44100', '-ac', '1', '-i', mid, '-ar', String(SR), '-f', 'f32le', back]);
    return readF32(back);
  }
  writeF32(raw, y);
  if (encodeArgs) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', raw, ...encodeArgs, coded]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', coded, '-f', 'f32le', '-ar', String(SR), '-ac', '1', back]);
    return readF32(back);
  }
  return y;
}

function main() {
  const json = process.argv.includes('--json');
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-eval-'));
  try {
    const host = music(), pn = chips(), ref = bandpass(pn, 1000, 6000);
    const attacks = [
      ['ohne', null, null, 0],
      ['MP3 128k', ['-c:a', 'libmp3lame', '-b:a', '128k'], 'mp3', 0],
      ['MP3 64k', ['-c:a', 'libmp3lame', '-b:a', '64k'], 'mp3', 0],
      ['AAC 128k', ['-c:a', 'aac', '-b:a', '128k'], 'm4a', 0],
      ['AAC 64k', ['-c:a', 'aac', '-b:a', '64k'], 'm4a', 0],
      ['Pegel -6 dB', null, null, -6],
      ['Pegel +6 dB, Clipping', null, null, 6],
      ['MP3 128k + Pegel -6 dB', ['-c:a', 'libmp3lame', '-b:a', '128k'], 'mp3', -6],
      ['Resampling 44,1 kHz', null, null, 0, 0, true],
      ['Ausschnitt ab 0,5 s', null, null, 0, 0.5]
    ];
    const results = [];
    // Gegenprobe: Musik ohne Wasserzeichen darf kein Bit sicher liefern (Fehlalarm-Rate)
    const clean = detect(host, ref);
    for (const db of STRENGTHS_DB) {
      const { out, wm } = embed(host, pn, db);
      const swr = 20 * Math.log10(rms(host) / rms(wm));
      for (const [name, args, ext, gain, cut, resample] of attacks) {
        const r = detect(attack(dir, out, name.replace(/\W+/g, '_'), args, ext, gain, cut, resample), ref);
        results.push({ strengthDb: db, swrDb: +swr.toFixed(1), attack: name, ber: r.ber, meanCorr: +r.meanCorr.toFixed(4), minZ: +r.minZ.toFixed(1), lag: r.lag });
      }
    }
    if (json) { console.log(JSON.stringify({ sampleRate: SR, seconds: SECONDS, bits: BITS, clean, results }, null, 2)); return; }
    console.log(`Musik ohne Wasserzeichen (Fehlalarm-Probe): mittlere Korrelation ${clean.meanCorr.toFixed(4)}, groesster z-Wert ${clean.maxZ.toFixed(1)}`);
    console.log('Staerke | SWR    | Angriff                  | BER   | Korr.  | min. z | Versatz');
    for (const r of results) {
      console.log(`${String(r.strengthDb).padStart(4)} dB | ${r.swrDb.toFixed(1).padStart(4)} dB | ${r.attack.padEnd(24)} | ${r.ber.toFixed(3)} | ${r.meanCorr.toFixed(4)} | ${r.minZ.toFixed(1).padStart(6)} | ${r.lag}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main();
