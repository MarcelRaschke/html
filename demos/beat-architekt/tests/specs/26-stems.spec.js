// Phase 52: echte Stem-Trennung (HTDemucs als ONNX-Modell, ONNX Runtime Web, STFT/ISTFT in JavaScript).
// Abnahme:
//  - STFT und ISTFT stimmen mit der numpy-Referenz (deploy/stems/stems_ref.py) und untereinander ueberein.
//  - Ohne nutzbares WebGPU gibt es einen klaren Hinweis und keinen Abruf von Modell oder Runtime; die CPU-Trennung
//    startet nur auf ausdruecklichen Klick.
//  - Fehlendes oder veraendertes Modell (SHA-256) und veraenderte Runtime (SRI) werden nicht ausgefuehrt.
//  - Die synthetische 30-s-Mehrspur (fixtures/stem-reference.js) wird ueber die App-Pipeline getrennt; die SDR je Stem
//    liegt ueber den festen Schwellen. Die Laufzeit wird ausgegeben.
//  - Abbruch funktioniert; exportierte WAV-Dateien und das ZIP tragen die KI-Kennzeichnung.
const { test, expect, injectScript, openTool } = require('../helpers');
const { renderStemReference, stemSdr, STEM_SOURCES } = require('../fixtures/stem-reference');
const { floatWav } = require('../fixtures/wav-io');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const MODEL = path.join(ROOT, 'assets', 'models', 'htdemucs-955717e8.onnx');
const HAS_MODEL = fs.existsSync(MODEL);
// Ohne Modell werden die Tests mit echter Inferenz uebersprungen. In der CI setzt der Workflow STEM_MODEL_REQUIRED nur, wenn das Modell geholt
// und geprueft wurde; dann ist ein fehlendes Modell ein Fehler und kein Grund zum Ueberspringen.
const SKIP_NO_MODEL = !HAS_MODEL && !process.env.STEM_MODEL_REQUIRED;
const AXE = path.join(__dirname, '..', 'node_modules', 'axe-core', 'axe.min.js');
const NOTICE = 'KI-generierter Inhalt — Transparenz gemäss EU AI Act Art. 50';

// Schwellen fuer die SDR (dB) auf der synthetischen Referenz, mit Abstand zu den gemessenen Werten
// (deploy/stems/README.md, Abschnitt Messung). Ein Stem darunter ist ein Befund, keine Schwankung:
// die Pipeline ist deterministisch.
const SDR_MIN = { drums: 20, bass: 12, other: 4, vocals: 3 };

function wavChunks(buf) {
  expect(buf.toString('latin1', 0, 4)).toBe('RIFF');
  expect(buf.toString('latin1', 8, 12)).toBe('WAVE');
  const chunks = {};
  for (let o = 12; o + 8 <= buf.length;) {
    const id = buf.toString('latin1', o, o + 4), size = buf.readUInt32LE(o + 4);
    chunks[id] = buf.subarray(o + 8, o + 8 + size);
    o += 8 + size + (size & 1);
  }
  return chunks;
}

// ZIP (Store) lesen: Namen und Inhalte
function zipEntries(buf) {
  const out = [];
  for (let o = 0; o + 30 <= buf.length && buf.readUInt32LE(o) === 0x04034b50;) {
    const size = buf.readUInt32LE(o + 18), nl = buf.readUInt16LE(o + 26), xl = buf.readUInt16LE(o + 28);
    out.push({ name: buf.toString('utf8', o + 30, o + 30 + nl), data: buf.subarray(o + 30 + nl + xl, o + 30 + nl + xl + size) });
    o += 30 + nl + xl + size;
  }
  return out;
}

const smallWav = () => floatWav([new Float32Array(44100).fill(0.1), new Float32Array(44100).fill(0.1)], 44100);

async function chooseFile(page, name = 'probe.wav', buffer = smallWav()) {
  await page.setInputFiles('#stemFile', { name, mimeType: 'audio/wav', buffer });
}

function watchRequests(page) {
  const seen = [];
  page.on('request', r => { const u = new URL(r.url()); if (/\/assets\/(models|vendor\/onnxruntime-web)/.test(u.pathname)) seen.push(u.pathname); });
  return seen;
}

