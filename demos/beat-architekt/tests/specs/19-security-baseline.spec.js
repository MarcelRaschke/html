// Phase 46: Sicherheitsbasis im Browser.
// Abnahme: keine Inline-Handler und keine unmaskierte Interpolation in HTML (statisch), Meta-CSP ohne 'unsafe-inline'
// mit aktuellen Hashes, frischer Start und Rundgang nur gegen die eigene Origin, XSS-Nutzlasten in allen
// Eingabepfaden werden als Text dargestellt. CSP-Verletzungen meldet die app-Fixture in jedem Spec als Fehler.
const { test, expect } = require('../helpers');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const audit = require('../static-audit');

const ROOT = path.join(__dirname, '..', '..');
const PAYLOAD = `<img src=x onerror="window.__xss=1"><b class="xss-marker">x</b>"'><svg onload="window.__xss=2"></svg>`;
const PAYLOAD_TEXT = '<img src=x onerror=';

// 1 s Sinus, 16 bit mono, 44,1 kHz
function wavSine() {
  const sr = 44100, n = sr, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 12000 * (i % 11025 < 400 ? 1 : 0.2)), 44 + i * 2);
  return buf;
}

// Nach dem Rendern: kein Element mit on*-Attribut (die Datei hat keine mehr), kein eingeschleustes Element, kein Effekt
async function expectInert(page) {
  const res = await page.evaluate(() => ({
    handlers: [...document.querySelectorAll('*')].filter(el => [...el.attributes].some(a => /^on/i.test(a.name))).map(el => el.outerHTML.slice(0, 120)),
    markers: document.querySelectorAll('.xss-marker, img[src="x"]').length,
    xss: window.__xss ?? null
  }));
  expect(res.handlers, 'Elemente mit Inline-Handler im DOM').toEqual([]);
  expect(res.markers, 'eingeschleuste Elemente').toBe(0);
  expect(res.xss, 'Nutzlast ausgefuehrt').toBeNull();
}

