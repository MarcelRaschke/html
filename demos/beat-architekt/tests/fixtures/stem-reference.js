// Referenz fuer die Stem-Trennung (Phase 52): synthetische Mehrspur-Produktion mit bekannten Einzelspuren.
// Vier Spuren wie bei HTDemucs (drums, bass, other, vocals), Stereo, 44,1 kHz, deterministisch (fester Seed).
// Die Mischung ist die Summe der Spuren; die SDR je Stem misst, wie gut die Trennung die Spuren zurueckgewinnt.
// Kein echtes Musikmaterial: die Stimme ist eine Formant-Synthese (gesungene Vokale mit Vibrato und Atem),
// keine Aufnahme. Eigene Produktionen mit Einzelspuren misst tools/stem-sdr.cjs lokal.

function stemRandom(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

const STEM_SOURCES = ['drums', 'bass', 'other', 'vocals'];

// Formanten (Frequenz Hz, Bandbreite Hz, Pegel) fuer gesungene Vokale, Sopran/Alt-Lage
const STEM_VOWELS = {
  a: [[800, 80, 1.0], [1150, 90, 0.5], [2900, 120, 0.25], [3900, 130, 0.12]],
  e: [[400, 60, 1.0], [1600, 80, 0.35], [2700, 120, 0.25], [3300, 120, 0.12]],
  i: [[350, 50, 1.0], [1700, 100, 0.2], [2700, 120, 0.15], [3700, 150, 0.1]],
  o: [[450, 70, 1.0], [800, 80, 0.45], [2830, 100, 0.12], [3800, 130, 0.06]],
  u: [[325, 50, 1.0], [700, 60, 0.25], [2530, 170, 0.06], [3500, 180, 0.03]]
};

function renderStemReference({ seconds = 30, sampleRate = 44100, bpm = 124, seed = 52 } = {}) {
  const sr = sampleRate;
  const n = Math.round(seconds * sr);
  const rnd = stemRandom(seed);
  const mk = () => [new Float32Array(n), new Float32Array(n)];
  const stems = { drums: mk(), bass: mk(), other: mk(), vocals: mk() };
  const beat = 60 / bpm, step = beat / 4;
  const midi = m => 440 * Math.pow(2, (m - 69) / 12);
  const add = (st, i, v, pan) => { if (i >= 0 && i < n) { st[0][i] += v * (1 - pan) ; st[1][i] += v * (1 + pan); } };

  // A-Moll: Am - F - C - G, je ein Takt
  const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const roots = [45, 41, 48, 43];
  const bars = Math.ceil(seconds / (4 * beat));

  // Drums: Kick auf jedem Schlag, Clap auf 2 und 4, offene Hi-Hat auf der Offbeat-Achtel, geschlossene Sechzehntel
  const drums = stems.drums;
  for (let b = 0; b < bars * 16; b++) {
    const t0 = Math.round(b * step * sr);
    const s16 = b % 16;
    if (s16 % 4 === 0) {
      let ph = 0;
      for (let k = 0; k < 0.35 * sr; k++) {
        const t = k / sr, f = 45 + 105 * Math.exp(-t * 28);
        ph += 2 * Math.PI * f / sr;
        add(drums, t0 + k, 0.9 * Math.sin(ph) * Math.exp(-t * 9), 0);
      }
    }
    if (s16 === 4 || s16 === 12) {
      let lp = 0;
      for (let k = 0; k < 0.22 * sr; k++) {
        const t = k / sr, noise = rnd() * 2 - 1;
        lp += 0.35 * (noise - lp);
        const v = 0.42 * (noise - lp) * Math.exp(-t * 22) + 0.25 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 35);
        add(drums, t0 + k, v, 0.1);
      }
    }
    const open = s16 % 4 === 2, len = open ? 0.18 : 0.045;
    let prev = 0;
    for (let k = 0; k < len * sr; k++) {
      const t = k / sr, noise = rnd() * 2 - 1, hp = noise - prev; prev = noise;
      add(drums, t0 + k, (open ? 0.16 : 0.08) * hp * Math.exp(-t * (open ? 18 : 90)), -0.25);
    }
  }

  // Bass: Offbeat-Achtel auf dem Grundton, bandbegrenzter Saegezahn (12 Obertoene), Tiefpass ueber Huellkurve
  const bass = stems.bass;
  for (let bar = 0; bar < bars; bar++) {
    const f = midi(roots[bar % 4]);
    for (let e = 0; e < 8; e++) {
      if (e % 2 === 0) continue;
      const t0 = Math.round((bar * 4 * beat + e * beat / 2) * sr), len = Math.round(beat / 2 * 0.9 * sr);
      for (let k = 0; k < len; k++) {
        const t = k / sr, env = Math.min(1, t * 400) * Math.exp(-t * 3) * (k > len - 200 ? (len - k) / 200 : 1);
        let v = 0;
        for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * f * h * t) / h * Math.exp(-h * (0.25 + t * 4));
        add(bass, t0 + k, 0.45 * env * v, 0);
      }
    }
  }

  // Other: Pad (verstimmte Saegezaehne, Stereo) und Arpeggio-Pluck auf Sechzehnteln
  const other = stems.other;
  for (let bar = 0; bar < bars; bar++) {
    const t0 = Math.round(bar * 4 * beat * sr), len = Math.round(4 * beat * sr);
    const notes = chords[bar % 4];
    for (let k = 0; k < len; k++) {
      const t = k / sr, env = Math.min(1, t * 6) * Math.min(1, (len - k) / (0.05 * sr));
      let l = 0, r = 0;
      for (const m of notes) {
        const f = midi(m);
        for (let h = 1; h <= 6; h++) {
          l += Math.sin(2 * Math.PI * f * 1.003 * h * t) / (h * h);
          r += Math.sin(2 * Math.PI * f * 0.997 * h * t + 0.7) / (h * h);
        }
      }
      if (t0 + k < n) { other[0][t0 + k] += 0.05 * env * l; other[1][t0 + k] += 0.05 * env * r; }
    }
    for (let s = 0; s < 16; s++) {
      const m = notes[s % 3] + 12 * (1 + (s >> 3)), f = midi(m);
      const s0 = t0 + Math.round(s * step * sr);
      for (let k = 0; k < 0.16 * sr; k++) {
        const t = k / sr;
        const v = (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * Math.exp(-t * 24);
        add(other, s0 + k, 0.09 * v, s % 2 ? 0.35 : -0.35);
      }
    }
  }

  // Vocals: Formant-Synthese, Melodie in Phrasen zu zwei Takten mit Pausen, Vibrato 5,5 Hz, Atemrauschen
  const vocals = stems.vocals;
  const melody = [[69, 'a', 1], [72, 'o', 1], [71, 'e', 0.5], [69, 'a', 0.5], [67, 'i', 1], [-1, '', 1],
                  [64, 'u', 1], [67, 'a', 1], [69, 'o', 1.5], [-1, '', 0.5], [72, 'e', 1], [74, 'a', 1], [72, 'o', 1], [-1, '', 1]];
  let tm = 4 * beat; // Einsatz nach einem Takt
  let mi = 0;
  while (tm < seconds) {
    const [note, vowel, beats] = melody[mi % melody.length];
    mi++;
    const dur = beats * beat;
    if (note > 0) {
      const t0 = Math.round(tm * sr), len = Math.round(dur * 0.95 * sr);
      const f0 = midi(note), form = STEM_VOWELS[vowel];
      const H = Math.floor(5000 / f0);
      const amps = new Float64Array(H + 1);
      for (let h = 1; h <= H; h++) {
        const fh = f0 * h;
        let a = 0;
        for (const [F, B, g] of form) a += g / (1 + Math.pow((fh - F) / (B / 2), 2));
        amps[h] = a / Math.pow(h, 0.6);
      }
      let ph = 0, lp = 0;
      const jitter = 1 + (rnd() - 0.5) * 0.004;
      for (let k = 0; k < len; k++) {
        const t = k / sr;
        const vib = 1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t * 3);
        ph += 2 * Math.PI * f0 * vib * jitter / sr;
        const env = Math.min(1, t * 25) * Math.min(1, (len - k) / (0.06 * sr));
        let v = 0;
        for (let h = 1; h <= H; h++) v += amps[h] * Math.sin(h * ph);
        const noise = rnd() * 2 - 1; lp += 0.2 * (noise - lp);
        add(vocals, t0 + k, env * (0.16 * v + 0.01 * (noise - lp)), 0);
      }
    }
    tm += dur;
  }

  const mix = mk();
  for (const s of STEM_SOURCES) for (let c = 0; c < 2; c++) {
    const a = stems[s][c], m = mix[c];
    for (let i = 0; i < n; i++) m[i] += a[i];
  }
  let peak = 0;
  for (const m of mix) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(m[i]));
  const g = peak > 0.89 ? 0.89 / peak : 1; // Kopfraum, gleicher Faktor fuer alle Spuren
  if (g !== 1) for (const arr of [...mix, ...STEM_SOURCES.flatMap(s => stems[s])]) for (let i = 0; i < n; i++) arr[i] *= g;
  return { sampleRate: sr, mix, stems, sources: STEM_SOURCES };
}

// SDR wie in der MUSDB-Auswertung von Demucs (nSDR): 10*log10(|s|^2 / |s - s^|^2), ueber beide Kanaele
function stemSdr(ref, est) {
  let num = 1e-8, den = 1e-8;
  for (let c = 0; c < ref.length; c++) {
    const r = ref[c], e = est[c];
    for (let i = 0; i < r.length; i++) { num += r[i] * r[i]; const d = r[i] - e[i]; den += d * d; }
  }
  return 10 * Math.log10(num / den);
}

if (typeof module !== 'undefined') module.exports = { STEM_SOURCES, renderStemReference, stemSdr, stemRandom };
