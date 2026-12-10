// Phase 39: Ehrliche Analytics. Keine Zufallszahlen; Kennzahlen nur aus importierten CSV-Berichten.
// Die erwarteten Werte fuer das Beispiel-CSV sind unabhaengig (Python, csv-Modul) berechnet.
const { test, expect, openTool } = require('../helpers');
const fs = require('fs');
const path = require('path');

const INDEX = path.join(__dirname, '..', '..', 'index.html');
const SAMPLE = path.join(__dirname, '..', '..', 'docs', 'beispiel-vertriebsbericht.csv');

// Deutsches Format: Semikolon, Dezimalkomma, Tausenderpunkt, TT.MM.JJJJ, BOM, Feld mit Semikolon und Anfuehrungszeichen,
// dazu zwei fehlerhafte Zeilen (31.02. und "n/a")
const GERMAN = '﻿Zeitraum;Shop;Titel;Land;Menge;Betrag;Währung\r\n' +
  '01.10.2026;Spotify;"Titel; mit ""Zitat""";CH;1.234;3,50;CHF\r\n' +
  '10.2026;Apple Music;Nachtfahrt;de;567;1.234,56;EUR\r\n' +
  '31.02.2026;Spotify;Fehler;DE;10;0,10;EUR\r\n' +
  '2026-11;Spotify;Fehler;DE;n/a;1,00;EUR\r\n';

async function openPanel(page) {
  await openTool(page, '#phase32AnalyticsToggleBtn');
  await expect(page.locator('#phase32AnalyticsPanel')).toBeVisible();
}

async function importFile(page, file) {
  await page.setInputFiles('#analyticsCsvInput', file);
  await expect(page.locator('#analyticsImportBtn')).toBeVisible();
  await page.click('#analyticsImportBtn');
}

