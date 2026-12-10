// Phase 42: Track-Analyse (BPM, Beatgrid, Tonart) und Rekordbox-XML.
// Referenzset: synthetische Tracks mit bekanntem Tempo und bekannter Tonart (tests/fixtures/reference-tracks.js).
const { test, expect, injectScript, openTool } = require('../helpers');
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
  await injectScript(page, GENERATOR);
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
    await openTool(page, '#phase34SetlistToggleBtn').catch(async () => page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; }));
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
    // ohne Musikordner kein Export: der Browser kennt nur den Dateinamen, ein erfundener Pfad zeigt ins Leere
    let downloads = 0; page.on('download', () => downloads++);
    await page.click('#rekordboxExportBtn');
    await expect(page.locator('#rekordboxStatus')).toContainText('4 analysierte Tracks brauchen einen Pfad');
    await page.fill('#rbMusicFolder', 'Music/relativ');
    await page.click('#rekordboxExportBtn');
    expect(downloads).toBe(0);
    // ohne Rekordbox-Import: neue Bibliothek mit den analysierten Tracks und der Setlist als Playlist
    await page.fill('#rbMusicFolder', '/Users/dj/Music/Beat Architekt');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rekordboxExportBtn')]);
    const out = testInfo.outputPath('neu.xml'); await dl.saveAs(out);
    const xml = fs.readFileSync(out, 'utf8');
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect((xml.match(/<TRACK TrackID=/g) || []).length).toBe(4);
    expect(xml).toContain('Location="file://localhost/Users/dj/Music/Beat%20Architekt/Kaleido%20Flux%20-%20Nachtfalter.wav"');
    expect(await page.evaluate(() => [rbLocation('C:\\Musik\\Set 1\\', 'A & B.wav'), rbLocation('c:/', 'x.wav'), rbLocation('', 'x.wav'), rbLocation('Musik', 'x.wav')]))
      .toEqual(['file://localhost/C:/Musik/Set%201/A%20%26%20B.wav', 'file://localhost/C:/x.wav', null, null]);
    expect((xml.match(/<TEMPO /g) || []).length).toBe(4);
    if (XMLLINT) expect(spawnSync('xmllint', ['--noout', out]).status).toBe(0);
  });

  test('Stille: kein Tempo, keine Tonart, nicht im Kurator, nichts in die XML', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(() => { const a = analyzeTrack([new Float32Array(110250)], 11025); return [a.bpm, a.key, a.keyName, a.firstDownbeat, Number.isFinite(a.bpmConfidence)]; });
    expect(r).toEqual([null, null, null, null, true]);
    await page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; });
    await page.setInputFiles('#rekordboxInput', RB_SAMPLE);
    await expect(page.locator('#rekordboxStatus')).toContainText('4 Tracks');
    await page.setInputFiles('#trackAnalysisInput', [{ name: 'Tram 13 - Hardbrücke Nights.wav', mimeType: 'audio/wav', buffer: wav16(new Float32Array(44100 * 5), 44100) }]);
    await page.waitForFunction(() => setlistState.library.find(t => t.rbTrackId === '102')?.status?.startsWith('gemessen'));
    const s = await page.evaluate(() => { const e = setlistState.library.find(t => t.rbTrackId === '102'); const el = setlistState.rekordbox.tracks.find(t => t.trackId === '102').el;
      return { status: e.status, bpm: e.bpm, key: e.key, inPool: activeSetlistPool().includes(e), xml: [el.getAttribute('AverageBpm'), el.getAttribute('Tonality'), el.children.length], changes: e.rbChanges }; });
    expect(s).toEqual({ status: 'gemessen; Tempo und Tonart nicht erkennbar', bpm: null, key: null, inPool: false, xml: ['0.00', '', 0], changes: [] });
    // stille Datei ohne Gegenstueck in der XML: haelt den Export nicht an (kein Musikordner noetig) und wird nicht angehaengt
    await page.setInputFiles('#trackAnalysisInput', [{ name: 'Stille ohne Gegenstueck.wav', mimeType: 'audio/wav', buffer: wav16(new Float32Array(44100 * 5), 44100) }]);
    await page.waitForFunction(() => setlistState.library.find(t => t.file === 'Stille ohne Gegenstueck.wav')?.status?.startsWith('gemessen'));
    const ex = await page.evaluate(() => { document.getElementById('rbMusicFolder').value = ''; const xml = exportRekordboxXml(); return { ok: !!xml, n: setlistState.rekordbox.tracks.length, stille: xml ? xml.includes('Stille') : null, status: document.getElementById('rekordboxStatus').textContent }; });
    expect(ex).toEqual({ ok: true, n: 4, stille: false, status: 'Exportiert: 4 Tracks' });
  });

  test('Importierte Titel werden in Bibliothek und Setlist nur als Text angezeigt', async ({ app, page }) => {
    await app.load();
    await page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; });
    const evil = '&lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;';
    const xml = `<?xml version="1.0" encoding="UTF-8"?><DJ_PLAYLISTS Version="1.0.0"><COLLECTION Entries="2">` +
      `<TRACK TrackID="1" Name="${evil}" Artist="&lt;b&gt;Fett&lt;/b&gt;" AverageBpm="124.00" Tonality="8A" TotalTime="300" Location="file://localhost/a.wav"/>` +
      `<TRACK TrackID="2" Name="Zwei" Artist="X" AverageBpm="124.50" Tonality="&lt;i&gt;9A" TotalTime="300" Location="file://localhost/b.wav"/></COLLECTION></DJ_PLAYLISTS>`;
    await page.setInputFiles('#rekordboxInput', { name: 'xss.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
    await expect(page.locator('#rekordboxStatus')).toContainText('2 Tracks');
    await page.evaluate(() => { setlistState.library[1].key = '<i>9A'; setlistState.targetLength = 2; generateSetlist(); });
    const body = page.locator('#setlistTableBody');
    await expect(body).toContainText('<b>Fett</b> — <img src=x onerror="window.__xss=1">');
    await expect(body).toContainText('<i>9A');
    expect(await body.locator('img, b, i').count()).toBe(0);
    expect(await page.locator('#trackLibraryBody').locator('img, b, i').count()).toBe(0);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  });

  test('Rekordbox-XML: Zuordnung eindeutig (Import waehrend der Analyse, Loesen der Verbindung, gleichnamige Dateien)', async ({ app, page }, testInfo) => {
    test.setTimeout(120_000);
    await app.load();
    await page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; });
    const mk = (i, name) => { const tr = renderReferenceTrack(REF_SET[i], { seed: 900 + i, duration: 30 }); return { name, mimeType: 'audio/wav', buffer: wav16(tr.samples, tr.sampleRate) }; };
    const xmlOf = tracks => `<?xml version="1.0" encoding="UTF-8"?><DJ_PLAYLISTS Version="1.0.0"><COLLECTION Entries="${tracks.length}">${tracks.join('')}</COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT" Count="0"/></PLAYLISTS></DJ_PLAYLISTS>`;
    const idle = () => page.waitForFunction(() => setlistState.library.every(t => t.status !== 'analysiere ...'), null, { timeout: 60_000 });
    const trackAttrs = id => page.evaluate(id => { const t = setlistState.rekordbox.tracks.find(x => x.trackId === id); return { bpm: t.el.getAttribute('AverageBpm'), ton: t.el.getAttribute('Tonality'), kids: t.el.children.length }; }, id);

    // 1) Import waehrend der Analyse: die Analyse gehoert danach zur neuen Sammlung, nicht zur alten TrackID 102
    await page.setInputFiles('#rekordboxInput', RB_SAMPLE);
    await expect(page.locator('#rekordboxStatus')).toContainText('4 Tracks');
    await page.evaluate(() => { const orig = analyzeTrackAsync; window.__gate = new Promise(r => { window.__release = r; }); analyzeTrackAsync = async (...a) => { await window.__gate; return orig(...a); }; });
    await page.setInputFiles('#trackAnalysisInput', [mk(2, 'Tram 13 - Hardbrücke Nights.wav')]);
    await page.waitForFunction(() => setlistState.library.some(t => t.status === 'analysiere ...'));
    const second = xmlOf([
      '<TRACK TrackID="102" Name="Zwei" Artist="Andere" Tonality="" TotalTime="200" Location="file://localhost/Volumes/USB/Andere%20-%20Zwei.wav"/>',
      '<TRACK TrackID="7" Name="Hardbrücke Nights" Artist="Tram 13" Tonality="" TotalTime="291" Location="file://localhost/Volumes/USB/Tram%2013%20-%20Hardbr%C3%BCcke%20Nights.wav"/>']);
    await page.setInputFiles('#rekordboxInput', { name: 'zweite.xml', mimeType: 'application/xml', buffer: Buffer.from(second) });
    await expect(page.locator('#rekordboxStatus')).toContainText('zweite.xml: 2 Tracks');
    await page.evaluate(() => window.__release());
    await idle();
    const e1 = await page.evaluate(() => setlistState.library.filter(t => t.file === 'Tram 13 - Hardbrücke Nights.wav').map(t => [t.source, t.rbTrackId]));
    expect(e1).toEqual([['analyse', '7']]);
    expect((await trackAttrs('7')).kids).toBe(2);
    expect(await trackAttrs('102')).toEqual({ bpm: null, ton: '', kids: 0 });
    expect(await page.evaluate(() => setlistState.library.filter(t => t.rbTrackId === '7').length)).toBe(1);

    // 2) Verbindung loesen: es gelten wieder die Messwerte, nicht die Werte der verworfenen XML
    await page.setInputFiles('#rekordboxInput', RB_SAMPLE);
    await page.setInputFiles('#trackAnalysisInput', [mk(0, 'Aqua Verde - Limmat Lights.wav')]);
    await idle();
    const kept = await page.evaluate(() => { const e = setlistState.library.find(t => t.file === 'Aqua Verde - Limmat Lights.wav'); return [e.bpm, e.key, e.analysis.bpm, e.analysis.key]; });
    expect(kept.slice(0, 2)).toEqual([122, '8A']);
    expect(Math.abs(kept[2] - 124)).toBeLessThanOrEqual(0.5);
    await page.setInputFiles('#rekordboxInput', { name: 'zweite.xml', mimeType: 'application/xml', buffer: Buffer.from(second) });
    await expect(page.locator('#rekordboxStatus')).toContainText('zweite.xml');
    const detached = await page.evaluate(() => { const e = setlistState.library.find(t => t.file === 'Aqua Verde - Limmat Lights.wav'); return [e.bpm, e.key, e.keyName, e.status, e.rbTrackId || null]; });
    expect(detached).toEqual([kept[2], kept[3], await page.evaluate(() => setlistState.library.find(t => t.file === 'Aqua Verde - Limmat Lights.wav').analysis.keyName), 'gemessen', null]);

    // 3) gleicher Dateiname in zwei Ordnern: nicht raten; erst der Musikordner entscheidet
    const twins = xmlOf([
      '<TRACK TrackID="1" Name="Track 01 (A)" Artist="" Tonality="" TotalTime="200" Location="file://localhost/Volumes/USB/AlbumA/track01.wav"/>',
      '<TRACK TrackID="2" Name="Track 01 (B)" Artist="" Tonality="" TotalTime="200" Location="file://localhost/Volumes/USB/Album%20B/track01.wav"/>']);
    await page.setInputFiles('#rekordboxInput', { name: 'zwillinge.xml', mimeType: 'application/xml', buffer: Buffer.from(twins) });
    await page.setInputFiles('#trackAnalysisInput', [mk(3, 'track01.wav')]);
    await idle();
    const amb = await page.evaluate(() => setlistState.library.find(t => t.file === 'track01.wav' && t.source === 'analyse'));
    expect(amb.status).toContain('Dateiname 2x in der XML, nicht zugeordnet');
    expect(amb.rbTrackId).toBeUndefined();
    expect([await trackAttrs('1'), await trackAttrs('2')]).toEqual([{ bpm: null, ton: '', kids: 0 }, { bpm: null, ton: '', kids: 0 }]);
    let downloads = 0; page.on('download', () => downloads++);
    await page.fill('#rbMusicFolder', '/Users/dj/Music');
    await page.click('#rekordboxExportBtn');
    await expect(page.locator('#rekordboxStatus')).toContainText('passen auf mehrere gleichnamige Dateien');
    expect(downloads).toBe(0);
    await page.fill('#rbMusicFolder', '/Volumes/USB/Album B');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rekordboxExportBtn')]);
    const out = testInfo.outputPath('zwillinge.xml'); await dl.saveAs(out);
    const res = await page.evaluate(x => { const d = new DOMParser().parseFromString(x, 'application/xml'); return Array.from(d.querySelectorAll('COLLECTION > TRACK'), t => [t.getAttribute('TrackID'), !!t.getAttribute('AverageBpm'), t.children.length]); }, fs.readFileSync(out, 'utf8'));
    // Track 1 unveraendert, Track 2 ergaenzt; die beiden frueher analysierten Dateien kommen als 3 und 4 dazu
    expect(res).toEqual([['1', false, 0], ['2', true, 2], ['3', true, 2], ['4', true, 2]]);
    expect(await page.evaluate(() => setlistState.library.find(t => t.file === 'track01.wav' && t.source === 'analyse').rbTrackId)).toBe('2');
  });

  test('Rekordbox-XML: fehlgeschlagene Analyse laesst den Import-Eintrag bestehen; M3U8 mit den Pfaden der XML', async ({ app, page }) => {
    test.setTimeout(60_000);
    await app.load();
    await page.evaluate(() => { document.getElementById('phase34SetlistPanel').style.display = 'block'; });
    const xmlOf = tracks => `<?xml version="1.0" encoding="UTF-8"?><DJ_PLAYLISTS Version="1.0.0"><COLLECTION Entries="${tracks.length}">${tracks.join('')}</COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT" Count="0"/></PLAYLISTS></DJ_PLAYLISTS>`;
    const broken = name => ({ name, mimeType: 'audio/wav', buffer: Buffer.from('RIFF kaputt, kein Audio') });
    const entries = () => page.evaluate(() => setlistState.library.map(e => [e.file, e.source, e.rbTrackId || null, e.bpm, !!e.analysis]));
    await page.setInputFiles('#rekordboxInput', RB_SAMPLE);
    await expect(page.locator('#rekordboxStatus')).toContainText('4 Tracks');

    // 1) defekte Datei zu einem importierten Track: Eintrag bleibt Import mit den Werten der XML
    await page.setInputFiles('#trackAnalysisInput', [broken('Aqua Verde - Limmat Lights.wav')]);
    await page.waitForFunction(() => setlistState.library.find(t => t.rbTrackId === '101')?.status?.includes('Analyse fehlgeschlagen'));
    expect((await entries()).find(e => e[0] === 'Aqua Verde - Limmat Lights.wav')).toEqual(['Aqua Verde - Limmat Lights.wav', 'rekordbox', '101', 122, false]);
    expect(await page.evaluate(() => activeSetlistPool().some(t => t.rbTrackId === '101'))).toBe(true);

    // 2) waehrend der fehlschlagenden Analyse wird eine andere XML importiert: kein Rest der alten Sammlung bleibt
    await page.evaluate(() => { const orig = decodeForAnalysis; window.__gate = new Promise(r => { window.__release = r; }); decodeForAnalysis = async (...a) => { await window.__gate; return orig(...a); }; });
    await page.setInputFiles('#trackAnalysisInput', [broken('Polar North - Signal to Dawn.mp3')]);
    await page.waitForFunction(() => setlistState.library.some(t => t.status === 'analysiere ...'));
    await page.setInputFiles('#rekordboxInput', { name: 'andere.xml', mimeType: 'application/xml', buffer: Buffer.from(xmlOf([
      '<TRACK TrackID="7" Name="Andere" Artist="X" AverageBpm="120.00" Tonality="8A" TotalTime="300" Location="file://localhost/Users/dj/Music/andere.wav"/>'])) });
    await expect(page.locator('#rekordboxStatus')).toContainText('andere.xml');
    await page.evaluate(() => window.__release());
    await page.waitForFunction(() => setlistState.library.every(t => t.status !== 'analysiere ...'));
    expect(await entries()).toEqual([['andere.wav', 'rekordbox', '7', 120, false]]);

    // 3) M3U8: Pfade aus der XML statt nur Dateinamen; Steuerzeichen erzeugen keine eigene Zeile
    await page.setInputFiles('#rekordboxInput', { name: 'pfade.xml', mimeType: 'application/xml', buffer: Buffer.from(xmlOf([
      '<TRACK TrackID="1" Name="A" Artist="" AverageBpm="124.00" Tonality="8A" TotalTime="200" Location="file://localhost/Volumes/USB/AlbumA/track01.wav"/>',
      '<TRACK TrackID="2" Name="B" Artist="" AverageBpm="125.00" Tonality="9A" TotalTime="200" Location="file://localhost/Volumes/USB/Album%20B/track01.wav"/>',
      '<TRACK TrackID="3" Name="C" Artist="" AverageBpm="126.00" Tonality="9A" TotalTime="200" Location="file://localhost/C:/Musik/Set%201/A%20%26%20B.wav"/>',
      '<TRACK TrackID="4" Name="D&#10;#EXTINF:1,boese" Artist="" AverageBpm="126.00" Tonality="10A" TotalTime="200" Location="file://localhost/x/evil%0A%23EXTM3U.wav"/>'])) });
    await expect(page.locator('#rekordboxStatus')).toContainText('pfade.xml');
    const m3u = await page.evaluate(() => { setlistState.currentSetlist = setlistState.library.slice(); return exportSetlistM3U8(); });
    const lines = m3u.trim().split('\n');
    expect(lines.filter(l => !l.startsWith('#'))).toEqual(['/Volumes/USB/AlbumA/track01.wav', '/Volumes/USB/Album B/track01.wav', 'C:/Musik/Set 1/A & B.wav', 'evil #EXTM3U.wav']);
    expect(lines.filter(l => l.startsWith('#EXTINF:')).length).toBe(4);
    expect(lines.filter(l => l === '#EXTM3U').length).toBe(1);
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

    // 2b) dieselbe Datei noch einmal analysieren (ohne Ueberschreiben): keine zweite TEMPO-Zeile, kein zweiter Cue,
    // die beim ersten Mal ergaenzten Werte bleiben stehen
    const before102 = await page.evaluate(() => { const el = setlistState.rekordbox.tracks.find(t => t.trackId === '102').el; return [el.getAttribute('AverageBpm'), el.getAttribute('Tonality')]; });
    await page.setInputFiles('#trackAnalysisInput', [mk(2, 'Tram 13 - Hardbrücke Nights.wav')]);
    await page.waitForFunction(() => setlistState.library.every(t => t.status !== 'analysiere ...'));
    const again = await page.evaluate(() => { const el = setlistState.rekordbox.tracks.find(t => t.trackId === '102').el; const e = setlistState.library.find(x => x.rbTrackId === '102');
      return { kids: Array.from(el.children, c => c.nodeName), attrs: [el.getAttribute('AverageBpm'), el.getAttribute('Tonality')], changes: e.rbChanges, bpm: e.bpm }; });
    expect(again.kids).toEqual(['TEMPO', 'POSITION_MARK']);
    expect(again.attrs).toEqual(before102);
    expect(again.changes).toEqual([]);
    expect(again.bpm).toBe(parseFloat(before102[0]));

    // 3) mit Ueberschreiben: Limmat Lights erhaelt die gemessenen Werte (REF_SET[0]: 124 BPM, a-Moll)
    await page.check('#rbOverwrite');
    await page.setInputFiles('#trackAnalysisInput', [mk(0, 'Aqua Verde - Limmat Lights.wav')]);
    await page.waitForFunction(() => setlistState.library.every(t => t.status !== 'analysiere ...'));
    const t101 = await page.evaluate(() => setlistState.rekordbox.tracks.find(t => t.trackId === '101').el.getAttribute('AverageBpm'));
    expect(Math.abs(parseFloat(t101) - 124)).toBeLessThanOrEqual(0.5);
    // danach ohne Ueberschreiben: Bibliothek und XML bleiben beim ueberschriebenen Wert (nicht beim Importstand 122)
    await page.uncheck('#rbOverwrite');
    await page.setInputFiles('#trackAnalysisInput', [mk(0, 'Aqua Verde - Limmat Lights.wav')]);
    await page.waitForFunction(() => setlistState.library.every(t => t.status !== 'analysiere ...'));
    const after = await page.evaluate(() => [setlistState.library.find(t => t.rbTrackId === '101').bpm, setlistState.rekordbox.tracks.find(t => t.trackId === '101').el.getAttribute('AverageBpm')]);
    expect(after).toEqual([parseFloat(t101), t101]);

    // 4) andere Bibliothek mit derselben TrackID 101: keine alten Eintraege, Analysen nach Dateiname neu zugeordnet
    const other = `<?xml version="1.0" encoding="UTF-8"?><DJ_PLAYLISTS Version="1.0.0"><PRODUCT Name="rekordbox" Version="6.8.5" Company="AlphaTheta"/><COLLECTION Entries="2">` +
      `<TRACK TrackID="101" Name="Fremder Track" Artist="Andere" AverageBpm="128.00" Tonality="5A" TotalTime="300" Location="file://localhost/Volumes/USB/Andere%20-%20Fremder%20Track.wav"/>` +
      `<TRACK TrackID="7" Name="Hardbrücke Nights (Edit)" Artist="Tram 13" AverageBpm="0.00" Tonality="" Location="file://localhost/Volumes/USB/Tram%2013%20-%20Hardbr%C3%BCcke%20Nights.wav"/>` +
      `</COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT" Count="0"/></PLAYLISTS></DJ_PLAYLISTS>`;
    await page.setInputFiles('#rekordboxInput', { name: 'andere.xml', mimeType: 'application/xml', buffer: Buffer.from(other) });
    await expect(page.locator('#rekordboxStatus')).toContainText('andere.xml: 2 Tracks, 1 mit BPM und Tonart, 1 mit vorhandener Analyse verbunden');
    const re = await page.evaluate(() => setlistState.library.map(t => [t.title, t.source, t.rbTrackId || null]));
    expect(re).toEqual([['Limmat Lights', 'analyse', null], ['Hardbrücke Nights (Edit)', 'analyse', '7'], ['Fremder Track', 'rekordbox', '101']]);
    await expect(page.locator('#trackLibraryBody')).not.toContainText('Signal to Dawn');
    const t7 = await page.evaluate(() => { const el = setlistState.rekordbox.tracks.find(t => t.trackId === '7').el; return [el.getAttribute('AverageBpm'), Array.from(el.children, c => c.nodeName)]; });
    expect(t7[0]).toBe(again.attrs[0]);
    expect(t7[1]).toEqual(['TEMPO', 'POSITION_MARK']);

    // 5) Limmat Lights fehlt in dieser XML: Export haelt ohne Musikordner an, danach mit neuer TrackID in der Sammlung
    let dlCount = 0; page.on('download', () => dlCount++);
    await page.click('#rekordboxExportBtn');
    await expect(page.locator('#rekordboxStatus')).toContainText('1 analysierte Tracks brauchen einen Pfad');
    expect(dlCount).toBe(0);
    await page.fill('#rbMusicFolder', '/Users/dj/Music');
    const [dl3] = await Promise.all([page.waitForEvent('download'), page.click('#rekordboxExportBtn')]);
    const out3 = testInfo.outputPath('ergaenzt.xml'); await dl3.saveAs(out3);
    const merged = await page.evaluate(x => {
      const d = new DOMParser().parseFromString(x, 'application/xml'), c = d.querySelector('COLLECTION');
      return { entries: c.getAttribute('Entries'), tracks: Array.from(c.children, t => [t.getAttribute('TrackID'), t.getAttribute('Name'), t.getAttribute('Location'), Array.from(t.children, k => k.nodeName)]) };
    }, fs.readFileSync(out3, 'utf8'));
    expect(merged.entries).toBe('3');
    expect(merged.tracks[2]).toEqual(['102', 'Limmat Lights', 'file://localhost/Users/dj/Music/Aqua%20Verde%20-%20Limmat%20Lights.wav', ['TEMPO', 'POSITION_MARK']]);
    expect(await page.evaluate(() => setlistState.library.find(t => t.title === 'Limmat Lights').rbTrackId)).toBe('102');
    // erneuter Export fuegt nichts doppelt ein
    const [dl4] = await Promise.all([page.waitForEvent('download'), page.click('#rekordboxExportBtn')]);
    const out4 = testInfo.outputPath('ergaenzt2.xml'); await dl4.saveAs(out4);
    expect((fs.readFileSync(out4, 'utf8').match(/<TRACK TrackID=/g) || []).length).toBe(3);
    expect(spawnSync('xmllint', ['--noout', out3]).status).toBe(0);

    // kaputte Datei: klare Meldung
    await page.setInputFiles('#rekordboxInput', { name: 'kaputt.xml', mimeType: 'application/xml', buffer: Buffer.from('<DJ_PLAYLISTS><COLLECTION>') });
    await expect(page.locator('#rekordboxStatus')).toContainText('Fehler: Rekordbox-XML nicht lesbar');
    await page.setInputFiles('#rekordboxInput', { name: 'anders.xml', mimeType: 'application/xml', buffer: Buffer.from('<?xml version="1.0"?><playlist/>') });
    await expect(page.locator('#rekordboxStatus')).toContainText('DJ_PLAYLISTS fehlt');
  });
});
