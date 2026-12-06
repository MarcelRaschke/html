// Phase 42: Track-Analyse (BPM, Beatgrid, Tonart) und Rekordbox-XML.
// Referenzset: synthetische Tracks mit bekanntem Tempo und bekannter Tonart (tests/fixtures/reference-tracks.js).
const { test, expect } = require('../helpers');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { REF_SET, renderReferenceTrack } = require('../fixtures/reference-tracks');

const GENERATOR = path.join(__dirname, '..', 'fixtures', 'reference-tracks.js');
const RB_SAMPLE = path.join(__dirname, '..', 'fixtures', 'rekordbox-beispiel.xml');
const XMLLINT = (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function wav16(samples, sr) {
  const n = samples.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return b;
}

// Kanonisches XML (C14N) zum verlustfreien Vergleich
function c14n(file) { return execFileSync('xmllint', ['--c14n', file], { encoding: 'utf8' }); }

// Referenzset im Browser rendern und im Analyse-Worker auswerten
async function runReferenceSet(page, seedBase) {
  await page.addScriptTag({ path: GENERATOR });
  return page.evaluate(async ({ seedBase }) => {
    const rows = [];
    for (let i = 0; i < REF_SET.length; i++) {
      const spec = REF_SET[i], tr = renderReferenceTrack(spec, { seed: seedBase + i, duration: 40 });
      const r = await analyzeTrackAsync([tr.samples], tr.sampleRate, { bpmRange: [88, 175] });
      const want = taCamelot(tr.truth.tonic, tr.truth.mode), beat = 60 / spec.bpm, bar = 4 * beat;
      let e = ((r.firstBeat - tr.truth.firstDownbeat) % beat + beat) % beat; if (e > beat / 2) e -= beat;
      let d = ((r.firstDownbeat - tr.truth.firstDownbeat) % bar + bar) % bar; if (d > bar / 2) d -= bar;
      rows.push({ style: spec.style, bpm: spec.bpm, got: r.bpm, key: want, gotKey: r.key, beatMs: e * 1000, downbeat: Math.abs(d) < 0.07, mode: r.mode });
    }
    return rows;
  }, { seedBase });
}

function report(rows, label) {
  const bpmOk = rows.filter(r => Math.abs(r.got - r.bpm) <= 0.5), keyOk = rows.filter(r => r.gotKey === r.key);
  const beat = bpmOk.map(r => Math.abs(r.beatMs)).sort((a, b) => a - b);
  console.log(`${label}: BPM ${bpmOk.length}/${rows.length}, Tonart ${keyOk.length}/${rows.length}, Schlag-Fehler Median ${beat[beat.length >> 1].toFixed(1)} ms, max ${beat[beat.length - 1].toFixed(1)} ms, Taktanfang ${bpmOk.filter(r => r.downbeat).length}/${bpmOk.length}`);
  for (const r of rows) if (Math.abs(r.got - r.bpm) > 0.5 || r.gotKey !== r.key) console.log(`  ${r.style} ${r.bpm} BPM ${r.key} -> ${r.got} BPM ${r.gotKey}`);
  return { bpm: bpmOk.length / rows.length, key: keyOk.length / rows.length, beatMedian: beat[beat.length >> 1], beatMax: beat[beat.length - 1], downbeat: bpmOk.filter(r => r.downbeat).length / bpmOk.length };
}

test.describe('Track-Analyse (Phase 42)', () => {
  test('Tonart-Notation: Camelot, Open Key und klassisch, alle 24 Tonarten hin und zurueck', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(() => {
      const round = [];
      for (let t = 0; t < 12; t++) for (const m of ['major', 'minor']) {
        const cam = taCamelot(t, m), name = taKeyName(t, m), a = taParseKey(cam), b = taParseKey(name);
        round.push(a.tonic === t && a.mode === m && b.tonic === t && b.mode === m);
      }
      return { round, cases: ['Am', 'a-Moll', 'C', 'F#m', 'Gbm', 'Db', '8A', '8B', '12b', '1m', '1d', 'Abmin', 'H', ''].map(s => { const k = taParseKey(s); return k ? taCamelot(k.tonic, k.mode) : null; }) };
    });
    expect(r.round.every(Boolean)).toBe(true);
    expect(r.cases).toEqual(['8A', '8A', '8B', '11A', '11A', '3B', '8A', '8B', '12B', '8A', '8B', '1A', null, null]);
  });

  test('Referenzset (Seeds 1-30): BPM, Tonart, Beatgrid', async ({ app, page }) => {
    test.setTimeout(240_000);
    await app.load();
    const rows = await runReferenceSet(page, 1);
    const s = report(rows, 'Set 1');
    expect(rows.every(r => r.mode === 'worker')).toBe(true);
    expect(s.bpm).toBeGreaterThanOrEqual(0.9);
    expect(s.key).toBeGreaterThanOrEqual(0.75);
    expect(s.beatMedian).toBeLessThan(15);
    expect(s.downbeat).toBeGreaterThanOrEqual(0.8);
  });

  test('zweites Referenzset (Seeds 101-130, nicht zur Abstimmung verwendet)', async ({ app, page }) => {
    test.setTimeout(240_000);
    await app.load();
    const s = report(await runReferenceSet(page, 101), 'Set 2');
    expect(s.bpm).toBeGreaterThanOrEqual(0.9);
    expect(s.key).toBeGreaterThanOrEqual(0.75);
    expect(s.beatMedian).toBeLessThan(15);
  });

  test('Audiodateien ueber die Oberflaeche analysieren, Kurator arbeitet auf der Bibliothek', async ({ app, page }, testInfo) => {
    test.setTimeout(180_000);
    await app.load();
    const files = [[0, 'Kaleido Flux - Nachtfalter.wav'], [3, 'Hexagon Drift - Cymatic Fields.wav'], [18, 'Polar North - Glacier Pulse.wav'], [28, 'Aqua Verde - Morgenrot.wav']]
      .map(([i, name], n) => { const tr = renderReferenceTrack(REF_SET[i], { seed: 500 + n, duration: 30, sampleRate: 44100 }); return { name, mimeType: 'audio/wav', buffer: wav16(tr.samples, 44100), spec: REF_SET[i], tr }; });
    await page.click('#phase34SetlistToggleBtn').catch(async () => page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; }));
    await page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; });
    await page.setInputFiles('#trackAnalysisInput', files.map(({ name, mimeType, buffer }) => ({ name, mimeType, buffer })));
    await page.waitForFunction(() => setlistState.library.length === 4 && setlistState.library.every(t => t.status !== 'analysiere ...'), null, { timeout: 120_000 });
    const lib = await page.evaluate(() => setlistState.library.map(t => ({ title: t.title, artist: t.artist, bpm: t.bpm, key: t.key, status: t.status, energy: t.energy })));
    for (let i = 0; i < files.length; i++) {
      expect(lib[i].status).toBe('gemessen');
      expect(Math.abs(lib[i].bpm - files[i].spec.bpm), files[i].name).toBeLessThanOrEqual(0.5);
    }
    expect(lib.map(t => t.artist)).toEqual(['Kaleido Flux', 'Hexagon Drift', 'Polar North', 'Aqua Verde']);
    await expect(page.locator('#trackLibraryBody')).toContainText('Kaleido Flux — Nachtfalter');
    await expect(page.locator('#setlistPoolSelect')).toHaveValue('bibliothek');
    const set = await page.evaluate(() => { setlistState.targetLength = 4; return generateSetlist().map(t => t.source); });
    expect(set.length).toBeGreaterThanOrEqual(3);
    expect(set.every(s => s === 'analyse')).toBe(true);
    await expect(page.locator('#setlistTableBody')).toContainText('gemessen');
    // ohne Rekordbox-Import: neue Bibliothek mit den analysierten Tracks und der Setlist als Playlist
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rekordboxExportBtn')]);
    const out = testInfo.outputPath('neu.xml'); await dl.saveAs(out);
    const xml = fs.readFileSync(out, 'utf8');
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect((xml.match(/<TRACK TrackID=/g) || []).length).toBe(4);
    expect(xml).toContain('Location="file://localhost/Kaleido%20Flux%20-%20Nachtfalter.wav"');
    expect((xml.match(/<TEMPO /g) || []).length).toBe(4);
    if (XMLLINT) expect(spawnSync('xmllint', ['--noout', out]).status).toBe(0);
  });

  test('Rekordbox-XML: Roundtrip ohne Verlust, Analyse ergaenzt nur Fehlendes', async ({ app, page }, testInfo) => {
    test.skip(!XMLLINT && !process.env.CI, 'xmllint fehlt (in CI Pflicht)');
    test.setTimeout(120_000);
    await app.load();
    await page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; });
    await page.setInputFiles('#rekordboxInput', RB_SAMPLE);
    await expect(page.locator('#rekordboxStatus')).toContainText('4 Tracks, 3 mit BPM und Tonart');
    const imported = await page.evaluate(() => setlistState.library.map(t => [t.title, t.bpm, t.key, t.source]));
    expect(imported).toEqual([['Limmat Lights', 122, '8A', 'rekordbox'], ['Hardbrücke Nights', null, null, 'rekordbox'], ['Signal to Dawn', 126, '10A', 'rekordbox'], ['Deep End of Blue', 119, '11A', 'rekordbox']]);

    // 1) unveraendert exportieren: kanonisch identisch mit dem Original
    const [dl1] = await Promise.all([page.waitForEvent('download'), page.click('#rekordboxExportBtn')]);
    const out1 = testInfo.outputPath('roundtrip.xml'); await dl1.saveAs(out1);
    expect(c14n(out1)).toBe(c14n(RB_SAMPLE));

    // 2) Audio zu zwei Tracks analysieren: Hardbruecke (ohne Werte) und Limmat Lights (mit Werten, ohne Ueberschreiben)
    const mk = (i, name) => { const tr = renderReferenceTrack(REF_SET[i], { seed: 900 + i, duration: 30 }); return { name, mimeType: 'audio/wav', buffer: wav16(tr.samples, tr.sampleRate) }; };
    await page.setInputFiles('#trackAnalysisInput', [mk(2, 'Tram 13 - Hardbrücke Nights.wav'), mk(0, 'Aqua Verde - Limmat Lights.wav')]);
    await page.waitForFunction(() => setlistState.library.filter(t => t.source === 'analyse').length === 2 && setlistState.library.every(t => t.status !== 'analysiere ...'), null, { timeout: 90_000 });
    expect(await page.evaluate(() => setlistState.library.length)).toBe(4); // keine doppelten Eintraege
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#rekordboxExportBtn')]);
    const out2 = testInfo.outputPath('analysiert.xml'); await dl2.saveAs(out2);
    const parsed = await page.evaluate(x => {
      const d = new DOMParser().parseFromString(x, 'application/xml'), tr = id => d.querySelector(`COLLECTION > TRACK[TrackID="${id}"]`);
      const attrs = el => Object.fromEntries(Array.from(el.attributes, a => [a.name, a.value]));
      const kids = el => Array.from(el.children, c => [c.nodeName, attrs(c)]);
      return { t101: attrs(tr('101')), k101: kids(tr('101')), t102: attrs(tr('102')), k102: kids(tr('102')), t103: new XMLSerializer().serializeToString(tr('103')), playlists: new XMLSerializer().serializeToString(d.querySelector('PLAYLISTS')) };
    }, fs.readFileSync(out2, 'utf8'));
    // Hardbruecke: Werte ergaenzt (REF_SET[2]: 130 BPM). Geschrieben wird die gemessene Tonart, in der klassischen
    // Schreibweise wie im Rest der Datei (die Trefferquote der Tonart prueft das Referenzset, nicht dieser Test)
    expect(Math.abs(parseFloat(parsed.t102.AverageBpm) - 130)).toBeLessThanOrEqual(0.5);
    const measured = await page.evaluate(() => setlistState.library.find(t => t.rbTrackId === '102').analysis);
    expect(parsed.t102.AverageBpm).toBe(measured.bpm.toFixed(2));
    expect(parsed.t102.Tonality).toBe(measured.keyName);
    expect(parsed.t102.Tonality).toMatch(/^[A-G][b#]?m?$/);
    expect(parsed.k102.map(k => k[0])).toEqual(['TEMPO', 'POSITION_MARK']);
    expect(parsed.k102[1][1]).toMatchObject({ Type: '0', Num: '-1' });
    // Limmat Lights: vorhandene Werte, Beatgrid und Cues unveraendert
    expect(parsed.t101.AverageBpm).toBe('122.00');
    expect(parsed.t101.Tonality).toBe('Am');
    expect(parsed.t101.Comments).toBe('Peak & Release; Übergang <Takt 33>');
    expect(parsed.k101.map(k => [k[0], k[1].Start ?? k[1].Inizio])).toEqual([['TEMPO', '0.112'], ['TEMPO', '210.931'], ['POSITION_MARK', '0.112'], ['POSITION_MARK', '63.059'], ['POSITION_MARK', '94.531'], ['POSITION_MARK', '31.586']]);
    // nicht analysierte Tracks und Playlists unveraendert
    const orig = await page.evaluate(x => { const d = new DOMParser().parseFromString(x, 'application/xml'); return { t103: new XMLSerializer().serializeToString(d.querySelector('COLLECTION > TRACK[TrackID="103"]')), playlists: new XMLSerializer().serializeToString(d.querySelector('PLAYLISTS')) }; }, fs.readFileSync(RB_SAMPLE, 'utf8'));
    expect(parsed.t103).toBe(orig.t103);
    expect(parsed.playlists).toBe(orig.playlists);
    expect(spawnSync('xmllint', ['--noout', out2]).status).toBe(0);

    // 3) mit Ueberschreiben: Limmat Lights erhaelt die gemessenen Werte (REF_SET[0]: 124 BPM, a-Moll)
    await page.check('#rbOverwrite');
    await page.setInputFiles('#trackAnalysisInput', [mk(0, 'Aqua Verde - Limmat Lights.wav')]);
    await page.waitForFunction(() => setlistState.library.every(t => t.status !== 'analysiere ...'));
    const t101 = await page.evaluate(() => setlistState.rekordbox.tracks.find(t => t.trackId === '101').el.getAttribute('AverageBpm'));
    expect(Math.abs(parseFloat(t101) - 124)).toBeLessThanOrEqual(0.5);

    // kaputte Datei: klare Meldung
    await page.setInputFiles('#rekordboxInput', { name: 'kaputt.xml', mimeType: 'application/xml', buffer: Buffer.from('<DJ_PLAYLISTS><COLLECTION>') });
    await expect(page.locator('#rekordboxStatus')).toContainText('Fehler: Rekordbox-XML nicht lesbar');
    await page.setInputFiles('#rekordboxInput', { name: 'anders.xml', mimeType: 'application/xml', buffer: Buffer.from('<?xml version="1.0"?><playlist/>') });
    await expect(page.locator('#rekordboxStatus')).toContainText('DJ_PLAYLISTS fehlt');
  });
});