test.describe('Phase 52: Stem-Trennung', () => {
  test('STFT und ISTFT: numpy-Referenz und Rundlauf', async ({ app }) => {
    const { page } = app;
    await app.load();
    const r = await page.evaluate(() => {
      const SEG = STEM_SEG, F = STEM_BINS, T = STEM_FRAMES;
      const x = new Float32Array(SEG);
      for (let i = 0; i < SEG; i++) x[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / 44100) + 0.25 * Math.sin(2 * Math.PI * 3000 * i / 44100 + 0.3)
        + 0.05 * Math.sin(2 * Math.PI * i * i / (SEG * 37.0));
      stwTables = stwInitTables();
      const re = new Float32Array(F * T), im = new Float32Array(F * T);
      stwSpec(x, re, im);
      const spots = [[10, 5], [40, 100], [41, 2], [280, 7], [2047, 335], [0, 0]].map(([f, t]) => [f, t, re[f * T + t], im[f * T + t]]);
      let max = 0;
      for (let i = 0; i < re.length; i++) max = Math.max(max, Math.hypot(re[i], im[i]));
      // Rundlauf: ISTFT(STFT(x)) ohne Modell (Zeitbereichsanteil Null) gibt x zurueck
      const y = new Float32Array(SEG);
      stwIspec(re, im, new Float32Array(SEG), y);
      // Die Raender weichen ab, wie bei HTDemucs: die ersten und letzten beiden Frames fehlen, die Huellkurve zaehlt sie mit.
      // Das Segmentgewicht (dreieckig, an den Raendern nahe Null) macht das unerheblich; geprueft wird der Innenbereich.
      const edge = 8192;
      let err = 0, peak = 0, edgeErr = 0;
      for (let i = 0; i < SEG; i++) {
        const d = Math.abs(y[i] - x[i]);
        if (i >= edge && i < SEG - edge) err = Math.max(err, d); else edgeErr = Math.max(edgeErr, d);
        peak = Math.max(peak, Math.abs(x[i]));
      }
      return { spots, max, relErr: err / peak, edgeRel: edgeErr / peak };
    });
    // Werte aus deploy/stems/stems_ref.py (numpy, float64) fuer dasselbe Signal
    const want = { '10,5': [0.0008992425528008917, 0.0007308605726476455], '40,100': [-4.674066273493085, -1.0878753907601615],
      '41,2': [2.0606848037641794, -7.636147128221331], '280,7': [0.020481340533322567, 0.9955180240671099],
      '2047,335': [0.0007437799363294029, 0.0005713291327753833], '0,0': [0.7372852050158274, 0] };
    expect(r.max).toBeCloseTo(7.9906, 3);
    for (const [f, t, re, im] of r.spots) {
      const [wr, wi] = want[`${f},${t}`];
      expect(Math.abs(re - wr), `Re f=${f} t=${t}`).toBeLessThan(2e-4);
      expect(Math.abs(im - wi), `Im f=${f} t=${t}`).toBeLessThan(2e-4);
    }
    expect(r.relErr).toBeLessThan(2e-4);
    expect(r.edgeRel, 'Rand weicht ab (erwartet), bleibt aber beschraenkt').toBeLessThan(1);
  });

  test('Schaltflaeche im Werkzeug-Dock, Panel ohne axe-Befunde', async ({ app }) => {
    const { page } = app;
    await app.load();
    await page.waitForFunction(() => window.__a11yReady === true);
    await openTool(page, '#stemToggleBtn');
    await expect(page.locator('#stemPanel')).toBeVisible();
    await expect(page.locator('#stemToggleBtn')).toHaveAttribute('aria-controls', 'stemPanel');
    await expect(page.locator('#stemProgress')).toHaveAttribute('role', 'progressbar');
    await expect(page.locator('#stemStatus')).toHaveAttribute('role', 'status');
    await page.evaluate(() => {
      stemSetNotice('Probe', true);
      stemState.stems = Object.fromEntries(STEM_NAMES.map(n => [n, [new Float32Array(4), new Float32Array(4)]]));
      stemRenderResults();
    });
    await injectScript(page, AXE);
    const violations = await page.evaluate(async () => {
      const res = await window.axe.run({ include: [['#stemPanel']] }, { resultTypes: ['violations'] });
      return res.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target.join(' ')) }));
    });
    expect(violations).toEqual([]);
    await page.evaluate(() => stemClearResults());
    await page.keyboard.press('Escape');
  });

  test('ohne WebGPU: Hinweis, kein Abruf von Modell oder Runtime, CPU nur auf Klick', async ({ app }) => {
    const { page } = app;
    await app.load();
    const seen = watchRequests(page);
    await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
    // Standard-Headless-Chromium: navigator.gpu vorhanden, aber ohne Adapter
    await chooseFile(page);
    await page.click('#stemStartBtn');
    await expect(page.locator('#stemNotice')).toBeVisible();
    await expect(page.locator('#stemNoticeText')).toContainText('Kein nutzbares WebGPU');
    await expect(page.locator('#stemNoticeText')).toContainText('braucht aber lange');
    await expect(page.locator('#stemCpuBtn')).toBeVisible();
    await expect(page.locator('#stemStatus')).toContainText('kein WebGPU');
    expect(seen, 'kein Abruf ohne Klick auf die CPU-Schaltflaeche').toEqual([]);
    expect(await page.evaluate(() => stemState.busy)).toBe(false);
    expect(await page.evaluate(() => stemState.worker)).toBeNull();
  });

  for (const [titel, init, text] of [
    ['navigator.gpu fehlt', () => Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true }), 'navigator.gpu fehlt'],
    ['Software-Adapter (SwiftShader)', () => Object.defineProperty(navigator, 'gpu', { configurable: true, value: {
      requestAdapter: async () => ({ isFallbackAdapter: false, info: { vendor: 'google', architecture: 'swiftshader', description: '' } }) } }), 'Software-Adapter'],
    ['Fallback-Adapter', () => Object.defineProperty(navigator, 'gpu', { configurable: true, value: {
      requestAdapter: async () => ({ isFallbackAdapter: true, info: {} }) } }), 'Software-Adapter']
  ]) {
    test(`WebGPU nicht nutzbar: ${titel}`, async ({ app }) => {
      const { page } = app;
      await app.load(init);
      const seen = watchRequests(page);
      await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
      await chooseFile(page);
      await page.click('#stemStartBtn');
      await expect(page.locator('#stemNoticeText')).toContainText(text);
      await expect(page.locator('#stemCpuBtn')).toBeVisible();
      expect(seen).toEqual([]);
      // ausdrueckliche Wahl WebGPU ohne Adapter bleibt ebenfalls stehen
      await page.selectOption('#stemBackend', 'webgpu');
      await page.click('#stemStartBtn');
      await expect(page.locator('#stemNoticeText')).toContainText(text);
      expect(seen).toEqual([]);
    });
  }

  test('nutzbarer Adapter, aber Modell nicht installiert: Installationshinweis, Runtime wird nicht geladen', async ({ app }) => {
    const { page } = app;
    await app.load(() => Object.defineProperty(navigator, 'gpu', { configurable: true, value: {
      requestAdapter: async () => ({ isFallbackAdapter: false, info: { vendor: 'nvidia', architecture: 'ada', description: '' } }) } }));
    const seen = watchRequests(page);
    app.allowErrors(/status of 404/); // die simulierte Antwort erscheint als Konsolenmeldung des Browsers
    await page.route('**/assets/models/*.onnx', r => r.fulfill({ status: 404, body: 'nicht da' }));
    await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
    await chooseFile(page);
    await page.click('#stemStartBtn');
    await expect(page.locator('#stemStatus')).toContainText('nicht installiert');
    await expect(page.locator('#stemStatus')).toContainText('stem-assets.cjs --fetch');
    expect(seen.filter(u => u.includes('onnxruntime-web')), 'Runtime erst nach dem Modell').toEqual([]);
    expect(await page.evaluate(() => stemState.worker)).toBeNull();
    expect(await page.evaluate(() => stemState.busy)).toBe(false);
  });

  test('veraendertes Modell wird abgelehnt und nicht ausgefuehrt', async ({ app }) => {
    test.skip(SKIP_NO_MODEL, 'Modell nicht installiert (node tools/stem-assets.cjs --fetch)');
    const { page } = app;
    // Ein Bit in der Mitte des echten Modells kippen; in der Seite, damit keine 90 MB durch das Test-Protokoll muessen
    await app.load(() => {
      const f = window.fetch;
      window.fetch = async function (u, o) {
        const res = await f.call(this, u, o);
        if (!/htdemucs-955717e8\.onnx/.test(String(u))) return res;
        const b = new Uint8Array(await res.arrayBuffer());
        b[b.length >> 1] ^= 1;
        return new Response(b, { status: 200 });
      };
    });
    const seen = watchRequests(page);
    await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
    await chooseFile(page);
    await page.selectOption('#stemBackend', 'cpu');
    await page.click('#stemStartBtn');
    await expect(page.locator('#stemStatus')).toContainText('Prüfsumme', { timeout: 60_000 });
    expect(await page.evaluate(() => stemEl('stemStatus').dataset.kind)).toBe('error');
    expect(seen.filter(u => u.includes('onnxruntime-web')), 'Runtime wird nicht geladen').toEqual([]);
    expect(await page.evaluate(() => stemState.worker)).toBeNull();
    expect(await page.evaluate(() => stemState.busy)).toBe(false);
  });

  test('veraenderte ONNX-Runtime wird abgelehnt (SRI) und nicht ausgefuehrt', async ({ app }) => {
    test.skip(SKIP_NO_MODEL, 'Modell nicht installiert (node tools/stem-assets.cjs --fetch)');
    const { page } = app;
    await app.load();
    const js = Buffer.from(fs.readFileSync(path.join(ROOT, 'assets', 'vendor', 'onnxruntime-web-1.31.1', 'ort.webgpu.min.js')));
    js[100] ^= 1;
    await page.route('**/ort.webgpu.min.js', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: js }));
    await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
    await chooseFile(page);
    await page.selectOption('#stemBackend', 'cpu');
    await page.click('#stemStartBtn');
    await expect(page.locator('#stemStatus')).toContainText('Prüfsumme', { timeout: 60_000 });
    expect(await page.evaluate(() => stemState.worker)).toBeNull();
    expect(await page.evaluate(() => stemState.stems)).toBeNull();
  });

  test('Abbruch waehrend der Trennung beendet den Worker und verwirft das Ergebnis', async ({ app }) => {
    test.skip(SKIP_NO_MODEL, 'Modell nicht installiert (node tools/stem-assets.cjs --fetch)');
    test.setTimeout(300_000);
    const { page } = app;
    await app.load();
    const ref = renderStemReference({ seconds: 12 });
    await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
    await chooseFile(page, 'abbruch.wav', floatWav(ref.mix, ref.sampleRate));
    await page.selectOption('#stemBackend', 'cpu');
    await page.click('#stemStartBtn');
    await expect(page.locator('#stemAbortBtn')).toBeEnabled();
    await expect(page.locator('#stemStartBtn')).toBeDisabled();
    await expect(page.locator('#stemStatus')).toContainText('Trennung läuft', { timeout: 120_000 });
    await page.click('#stemAbortBtn');
    await expect(page.locator('#stemStatus')).toContainText('Abgebrochen');
    await expect(page.locator('#stemStartBtn')).toBeEnabled();
    await expect(page.locator('#stemAbortBtn')).toBeDisabled();
    expect(await page.evaluate(() => ({ worker: stemState.worker, stems: stemState.stems, busy: stemState.busy }))).toEqual({ worker: null, stems: null, busy: false });
    await expect(page.locator('#stemResults')).toBeHidden();
  });

  test('synthetische Mehrspur: SDR je Stem, Fortschritt, Wiedergabe, Export mit KI-Kennzeichnung', async ({ app }, testInfo) => {
    test.skip(SKIP_NO_MODEL, 'Modell nicht installiert (node tools/stem-assets.cjs --fetch)');
    test.setTimeout(900_000);
    const { page } = app;
    await app.load();
    const ref = renderStemReference({ seconds: 30 });
    const progress = [];
    await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
    await chooseFile(page, 'Referenz Mehrspur.wav', floatWav(ref.mix, ref.sampleRate));
    await page.selectOption('#stemBackend', 'cpu');
    await page.click('#stemStartBtn');
    const poll = setInterval(() => page.locator('#stemProgress').getAttribute('aria-valuenow').then(v => progress.push(Number(v))).catch(() => {}), 2000);
    await expect(page.locator('#stemStatus')).toContainText('Fertig:', { timeout: 840_000 });
    clearInterval(poll);

    const run = await page.evaluate(() => stemState.run);
    expect(run.backend).toBe('wasm');
    expect(run.length).toBe(ref.mix[0].length);
    expect(run.segments).toBe(6);
    await expect(page.locator('#stemProgress')).toHaveAttribute('aria-valuenow', '100');
    expect(progress.some(p => p > 0 && p < 100), 'Fortschritt war zwischendurch sichtbar').toBe(true);
    await expect(page.locator('#stemResults')).toBeVisible();
    await expect(page.locator('#stemResultList [data-stem-play]')).toHaveCount(4);

    // Stems aus der Seite holen (Float32, base64 je Stem und Kanal) und in Node gegen die Referenz messen
    const est = {};
    for (const name of STEM_SOURCES) {
      est[name] = [];
      for (const c of [0, 1]) {
        const b64 = await page.evaluate(([n, ch]) => {
          const a = stemState.stems[n][ch], u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
          let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
          return btoa(s);
        }, [name, c]);
        const buf = Buffer.from(b64, 'base64');
        est[name].push(new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4));
      }
    }
    const sdr = {};
    for (const name of STEM_SOURCES) sdr[name] = stemSdr(ref.stems[name], est[name]);
    const line = `Stem-Trennung ${run.audioSeconds.toFixed(0)} s Audio, ${run.segments} Segmente, CPU/WASM: ${(run.ms / 1000).toFixed(1)} s (Laden ${(run.loadMs / 1000).toFixed(1)} s); SDR ` +
      STEM_SOURCES.map(n => `${n} ${sdr[n].toFixed(2)} dB`).join(', ');
    console.log(line);
    testInfo.annotations.push({ type: 'Messung', description: line });
    await testInfo.attach('stem-messung.json', { body: JSON.stringify({ run, sdr, thresholds: SDR_MIN }, null, 2), contentType: 'application/json' });
    for (const name of STEM_SOURCES) expect(sdr[name], `SDR ${name}`).toBeGreaterThanOrEqual(SDR_MIN[name]);

    // Wiedergabe: ein Stem nach dem anderen, zweiter Klick stoppt
    await page.click('[data-stem-play="drums"]');
    await expect(page.locator('[data-stem-play="drums"]')).toHaveAttribute('aria-pressed', 'true');
    await page.click('[data-stem-play="bass"]');
    await expect(page.locator('[data-stem-play="drums"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-stem-play="bass"]')).toHaveAttribute('aria-pressed', 'true');
    await page.click('[data-stem-play="bass"]');
    await expect(page.locator('[data-stem-play="bass"]')).toHaveAttribute('aria-pressed', 'false');

    // Export eines Stems: 24 Bit, Stereo, KI-Kennzeichnung in INFO, aipv und iXML
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#stemResultList button[aria-label="Vocals als WAV speichern"]')]);
    expect(dl.suggestedFilename()).toBe('Referenz_Mehrspur-vocals.wav');
    const wav = fs.readFileSync(await dl.path());
    const ch = wavChunks(wav);
    expect(ch['fmt '].readUInt16LE(2)).toBe(2);
    expect(ch['fmt '].readUInt32LE(4)).toBe(44100);
    expect(ch['fmt '].readUInt16LE(14)).toBe(24);
    expect(ch.data.length).toBe(ref.mix[0].length * 2 * 3);
    const info = ch.LIST.toString('utf8');
    expect(info).toContain('Referenz Mehrspur - Vocals');
    expect(info).toContain(NOTICE);
    const aipv = JSON.parse(ch.aipv.toString('utf8'));
    expect(aipv).toMatchObject({ aiGenerated: true, notice: NOTICE, systems: ['stems'], method: 'htdemucs-onnx-v1', scope: 'Stem-Trennung' });
    expect(aipv.model).toContain('955717e8');
    const ixml = ch.iXML.toString('utf8');
    expect(ixml).toContain('AI_GENERATED=true');
    expect(ixml).toContain('htdemucs-onnx-v1');
    // keine fremden Release-Metadaten (Kuenstler, ISRC) in Stems einer Quelldatei
    expect(info).not.toMatch(/ISRC|IART/);

    // Alle Stems als ZIP: vier WAV-Dateien mit derselben Kennzeichnung
    const [zdl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Alle Stems als ZIP")')]);
    expect(zdl.suggestedFilename()).toBe('Referenz_Mehrspur-stems.zip');
    const entries = zipEntries(fs.readFileSync(await zdl.path()));
    expect(entries.map(e => e.name)).toEqual(['drums', 'bass', 'other', 'vocals'].map(n => `Referenz_Mehrspur-${n}.wav`));
    for (const e of entries) {
      expect(e.data.toString('latin1', 0, 4)).toBe('RIFF');
      expect(wavChunks(e.data).iXML.toString('utf8')).toContain('AI_GENERATED=true');
    }

    // verwerfen gibt den Speicher frei
    await page.click('button:has-text("Ergebnis verwerfen")');
    await expect(page.locator('#stemResults')).toBeHidden();
    expect(await page.evaluate(() => stemState.stems)).toBeNull();
  });
});