test.describe('Analytics (Phase 39)', () => {
  test('Analytics-Code enthaelt kein Math.random und keine simulierten Plattform-Abrufe', async () => {
    const src = fs.readFileSync(INDEX, 'utf8');
    const section = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); expect(i, a).toBeGreaterThan(0); expect(j, b).toBeGreaterThan(i); return src.slice(i, j); };
    const analytics = [
      section('// ========== PHASE 30.4: ANALYTICS & DELIVERY TRACKING DASHBOARD ==========', '// Prozessor ohne Ausgang'), // Phase 47: 30.5 entfernt
      section('// === PHASE 32 / 39: ANALYTICS AUS IMPORTIERTEN VERTRIEBSBERICHTEN ===', '// === PHASE 43') // Phase 47: 33 entfernt
    ].join('\n');
    expect(analytics).not.toMatch(/Math\.random/);
    expect(analytics).not.toMatch(/'0\.5s'|"0\.5s"/);
    for (const gone of ['fetchSpotifyMetrics', 'fetchAppleMusicMetrics', 'fetchYouTubeMetrics', 'benchmarkAgainstSimilar', 'predictReleaseSuccess'])
      expect(src).not.toContain(gone);
  });

  test('ohne Import: leerer Zustand mit Hinweis, keine Zahlen, auch nach einer Stunde Wartezeit nicht', async ({ app, page }) => {
    await app.load(() => { const orig = window.setInterval; window.__intervals = []; window.setInterval = (fn, ms, ...a) => { window.__intervals.push(ms); return orig(fn, ms, ...a); }; });
    await openPanel(page);
    await expect(page.locator('#analyticsEmptyState')).toBeVisible();
    await expect(page.locator('#analyticsEmptyState')).toContainText('keine Zahlen');
    await expect(page.locator('#analyticsData')).toBeHidden();
    const r = await page.evaluate(() => ({ rows: postReleaseAnalyticsState.rows.length, summary: postReleaseAnalyticsState.summary, hourly: window.__intervals.includes(3600000) }));
    expect(r).toEqual({ rows: 0, summary: null, hourly: false });
    // 30.4: Durchschnittszeit nur aus gemessenen Dauern, sonst "–" statt einer erfundenen Zahl
    expect(await page.evaluate(() => document.getElementById('analyticsAvgTime').textContent)).toBe('–');
    const avg = await page.evaluate(() => {
      distributionState.deliveryHistory.push({ id: 'a', platform: 'release-paket', kind: 'release-package', title: 'A', artist: 'X', status: 'delivered', timestamp: new Date().toISOString(), durationMs: 2000 },
        { id: 'b', platform: 'release-paket', kind: 'release-package', title: 'B', artist: 'X', status: 'delivered', timestamp: new Date().toISOString(), durationMs: 5000 });
      calculateAnalytics();
      return document.getElementById('analyticsAvgTime').textContent;
    });
    expect(avg).toBe('3.5s');
  });

  test('Beispiel-CSV ergibt reproduzierbare Kennzahlen, Diagramm und Bericht', async ({ app, page }, testInfo) => {
    await app.load();
    await openPanel(page);
    await page.setInputFiles('#analyticsCsvInput', SAMPLE);
    await expect(page.locator('#analyticsImportStatus')).toContainText('36 Zeilen');
    // Vorschlag der Spaltenzuordnung: "Sale Month" statt "Reporting Date", Waehrung aus "Earnings (USD)"
    const mapped = await page.evaluate(() => Object.fromEntries(ANALYTICS_FIELDS.map(f => { const el = document.getElementById('analyticsMap_' + f.key); return [f.key, el.options[el.selectedIndex].text]; })));
    expect(mapped).toEqual({ date: 'Sale Month', platform: 'Store', title: 'Title', isrc: 'ISRC', territory: 'Country of Sale', streams: 'Quantity', revenue: 'Earnings (USD)', currency: '(keine)' });
    await page.click('#analyticsImportBtn');
    await expect(page.locator('#analyticsData')).toBeVisible();
    await expect(page.locator('#analyticsEmptyState')).toBeHidden();

    const s = await page.evaluate(() => postReleaseAnalyticsState.summary);
    expect(s.rowCount).toBe(36);
    expect(s.totalStreams).toBe(64053);
    expect(s.revenue).toEqual({ USD: 268.56 });
    expect(s.period).toEqual({ from: '2026-09', to: '2026-11', months: 3 });
    // "spotify" in Kleinschreibung (eine Zeile) wird mit "Spotify" zusammengefasst
    expect(s.byPlatform.map(g => [g.label, g.streams, g.share])).toEqual([
      ['Spotify', 30169, 47.1], ['Apple Music', 15426, 24.1], ['YouTube Music', 10470, 16.3], ['Amazon Music', 7988, 12.5]]);
    expect(s.byMonth.map(g => [g.key, g.streams])).toEqual([['2026-09', 15747], ['2026-10', 21388], ['2026-11', 26918]]);
    expect(s.byTerritory.map(g => [g.label, g.streams])).toEqual([['US', 18298], ['GB', 15736], ['DE', 15422], ['CH', 14597]]);
    expect(s.byTrack.map(g => g.streams)).toEqual([31733, 21276, 11044]);
    expect(s.byTrack[2].label).toBe('Nachtfahrt, Part 2 (CHJJY2600040)');

    await expect(page.locator('#analyticsTotalStreams')).toHaveText("64'053");
    await expect(page.locator('#analyticsTotalRevenue')).toHaveText('268.56 USD');
    await expect(page.locator('#analyticsPeriod')).toHaveText('2026-09 bis 2026-11');
    await expect(page.locator('#analyticsByPlatform tr').first()).toContainText('Spotify');
    await expect(page.locator('#analyticsByPlatform tr').nth(2)).toContainText('19.90 USD');
    await expect(page.locator('#insightsDisplay')).toContainText('Spotify liefert 47.1 % der Streams');
    await expect(page.locator('#insightsDisplay')).toContainText('2026-11 gegenueber 2026-10: +25.9 %');

    // Diagramm: drei Monatsbalken sind gezeichnet (Pixel in der jeweiligen Spalte nicht transparent)
    const bars = await page.evaluate(() => {
      const c = document.getElementById('analyticsMonthChart'), g = c.getContext('2d'), dpr = window.devicePixelRatio || 1;
      const w = c.width / dpr, padL = 44, bw = (w - padL - 6) / 3;
      return [0, 1, 2].map(i => { const x = Math.round((padL + i * bw + bw / 2) * dpr), y = Math.round((c.height / dpr - 22) * dpr); return g.getImageData(x, y, 1, 1).data[3]; });
    });
    expect(bars.every(a => a > 0)).toBe(true);

    // Zweimal dieselbe Datei: kein doppeltes Zaehlen
    await page.setInputFiles('#analyticsCsvInput', SAMPLE);
    await page.click('#analyticsImportBtn');
    await expect(page.locator('#analyticsImportStatus')).toContainText('bereits importiert');
    expect(await page.evaluate(() => postReleaseAnalyticsState.summary.totalStreams)).toBe(64053);

    // Bericht als CSV: gleiche Zahlen, zweimal erzeugt identisch
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Bericht als CSV")')]);
    expect(dl.suggestedFilename()).toBe('analytics-2026-09_2026-11.csv');
    const file = testInfo.outputPath('bericht.csv'); await dl.saveAs(file);
    const csv = fs.readFileSync(file, 'utf8');
    expect(csv.split('\n').slice(0, 2)).toEqual(['Gruppe,Schluessel,Streams,Anteil %,Einnahmen USD', 'Gesamt,2026-09 bis 2026-11,64053,100,268.56']);
    expect(csv).toContain('Plattform,Spotify,30169,47.1,');
    expect(await page.evaluate(() => analyticsReportCSV(computeReportAnalytics(postReleaseAnalyticsState.rows)))).toBe(csv);

    await page.click('button:has-text("Daten verwerfen")');
    await expect(page.locator('#analyticsEmptyState')).toBeVisible();
    expect(await page.evaluate(() => postReleaseAnalyticsState.rows.length)).toBe(0);
  });

  test('deutsches Format, Spaltenzuordnung von Hand und abgelehnte Zeilen mit Grund', async ({ app, page }) => {
    await app.load();
    await openPanel(page);
    await importFile(page, { name: 'bericht-de.csv', mimeType: 'text/csv', buffer: Buffer.from(GERMAN, 'utf8') });
    await expect(page.locator('#analyticsImportStatus')).toContainText('2 Zeilen uebernommen, 2 abgelehnt');
    const r = await page.evaluate(() => ({ s: postReleaseAnalyticsState.summary, imp: postReleaseAnalyticsState.imports[0] }));
    expect(r.s.totalStreams).toBe(1801);
    expect(r.s.revenue).toEqual({ CHF: 3.5, EUR: 1234.56 });
    expect(r.s.byTerritory.map(g => g.label)).toEqual(['CH', 'DE']);
    expect(r.s.byTrack.map(g => g.label)).toEqual(['Titel; mit "Zitat"', 'Nachtfahrt']);
    expect(r.imp.rejected).toEqual([{ line: 4, reason: 'Datum "31.02.2026" nicht lesbar' }, { line: 5, reason: 'Menge "n/a" ist keine Zahl' }]);
    await expect(page.locator('#analyticsImports')).toContainText('Z. 4: Datum "31.02.2026" nicht lesbar');
    await expect(page.locator('#analyticsTotalRevenue')).toHaveText("3.50 CHF · 1'234.56 EUR");

    // Spalten von Hand: Menge-Spalte abwaehlen ergibt eine klare Fehlermeldung statt Zahlen
    await page.click('button:has-text("Daten verwerfen")');
    await page.setInputFiles('#analyticsCsvInput', { name: 'ohne-menge.csv', mimeType: 'text/csv', buffer: Buffer.from(GERMAN, 'utf8') });
    await page.selectOption('#analyticsMap_streams', '-1');
    await page.click('#analyticsImportBtn');
    await expect(page.locator('#analyticsImportStatus')).toContainText('Spalte fuer Streams / Menge fehlt');
    await expect(page.locator('#analyticsEmptyState')).toBeVisible();

    // MM/TT vs TT/MM: eindeutig erkannt, sonst Hinweis; Tab als Trennzeichen; Windows-1252
    const tsv = 'Date\tStore\tUnits\n13/10/2026\tSpotify\t5\n01/11/2026\tSpotify\t7\n';
    const res = await page.evaluate(t => { const p = parseCSV(t); const r = importAnalyticsRows(p, guessAnalyticsMapping(p.headers)); return { d: p.delimiter, order: r.dateOrder, months: r.rows.map(x => x.month) }; }, tsv);
    expect(res).toEqual({ d: '\t', order: 'DMY', months: ['2026-10', '2026-11'] });
    const amb = await page.evaluate(() => { const p = parseCSV('Date,Units\n01/02/2026,1\n'); return importAnalyticsRows(p, guessAnalyticsMapping(p.headers)).warnings; });
    expect(amb.join()).toMatch(/nicht eindeutig/);
    const cp1252 = await page.evaluate(() => decodeReportBytes(new Uint8Array([0x4C, 0xE4, 0x6E, 0x64, 0x65, 0x72])));
    expect(cp1252).toEqual({ text: 'Länder', encoding: 'Windows-1252' });
  });
});
