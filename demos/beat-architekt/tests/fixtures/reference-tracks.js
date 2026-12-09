// Referenzset fuer die Track-Analyse (Phase 42): synthetische Tracks mit bekanntem Tempo und bekannter Tonart.
// Verschiedene Stile (Four-on-the-floor, Breakbeat, Drum and Bass, Hip-Hop mit Swing, 2-Step), Intro ohne Drums,
// Akkordfolgen in Dur und Moll, Bass, Pad, Arpeggio, Verstimmung bis +-15 Cent, Rauschen.
// Kein echtes Musikmaterial: Ersatz fuer ein lizenziertes Referenzset, aber mit den typischen Schwierigkeiten
// (Oktav-Mehrdeutigkeit, Swing, relative Dur/Moll-Verwechslung, Perkussion im Chroma).

function refRandom(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

const REF_STYLES = {
  house:     { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], hatClosed: [], swing: 0 },
  techno:    { kick: [0, 4, 8, 12], snare: [], hat: [2, 6, 10, 14], hatClosed: [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15], swing: 0 },
  trance:    { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], hatClosed: [1, 3, 5, 7, 9, 11, 13, 15], swing: 0 },
  minimal:   { kick: [0, 4, 8, 12], snare: [], hat: [6, 14], hatClosed: [3, 11], swing: 0.04 },
  breakbeat: { kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], hatClosed: [], swing: 0 },
  garage:    { kick: [0, 7, 10], snare: [4, 12], hat: [2, 6, 10, 14], hatClosed: [1, 5, 9, 13], swing: 0.12 },
  dnb:       { kick: [0, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], hatClosed: [], swing: 0 },
  hiphop:    { kick: [0, 3, 8, 11], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], hatClosed: [], swing: 0.16 }
};

// Referenzliste: Tempo in DJ-Konvention (Drum and Bass 170-176, nicht halbiert)
const REF_SET = [
  { style: 'house', bpm: 124, key: [9, 'minor'] }, { style: 'house', bpm: 122, key: [0, 'major'] },
  { style: 'techno', bpm: 130, key: [2, 'minor'] }, { style: 'techno', bpm: 135.5, key: [7, 'major'] },
  { style: 'trance', bpm: 138, key: [4, 'minor'] }, { style: 'trance', bpm: 140, key: [5, 'major'] },
  { style: 'minimal', bpm: 126, key: [11, 'minor'] }, { style: 'minimal', bpm: 127.5, key: [10, 'major'] },
  { style: 'breakbeat', bpm: 132, key: [7, 'minor'] }, { style: 'breakbeat', bpm: 110, key: [2, 'major'] },
  { style: 'garage', bpm: 132, key: [5, 'minor'] }, { style: 'garage', bpm: 130, key: [9, 'major'] },
  { style: 'dnb', bpm: 174, key: [6, 'minor'] }, { style: 'dnb', bpm: 172, key: [4, 'major'] },
  { style: 'hiphop', bpm: 90, key: [1, 'minor'] }, { style: 'hiphop', bpm: 95, key: [3, 'major'] },
  { style: 'house', bpm: 120, key: [8, 'minor'] }, { style: 'house', bpm: 118, key: [11, 'major'] },
  { style: 'techno', bpm: 128, key: [0, 'minor'] }, { style: 'techno', bpm: 145, key: [6, 'major'] },
  { style: 'trance', bpm: 136, key: [10, 'minor'] }, { style: 'minimal', bpm: 123.4, key: [1, 'major'] },
  { style: 'breakbeat', bpm: 100, key: [3, 'minor'] }, { style: 'house', bpm: 125, key: [8, 'major'] },
  { style: 'dnb', bpm: 175, key: [9, 'minor'] }, { style: 'hiphop', bpm: 86, key: [0, 'major'] },
  { style: 'garage', bpm: 134, key: [4, 'minor'] }, { style: 'techno', bpm: 132, key: [5, 'minor'] },
  { style: 'house', bpm: 121, key: [2, 'minor'] }, { style: 'trance', bpm: 132.8, key: [7, 'minor'] }
];

// Akkordfolgen (Stufen relativ zum Grundton, Dreiklang-Typ)
const REF_PROGRESSIONS = {
  minor: [[[0, 'm'], [8, 'M'], [3, 'M'], [10, 'M']], [[0, 'm'], [5, 'm'], [7, 'm'], [0, 'm']], [[0, 'm'], [10, 'M'], [8, 'M'], [7, 'M']]],
  major: [[[0, 'M'], [7, 'M'], [9, 'm'], [5, 'M']], [[0, 'M'], [5, 'M'], [7, 'M'], [0, 'M']], [[0, 'M'], [9, 'm'], [5, 'M'], [7, 'M']]]
};

function refMidiToHz(m, detune) { return 440 * Math.pow(2, (m - 69) / 12 + detune / 1200); }