test.describe('Phase 46: statische Pruefungen', () => {
  test('Meta-CSP: strenge script-src mit aktuellen Hashes, object-src und base-uri gesperrt', () => {
    const csp = audit.metaCsp();
    expect(csp, 'Meta-CSP fehlt').not.toBeNull();
    expect(csp['default-src']).toEqual(["'self'"]);
    const scriptSrc = csp['script-src'];
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(scriptSrc.filter(s => /^https?:|^\*|^data:/.test(s)), 'Fremdquellen in script-src').toEqual([]);
    const hashes = audit.inlineScripts().map(s => `'${s.hash}'`);
    expect(hashes.length).toBe(2);
    expect(scriptSrc.filter(s => s.startsWith("'sha256-")).sort(), 'Hashes veraltet: node tests/static-audit.js csp-update').toEqual(hashes.sort());
    expect(csp['object-src']).toEqual(["'none'"]);
    expect(csp['base-uri']).toEqual(["'none'"]);
    expect(csp['font-src']).toEqual(["'self'"]);
    // connect-src: http und ws nur lokal
    const plain = csp['connect-src'].filter(s => /^(http|ws):/.test(s));
    expect(plain.every(s => /^(http|ws):\/\/(127\.0\.0\.1|localhost):\*$/.test(s)), plain.join(' ')).toBe(true);
    expect(csp['connect-src']).not.toContain('wss:');
  });

  test('keine Inline-Handler; jede data-on-Aktion ist registriert', () => {
    const src = audit.readIndex();
    expect(audit.inlineHandlers(src)).toEqual([]);
    const used = new Set([...src.matchAll(/data-on-[a-z]+="([^"$]+)"/g)].map(m => m[1]));
    const block = src.slice(src.indexOf('const UI_ACTIONS'), src.indexOf('const UI_EVENT_TYPES'));
    const defined = new Set([...block.matchAll(/^ {2}(?:'([^']+)'|"([^"]+)"|([\w$]+))(?:\(event\)|: function)/gm)].map(m => m[1] || m[2] || m[3]));
    expect([...used].filter(n => !defined.has(n)), 'nicht registrierte Aktionen').toEqual([]);
    expect([...defined].filter(n => !used.has(n)), 'registrierte, aber ungenutzte Aktionen').toEqual([]);
  });

  test('keine Template-Interpolation in HTML ohne Escape-Aufruf', () => {
    expect(audit.unsafeInterpolations()).toEqual([]);
  });

  test('keine Fremdquellen fuer Skripte, Styles und Schriften; lamejs mit passender SRI', () => {
    const src = audit.readIndex();
    expect(src.match(/<(script|link|img|iframe)\b[^>]*\s(src|href)\s*=\s*["']https?:/gi) || []).toEqual([]);
    expect(src.match(/@import\s+url\(\s*['"]?https?:/gi) || []).toEqual([]);
    expect(src.match(/\.src\s*=\s*['"`]https?:/g) || []).toEqual([]);
    expect(src).not.toMatch(/cdn\.jsdelivr\.net|fonts\.googleapis\.com|gstatic\.com/);
    const sri = src.match(/const LAMEJS_SRI = '(sha384-[^']+)'/);
    expect(sri, 'LAMEJS_SRI fehlt').not.toBeNull();
    const file = fs.readFileSync(path.join(ROOT, 'assets', 'vendor', 'lame.min.js'));
    expect(sri[1]).toBe('sha384-' + crypto.createHash('sha384').update(file).digest('base64'));
    for (const f of ['jetbrains-mono-latin.woff2', 'jetbrains-mono-latin-ext.woff2', 'outfit-latin.woff2', 'outfit-latin-ext.woff2', 'OFL-JetBrainsMono.txt', 'OFL-Outfit.txt'])
      expect(fs.existsSync(path.join(ROOT, 'assets', 'fonts', f)), f).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'assets', 'vendor', 'LICENSE-lamejs.txt'))).toBe(true);
  });
});

test.describe('Phase 46: Laufzeit', () => {
  test('frischer Start und Rundgang durch alle Panels: nur Anfragen an die eigene Origin', async ({ app, page, baseURL }) => {
    const origin = new URL(baseURL).origin;
    const foreign = [];
    page.context().on('request', r => { const u = r.url(); if (!/^(data|blob):/.test(u) && new URL(u).origin !== origin) foreign.push(u); });
    await app.load();
    const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family); });
    expect(new Set(fonts)).toEqual(new Set(['JetBrains Mono', 'Outfit']));
    const navs = await page.locator('.nav-btn').count();
    for (let i = 0; i < navs; i++) { await page.locator('.nav-btn').nth(i).click(); await page.waitForTimeout(150); }
    await app.initAudio();
    await page.waitForTimeout(500);
    expect(foreign, 'Anfragen an fremde Origins').toEqual([]);
    // TF.js, onnxruntime und Firebase werden beim Start nicht geladen
    expect(await page.evaluate(() => [typeof tf, typeof ort, typeof firebase])).toEqual(['undefined', 'undefined', 'undefined']);
  });

  test('MP3-Export laedt lamejs aus assets/vendor mit SRI', async ({ app, page, baseURL }) => {
    await app.load();
    const got = [];
    page.on('request', r => { if (/lame\.min\.js/.test(r.url())) got.push(r.url()); });
    const ok = await page.evaluate(async () => { const l = await loadLamejs(); return typeof l.Mp3Encoder === 'function'; });
    expect(ok).toBe(true);
    expect(got).toEqual([new URL('assets/vendor/lame.min.js', baseURL + '/').href]);
    expect(await page.evaluate(() => document.querySelector('script[src$="lame.min.js"]').integrity)).toMatch(/^sha384-/);
  });

  test('ein Klick ueber delegierte Handler wirkt wie zuvor das Inline-Attribut', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    await page.locator('#bpmSlider').evaluate(el => { el.value = '133'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(await page.evaluate(() => bpm)).toBe(133);
    // Rueckgabe false verhindert die Standardaktion (Link "erledigt" in den Kommentaren, Senderoute entfernen)
    const prevented = await page.evaluate(() => {
      UI_ACTIONS.__probe = function () { return false; };
      const a = document.createElement('a'); a.href = '#probe'; a.setAttribute('data-on-click', '__probe'); document.body.appendChild(a);
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true }); a.dispatchEvent(ev); a.remove(); delete UI_ACTIONS.__probe;
      return ev.defaultPrevented;
    });
    expect(prevented).toBe(true);
  });

  test('XSS-Nutzlasten in Preset-, Pattern-, Sample- und CSV-Import werden als Text dargestellt', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    await page.evaluate(() => { window.__xss = undefined; });

    // Remix-Presets (Import-Datei)
    await page.setInputFiles('#presetsImportFile', { name: 'presets.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify([{ name: PAYLOAD, prompt: PAYLOAD, strategy: 'groove' }])) });
    await expect.poll(() => page.evaluate(() => remixPresets.length)).toBeGreaterThan(0);
    await expect.poll(() => page.locator('#remixPresetsList').textContent()).toContain('<img');

    // Pattern-Import (JSON in die Bibliothek)
    await page.setInputFiles('#importFile', { name: 'pattern.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ name: PAYLOAD, genre: PAYLOAD, bpm: PAYLOAD, created: Date.now(), grid: {} })) });
    await expect.poll(() => page.locator('#patternLibraryList').textContent()).toContain(PAYLOAD_TEXT);

    // Sample-Upload mit Nutzlast im Dateinamen
    await page.setInputFiles('#sampleUploadInput', { name: `${PAYLOAD}.wav`, mimeType: 'audio/wav', buffer: wavSine() });
    await expect.poll(() => page.evaluate(() => sampleLibrary.length), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.evaluate(() => renderSampleLibrary());

    // Analytics-CSV mit Nutzlast in Kopfzeile und Zellen
    await page.setInputFiles('#analyticsCsvInput', { name: 'report.csv', mimeType: 'text/csv',
      buffer: Buffer.from(`Date,Platform,${PAYLOAD.replace(/[",]/g, '')}\n2026-01-01,Spotify,${PAYLOAD.replace(/[",]/g, '')}\n`) });
    await page.waitForTimeout(500);

    await expectInert(page);
    expect(await page.evaluate(() => document.body.textContent.includes('<b class="xss-marker">'))).toBe(true);
  });

  test('XSS-Nutzlasten in gespeicherten Namen und Meldungen aller Listen werden als Text dargestellt', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    const rendered = await page.evaluate(P => {
      window.__xss = undefined;
      const done = [];
      const run = (name, fn) => { try { fn(); done.push(name); } catch (e) { done.push(name + ': ' + e.message); } };
      run('Mix-Snapshots', () => { aiMixing.mixSnapshots.push({ label: P, timestamp: Date.now(), frequencyBands: [] }); updateSnapshotList(); });
      run('Empfehlungen', () => { aiMixing.recommendations = [{ message: P, priority: 'high', type: P }]; updateAIMixingDisplay(true); });
      run('Warteschlange', () => { patternLibrary.push({ id: 'xss', name: P }); patternQueue.push({ id: 'xss', durationBars: P }); updatePatternQueueUI(); });
      run('Remix-Verlauf', () => { remixHistory.unshift({ prompt: P, timestamp: Date.now() }); populateRemixHistory(); });
      run('Remix-Presets', () => { remixPresets.push({ id: P, name: P, prompt: P, strategy: 'x' }); populateRemixPresets(); });
      run('Modulation und Aufnahmen', () => {
        if (!currentPattern) currentPattern = { modulationRack: [], recordings: [] };
        currentPattern.modulationRack = [{ id: P, source: P, target: P, depth: 0.5 }];
        currentPattern.recordings = [{ id: P, name: P, duration: 1 }];
        updateModulationRackUI(); updateRecordingsList();
      });
      run('LFO-Pool', () => { effectsAutomationState.lfoPool.push({ id: P, waveform: P, rateBPM: 1, rateSync: false, amplitude: 0.5 }); updateLFOPoolDisplay(); });
      return done;
    }, PAYLOAD);
    expect(rendered.filter(r => r.includes(':')), 'Render-Funktionen mit Fehler').toEqual([]);
    await expectInert(page);
  });
});
