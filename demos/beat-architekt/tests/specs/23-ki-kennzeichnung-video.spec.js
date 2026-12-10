// Phase 50: KI-Kennzeichnung fuer Video-Export und WAV (iXML), EU AI Act Art. 50.
// Abnahme: ffprobe und mkvinfo zeigen die Kennzeichnung im WebM, ein Take ohne KI-Inhalt bleibt ohne Kennzeichnung,
// die Einblendung ist im exportierten Bild nachweisbar (Pixelpruefung dekodierter Frames).
const { test, expect, hasFfmpeg } = require('../helpers');
const { probe } = require('../media');
const fs = require('fs');
const { execFileSync } = require('child_process');

const NOTICE = 'KI-generierter Inhalt — Transparenz gemäss EU AI Act Art. 50';
const AI_GRID = {
  kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  clap: Array(16).fill(0), hihat: Array(16).fill(1), perc: Array(16).fill(0), bass: Array(16).fill(0),
  fx: Array(16).fill(0), shaker: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]
};

const FFMPEG = hasFfmpeg();
const MKVINFO = (() => { try { execFileSync('mkvinfo', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// Lokal ohne Werkzeuge ueberspringen; in CI sind ffmpeg und mkvtoolnix Pflicht (der Workflow installiert beide)
test.skip(!(FFMPEG && MKVINFO) && !process.env.CI, 'ffmpeg/ffprobe oder mkvinfo nicht installiert');

const W = 1280, BAND_Y = 720 - 76, BAND_H = 76;
const mkvinfo = file => execFileSync('mkvinfo', [file], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C.UTF-8' } });

// Einblendungsstreifen am unteren Bildrand aller Frames (4 pro Sekunde) als RGB dekodieren und je Frame auswerten:
// Anteil fast weisser Pixel (Schrift) und fast schwarzer Pixel (Hintergrund des Hinweises)
function bandStats(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0', '-vf', `crop=${W}:${BAND_H}:0:${BAND_Y},fps=4`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  const frameBytes = W * BAND_H * 3, out = [];
  for (let f = 0; f + frameBytes <= raw.length; f += frameBytes) {
    let white = 0, dark = 0;
    for (let i = f; i < f + frameBytes; i += 3) {
      const r = raw[i], g = raw[i + 1], b = raw[i + 2];
      if (r > 200 && g > 200 && b > 200) white++;
      if (Math.max(r, g, b) < 40) dark++;
    }
    const n = W * BAND_H;
    out.push({ white: white / n, dark: dark / n });
  }
  return out;
}
const hasOverlay = s => s.white > 0.01 && s.dark > 0.6;

// Video ueber die Bedienelemente aufnehmen; between() laeuft waehrend der Aufnahme
async function recordVideo(app, page, testInfo, name, between) {
  await page.evaluate(() => { document.getElementById('videoExportPanel').style.display = 'block'; });
  await page.click('#videoExportStartBtn');
  await page.waitForFunction(() => mediaRecorder && mediaRecorder.state === 'recording');
  await between();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.click('#videoExportStopBtn')]);
  const file = testInfo.outputPath(name);
  await dl.saveAs(file);
  await page.waitForFunction(() => /Export complete/.test(document.getElementById('videoExportStatus').textContent));
  return { file, status: await page.evaluate(() => document.getElementById('videoExportStatus').textContent) };
}

test.describe('Phase 50: KI-Kennzeichnung im Video-Export', () => {
  test('KI-Inhalt ab der Mitte: Matroska-Tags, Einblendung ab dem ersten KI-Inhalt, Tonspur', async ({ app, page }, testInfo) => {
    test.setTimeout(120_000);
    await app.load();
    await app.initAudio();
    await app.fillPattern();
    await app.play();
    const { file, status } = await recordVideo(app, page, testInfo, 'ki-video.webm', async () => {
      await page.waitForTimeout(1500); // menschliches Pattern
      await page.evaluate(grid => applyAIPattern({ name: 'KI Video', genre: 'techno', grid }), AI_GRID);
      await page.waitForTimeout(2500);
    });
    expect(status).toContain('KI-gekennzeichnet');

    // ffprobe: maschinenlesbar (AI_GENERATED, AI_PROVENANCE) und Klartext (COMMENT)
    const p = probe(file);
    expect(p.tags.ai_generated).toBe('true');
    expect(p.tags.comment).toContain(NOTICE);
    expect(JSON.parse(p.tags.ai_provenance)).toMatchObject({ aiGenerated: true, notice: NOTICE, scope: 'Video-Export',
      systems: ['pattern'], generator: 'Beat Architekt KI-Pattern-Generator', editedByUser: false });
    // mkvinfo: Tags-Element mit SimpleTags, SeekHead verweist auf die Tags
    const info = mkvinfo(file);
    expect(info).toMatch(/\+ Tags\n\| \+ Tag\n/);
    expect(info).toContain('+ Name: AI_GENERATED');
    expect(info).toContain('+ Name: AI_PROVENANCE');
    expect(info).toContain(`+ String: ${NOTICE}`);
    // Datei vollstaendig dekodierbar, Bild- und Tonspur vorhanden (Opus vom Master-Ausgang)
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-']);
    const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', file], { encoding: 'utf8' })).streams;
    expect(streams.map(s => s.codec_type).sort()).toEqual(['audio', 'video']);
    expect(streams.find(s => s.codec_type === 'audio').codec_name).toBe('opus');

    // Pixelpruefung: zu Beginn (menschliches Pattern) keine Einblendung, am Ende in jedem Frame
    const stats = bandStats(file);
    expect(stats.length).toBeGreaterThanOrEqual(12);
    expect(hasOverlay(stats[0]), JSON.stringify(stats[0])).toBe(false);
    expect(stats[0].white).toBeLessThan(0.002);
    const tail = stats.slice(-4);
    for (const s of tail) expect(hasOverlay(s), JSON.stringify(s)).toBe(true);
    // Ab dem ersten Frame mit Einblendung bleibt sie bis zum Ende stehen
    const first = stats.findIndex(hasOverlay);
    expect(first).toBeGreaterThan(0);
    expect(stats.slice(first).every(hasOverlay)).toBe(true);
  });

  test('Take ohne KI-Inhalt: keine Tags, keine Einblendung, Datei unveraendert', async ({ app, page }, testInfo) => {
    test.setTimeout(90_000);
    await app.load();
    await app.initAudio();
    await app.fillPattern();
    await app.play();
    const { file, status } = await recordVideo(app, page, testInfo, 'mensch-video.webm', () => page.waitForTimeout(2500));
    expect(status).not.toContain('KI');
    expect(await page.evaluate(() => videoExportProvenance)).toBeNull();
    const p = probe(file);
    expect(p.tags.ai_generated).toBeUndefined();
    expect(p.tags.ai_provenance).toBeUndefined();
    expect(String(p.tags.comment || '')).not.toContain('EU AI Act');
    const info = mkvinfo(file);
    expect(info).not.toContain('AI_GENERATED');
    expect(info).not.toContain('+ Tags'); // MediaRecorder schreibt keine Tags, der Remux lief nicht
    for (const s of bandStats(file)) expect(s.white, JSON.stringify(s)).toBeLessThan(0.002);
  });

  test('Remux: unbekannte Segment- und Cluster-Groessen, vorhandene Tags bleiben, Pakete unveraendert', async ({ app, page }, testInfo) => {
    await app.load();
    // Live-WebM wie aus Firefox: ffmpeg schreibt im Live-Modus eine unbekannte Segment-Groesse und eigene Tags (ENCODER)
    const src = testInfo.outputPath('live.webm');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-f', 'lavfi',
      '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '300k',
      '-c:a', 'libopus', '-cluster_time_limit', '500', '-f', 'webm', '-live', '1', src]);
    // Cluster-Groessen in-place auf "unbekannt" setzen (alle Datenbits 1, gleiche Laenge)
    const buf = fs.readFileSync(src);
    let patched = 0;
    for (let i = buf.indexOf(Buffer.from('1f43b675', 'hex')); i >= 0; i = buf.indexOf(Buffer.from('1f43b675', 'hex'), i + 4)) {
      const first = buf[i + 4];
      let len = 1;
      while (!(first & (0x80 >> (len - 1)))) len++;
      buf[i + 4] = first | (0xff >> len);
      for (let k = 1; k < len; k++) buf[i + 4 + k] = 0xff;
      patched++;
    }
    expect(patched).toBeGreaterThanOrEqual(4);
    const unknown = testInfo.outputPath('unknown.webm');
    fs.writeFileSync(unknown, buf);
    expect(mkvinfo(unknown)).toContain('Segment: size unknown');

    const out = await page.evaluate(async b64 => {
      const bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const ai = buildTakeProvenance(new Map([['remix', aiProvenance('remix')]]), 'Video-Export');
      const res = webmAddTags(bytes, aiVideoTags(ai));
      let s = '';
      for (let i = 0; i < res.length; i += 0x8000) s += String.fromCharCode(...res.subarray(i, i + 0x8000));
      return { b64: btoa(s), none: aiVideoTags(null) };
    }, buf.toString('base64'));
    expect(out.none).toBeNull();
    const tagged = testInfo.outputPath('tagged.webm');
    fs.writeFileSync(tagged, Buffer.from(out.b64, 'base64'));

    const info = mkvinfo(tagged);
    expect(info).not.toContain('size unknown');
    expect(info).toContain('+ Name: ENCODER');
    expect(info).toContain('+ Name: AI_PROVENANCE');
    const p = probe(tagged);
    expect(p.format.tags.ENCODER).toMatch(/^Lavf/); // Tag des Muxers bleibt erhalten (Format-Ebene, nicht die Tonspur)
    expect(p.tags.ai_generated).toBe('true');
    expect(JSON.parse(p.tags.ai_provenance)).toMatchObject({ systems: ['remix'], generator: 'Beat Architekt KI-Remix', scope: 'Video-Export' });
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', tagged, '-f', 'null', '-']);
    // Alle Pakete beider Spuren mit gleichem Zeitstempel und gleicher Groesse: die Blockdaten sind unveraendert
    const packets = f => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=stream_index,pts,size', '-of', 'csv', f], { encoding: 'utf8' });
    expect(packets(tagged)).toBe(packets(unknown));
  });
});

test.describe('Phase 50: iXML in WAV-Exporten', () => {
  test('WAV mit KI-Herkunft traegt INFO, aipv und iXML; ohne KI keinen iXML-Chunk', async ({ app, page }, testInfo) => {
    await app.load();
    const res = await page.evaluate(async () => {
      const buf = new AudioBuffer({ length: 4800, numberOfChannels: 2, sampleRate: 48000 });
      const b64 = async blob => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
      const ai = buildTakeProvenance(new Map([['pattern', aiProvenance('pattern')]]));
      return {
        ki: await b64(encodeWAV(buf, { metadata: { title: 'KI <Take> & "Stem"', artist: 'DJ Jesse Jay', ai } })),
        mensch: await b64(encodeWAV(buf, { metadata: { title: 'Mensch', artist: 'DJ Jesse Jay', ai: null } }))
      };
    });
    const chunks = b => {
      const out = {};
      for (let o = 12; o + 8 <= b.length;) { const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4); out[id] = b.subarray(o + 8, o + 8 + n); o += 8 + n + (n & 1); }
      return out;
    };
    const ki = Buffer.from(res.ki, 'base64'), mensch = Buffer.from(res.mensch, 'base64');
    const c = chunks(ki);
    expect(Object.keys(c)).toEqual(['fmt ', 'data', 'LIST', 'aipv', 'iXML']);
    const xml = c.iXML.toString('utf8');
    const file = testInfo.outputPath('ki.ixml.xml');
    fs.writeFileSync(file, xml);
    try { execFileSync('xmllint', ['--noout', file]); } catch (e) { if (e.code !== 'ENOENT') throw e; } // wohlgeformt (xmllint in CI)
    expect(xml).toContain('<IXML_VERSION>2.10</IXML_VERSION>');
    expect(xml).toContain('<PROJECT>KI &lt;Take&gt; &amp; &quot;Stem&quot;</PROJECT>');
    expect(xml).toMatch(new RegExp(`<NOTE>${NOTICE} · Generator: Beat Architekt KI-Pattern-Generator`));
    const user = xml.match(/<USER>([\s\S]*?)<\/USER>/)[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&#10;/g, '\n');
    const [flag, prov] = user.split('\n');
    expect(flag).toBe('AI_GENERATED=true');
    expect(JSON.parse(prov.replace(/^AI_PROVENANCE=/, ''))).toMatchObject({ aiGenerated: true, notice: NOTICE, systems: ['pattern'], scope: 'Master-Take' });
    expect(Object.keys(chunks(mensch))).toEqual(['fmt ', 'data', 'LIST']);
    // ffprobe liest beide Dateien weiterhin als WAV
    if (FFMPEG) {
      for (const [name, b] of [['ki', ki], ['mensch', mensch]]) {
        const f = testInfo.outputPath(`${name}.wav`);
        fs.writeFileSync(f, b);
        expect(probe(f).audio.codec_name).toBe('pcm_s16le');
      }
    }
  });
});