function renderReferenceTrack(spec, opts = {}) {
  const sr = opts.sampleRate || 44100, dur = opts.duration || 40, n = Math.round(sr * dur);
  const rnd = refRandom((opts.seed || 1) * 7919 + Math.round(spec.bpm * 10) + spec.key[0] * 31);
  const out = new Float32Array(n);
  const st = REF_STYLES[spec.style], beat = 60 / spec.bpm, six = beat / 4, bar = beat * 4;
  const detune = (rnd() * 2 - 1) * 15;
  const tonic = spec.key[0], mode = spec.key[1];
  const prog = REF_PROGRESSIONS[mode][Math.floor(rnd() * 3)];
  const introBars = rnd() < 0.5 ? 4 : 0;
  const add = (t0, fn, len) => { const i0 = Math.max(0, Math.round(t0 * sr)), i1 = Math.min(n, i0 + Math.round(len * sr)); for (let i = i0; i < i1; i++) out[i] += fn((i - i0) / sr); };
  const noise = () => rnd() * 2 - 1;
  // Drums
  const lvl = { kick: 0.8, snare: 0.45, hat: 0.18, ch: 0.1 };
  let hpPrev = 0, hpOut = 0;
  for (let b = introBars; b * bar < dur; b++) for (let s = 0; s < 16; s++) {
    const sw = (s % 2 === 1 ? st.swing * six * 2 : 0), t = b * bar + s * six + sw + (rnd() - 0.5) * 0.004;
    if (st.kick.includes(s)) add(t, x => lvl.kick * Math.exp(-x * 18) * Math.sin(2 * Math.PI * (48 * x + 90 / 30 * (1 - Math.exp(-x * 30)) * 1)), 0.35);
    if (st.snare.includes(s)) { const v = lvl.snare * (0.8 + 0.4 * rnd()); add(t, x => v * Math.exp(-x * 22) * (0.7 * noise() + 0.3 * Math.sin(2 * Math.PI * 185 * x)), 0.2); }
    if (st.hat.includes(s)) { const v = lvl.hat * (0.7 + 0.5 * rnd()); add(t, x => { const nz = noise(); hpOut = 0.6 * (hpOut + nz - hpPrev); hpPrev = nz; return v * Math.exp(-x * 30) * hpOut; }, 0.12); }
    if (st.hatClosed.includes(s)) { const v = lvl.ch * (0.6 + 0.6 * rnd()); add(t, x => { const nz = noise(); hpOut = 0.6 * (hpOut + nz - hpPrev); hpPrev = nz; return v * Math.exp(-x * 70) * hpOut; }, 0.05); }
  }
  // Harmonie: Pad (Dreiklang), Bass (Grundton), Arpeggio aus der Tonleiter
  const scale = mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  const chordLen = rnd() < 0.5 ? 1 : 2;
  for (let b = 0; b * bar < dur; b++) {
    const [deg, typ] = prog[Math.floor(b / chordLen) % prog.length];
    const root = 48 + ((tonic + deg) % 12), third = typ === 'm' ? 3 : 4;
    const notes = [root, root + third, root + 7, root + 12];
    const t0 = b * bar;
    for (const m of notes) {
      const f = refMidiToHz(m, detune), ph = rnd() * 6.28;
      add(t0, x => { const env = Math.min(1, x / 0.15) * Math.min(1, (bar - x) / 0.1); let v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * x + ph * h) / h; return 0.045 * env * v; }, bar);
    }
    const bf = refMidiToHz(36 + ((tonic + deg) % 12), detune);
    for (let k = 0; k < 4; k++) {
      const tb = t0 + k * beat + beat / 2;
      add(tb, x => 0.22 * Math.exp(-x * 4) * (Math.sin(2 * Math.PI * bf * x) + 0.4 * Math.sin(4 * Math.PI * bf * x)), beat / 2);
    }
    if (b >= introBars) for (let k = 0; k < 8; k++) {
      const sd = scale[Math.floor(rnd() * scale.length)], m = 60 + tonic + sd + (rnd() < 0.3 ? 12 : 0);
      const f = refMidiToHz(m, detune);
      add(t0 + k * beat / 2, x => 0.05 * Math.exp(-x * 9) * (Math.sin(2 * Math.PI * f * x) + 0.5 * Math.sin(4 * Math.PI * f * x) + 0.25 * Math.sin(6 * Math.PI * f * x)), beat / 2);
    }
  }
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * 0.9 + 0.003 * noise());
  // Wahrheit: erster Schlag des ersten Drum-Takts (Kick bei Step 0)
  return { samples: out, sampleRate: sr, truth: { bpm: spec.bpm, tonic, mode, firstDownbeat: introBars * bar } };
}

if (typeof module !== 'undefined') module.exports = { REF_SET, renderReferenceTrack, refRandom };
