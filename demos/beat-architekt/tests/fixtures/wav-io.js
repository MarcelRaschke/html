// WAV lesen und schreiben (Node, ohne Abhaengigkeiten): fuer die Stem-Tests und tools/stem-sdr.cjs.
'use strict';

// IEEE-Float-WAV (32 Bit), keine Quantisierung; channels: Array von Float32Array gleicher Laenge
function floatWav(channels, rate) {
  const n = channels[0].length, nch = channels.length, data = Buffer.alloc(n * nch * 4);
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) data.writeFloatLE(channels[c][i], (i * nch + c) * 4);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(nch, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * nch * 4, 28); h.writeUInt16LE(nch * 4, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// PCM (16, 24, 32 Bit) und Float (32 Bit) lesen -> { sampleRate, channels: Float32Array[] }; Werte in [-1, 1]
function readWav(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') throw new Error('keine WAV-Datei (RIFF/WAVE fehlt)');
  let fmt = null, data = null;
  for (let o = 12; o + 8 <= buf.length;) {
    const id = buf.toString('latin1', o, o + 4);
    const size = Math.min(buf.readUInt32LE(o + 4), buf.length - o - 8);
    if (id === 'fmt ') fmt = { tag: buf.readUInt16LE(o + 8), nch: buf.readUInt16LE(o + 10), rate: buf.readUInt32LE(o + 12), bits: buf.readUInt16LE(o + 22) };
    if (id === 'data') data = buf.subarray(o + 8, o + 8 + size);
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('fmt- oder data-Chunk fehlt');
  let tag = fmt.tag;
  if (tag === 0xFFFE) tag = buf.readUInt16LE(buf.indexOf('fmt ') + 8 + 24); // WAVE_FORMAT_EXTENSIBLE: Unterformat
  const bytes = fmt.bits / 8, n = Math.floor(data.length / (bytes * fmt.nch));
  const channels = Array.from({ length: fmt.nch }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < fmt.nch; c++) {
      const o = (i * fmt.nch + c) * bytes;
      let v;
      if (tag === 3 && fmt.bits === 32) v = data.readFloatLE(o);
      else if (tag === 1 && fmt.bits === 16) v = data.readInt16LE(o) / 32768;
      else if (tag === 1 && fmt.bits === 24) v = data.readIntLE(o, 3) / 8388608;
      else if (tag === 1 && fmt.bits === 32) v = data.readInt32LE(o) / 2147483648;
      else throw new Error(`WAV-Format nicht unterstuetzt (Tag ${tag}, ${fmt.bits} Bit)`);
      channels[c][i] = v;
    }
  }
  return { sampleRate: fmt.rate, channels };
}

module.exports = { floatWav, readWav };
