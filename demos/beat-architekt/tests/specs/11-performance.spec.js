// Phase 40: Echte Performance-Messung. Audio-Last aus der Renderzeit je Quantum im Audio-Thread,
// Dropout-Zaehler, Long Tasks des Haupt-Threads getrennt davon.
const { test, expect, openTool } = require('../helpers');
const fs = require('fs');
const path = require('path');

const INDEX = path.join(__dirname, '..', '..', 'index.html');

// Nur fuer den Test: Worklet mit einstellbarer Rechenlast je Quantum und einmaligem Haenger
const LOAD_GEN = `class LoadGen extends AudioWorkletProcessor {
  constructor() { super(); this.work = 0; this.port.onmessage = e => { this.work = e.data.work || 0; if (e.data.stallMs) { const t = Date.now(); while (Date.now() - t < e.data.stallMs); } }; }
  process(i, o) { let x = 0; for (let k = 0; k < this.work; k++) x += Math.sin(k * 0.001); o[0][0][0] = x * 1e-12; return true; }
} registerProcessor('test-load-gen', LoadGen);`;

async function startProbe(app, page) {
  await app.load();
  await app.initAudio();
  await page.evaluate(async src => {
    await audioCtx.resume();
    const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
    await audioCtx.audioWorklet.addModule(url);
    window.__gen = new AudioWorkletNode(audioCtx, 'test-load-gen');
    window.__gen.connect(audioCtx.destination);
  }, LOAD_GEN);
  await page.waitForFunction(() => { updatePerformanceMetrics(); return audioLoadState.status === 'aktiv' && audioLoadState.reports.length >= 4; }, null, { timeout: 15000 });
}

// Mittlere Audio-Last ueber frische Berichte (Gewichtung nach Messwerten wie in der App)
async function measureLoad(page, work, ms = 2000) {
  return page.evaluate(async ({ work, ms }) => {
    window.__gen.port.postMessage({ work });
    await new Promise(r => setTimeout(r, 600));
    const t0 = performance.now();
    await new Promise(r => setTimeout(r, ms));
    const rs = audioLoadState.reports.filter(r => r.t > t0 && r.renderMs != null);
    const n = rs.reduce((s, r) => s + r.samples, 0);
    const renderMs = rs.reduce((s, r) => s + r.renderMs * r.samples, 0) / n;
    return { renderMs, loadPct: renderMs / audioLoadState.quantumMs * 100, reports: rs.length };
  }, { work, ms });
}

test.describe('Performance-Messung (Phase 40)', () => {
  test('eine einzige updatePerformanceMetrics, keine Bildraten-CPU, kein WebGL-Kontext je Aktualisierung', async ({ app, page }) => {
    const src = fs.readFileSync(INDEX, 'utf8');
    expect(src.match(/function updatePerformanceMetrics\s*\(/g)).toHaveLength(1);
    const sec = src.slice(src.indexOf('// === PHASE 31 / 40'), src.indexOf('// === PHASE 32 / 39'));
    expect(sec).not.toMatch(/16\.67|frameTime|Math\.random/);
    await app.load(() => {
      window.__glContexts = 0;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, ...a) { if (/webgl/.test(t)) window.__glContexts++; return orig.call(this, t, ...a); };
    });
    await openTool(page, '#phase31PerformanceToggleBtn');
    await expect(page.locator('#phase31PerformancePanel')).toBeVisible();
    await expect(page.locator('#audioLoadStatus')).toHaveText('startet mit dem ersten Play');
    await expect(page.locator('#cpuUsageDisplay')).toHaveText('–');
    await page.waitForTimeout(2200);
    expect(await page.evaluate(() => window.__glContexts)).toBeLessThanOrEqual(1);
  });

  test('kuenstliche Last im Worklet erhoeht die Audio-Last nachvollziehbar', async ({ app, page }) => {
    await startProbe(app, page);
    const idle = await measureLoad(page, 0);
    const mid = await measureLoad(page, 20000);
    const high = await measureLoad(page, 60000);
    // Kosten derselben Schleife im Haupt-Thread als Referenz (gleiche JS-Engine)
    const ref = await page.evaluate(() => {
      const run = n => { let x = 0; for (let k = 0; k < n; k++) x += Math.sin(k * 0.001); return x; };
      run(60000); const t0 = performance.now(); for (let i = 0; i < 50; i++) run(60000); return (performance.now() - t0) / 50;
    });
    const added = high.renderMs - idle.renderMs;
    console.log(`Audio-Last: leer ${idle.loadPct.toFixed(1)} %, 20k ${mid.loadPct.toFixed(1)} %, 60k ${high.loadPct.toFixed(1)} %; ` +
      `zusaetzlich ${added.toFixed(3)} ms je Quantum, Referenz Haupt-Thread ${ref.toFixed(3)} ms`);
    expect(idle.reports).toBeGreaterThanOrEqual(5);
    // Ohne Last fast leer: Pausen zwischen Geraete-Callbacks duerfen nicht als Renderzeit zaehlen
    expect(idle.loadPct).toBeLessThan(20);
    expect(mid.loadPct).toBeGreaterThan(idle.loadPct);
    expect(high.loadPct).toBeGreaterThan(mid.loadPct);
    // Der Anstieg in Prozent haengt von der CPU des Runners ab (dieselbe Schleife kostete in CI 0,86 bis 1,47 ms).
    // Erwartet wird daher ein Anstieg relativ zur Referenz im Haupt-Thread, gemessen am Budget je Quantum.
    const { quantumMs, sampleRate } = await page.evaluate(() => ({ quantumMs: audioLoadState.quantumMs, sampleRate: audioCtx.sampleRate }));
    expect(quantumMs).toBeCloseTo(128 / sampleRate * 1000, 6);
    const expectedPct = ref / quantumMs * 100;
    expect(high.loadPct - idle.loadPct).toBeGreaterThan(0.4 * expectedPct);
    expect(added / ref).toBeGreaterThan(0.4);
    expect(added / ref).toBeLessThan(2.5);
    // Anzeige im Panel folgt dem Messwert
    await openTool(page, '#phase31PerformanceToggleBtn');
    await page.waitForTimeout(1200);
    const shown = await page.evaluate(() => ({ text: document.getElementById('cpuUsageDisplay').textContent, status: document.getElementById('audioLoadStatus').textContent,
      value: performanceState.metrics.audioLoad.value, legacy: performanceMetrics.cpuUsage }));
    expect(shown.text).toMatch(/^\d+\.\d%$/);
    expect(Math.abs(parseFloat(shown.text) - high.loadPct)).toBeLessThan(15);
    expect(shown.status).toMatch(/von \d+\.\d\d ms je Quantum/);
    expect(shown.legacy).toBe(Math.round(shown.value));
  });

  test('UI-Last aendert die Audio-Last nicht, erscheint aber als Long Task', async ({ app, page }) => {
    await startProbe(app, page);
    const idle = await measureLoad(page, 0, 2500);
    const busy = await page.evaluate(async () => {
      const t0 = performance.now(), before = longTaskStats().count;
      for (let i = 0; i < 8; i++) { const t = performance.now(); while (performance.now() - t < 200); await new Promise(r => setTimeout(r, 30)); }
      await new Promise(r => setTimeout(r, 800));
      const rs = audioLoadState.reports.filter(r => r.t > t0 && r.renderMs != null);
      const n = rs.reduce((s, r) => s + r.samples, 0);
      const renderMs = rs.reduce((s, r) => s + r.renderMs * r.samples, 0) / n;
      updatePerformanceMetrics(); const shown = performanceState.metrics.audioLoad.value;
      return { loadPct: renderMs / audioLoadState.quantumMs * 100, shown, reports: rs.length, longTasks: longTaskStats().count - before, dropouts: audioLoadState.dropouts };
    });
    console.log(`Audio-Last leer ${idle.loadPct.toFixed(2)} %, waehrend UI-Last ${busy.loadPct.toFixed(2)} %, Long Tasks +${busy.longTasks}`);
    expect(busy.reports).toBeGreaterThanOrEqual(4);
    expect(idle.loadPct).toBeLessThan(20);
    // Toleranz 10 Prozentpunkte: das Grundrauschen der Messung liegt je nach Lauf bei 0 bis 10 %,
    // eine Messung ueber die Bildrate (wie vor Phase 40) laege bei rund 100 %
    expect(Math.abs(busy.loadPct - idle.loadPct)).toBeLessThan(10);
    // angezeigter Wert (Mittel der letzten Fenster) bleibt ebenfalls beim Leerlauf
    expect(Math.abs(busy.shown - idle.loadPct)).toBeLessThan(10);
    expect(busy.longTasks).toBeGreaterThanOrEqual(6);
    // Dropouts werden hier nicht geprueft: auf Rechnern mit wenigen Kernen kann eine Haupt-Thread-Schleife den
    // Audio-Thread tatsaechlich verdraengen; die Messung meldet das dann zu Recht
    await openTool(page, '#phase31PerformanceToggleBtn');
    await page.waitForTimeout(700);
    await expect(page.locator('#longTaskDisplay')).toHaveText(/^\d+ \(\d+ ms, max \d+\)$/);
  });

  test('ein Haenger im Audio-Thread zaehlt als Dropout, Zuruecksetzen leert den Zaehler', async ({ app, page }) => {
    await startProbe(app, page);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => audioLoadState.dropouts)).toBe(0);
    await page.evaluate(() => window.__gen.port.postMessage({ work: 0, stallMs: 150 }));
    await page.waitForFunction(() => audioLoadState.dropouts >= 1, null, { timeout: 5000 });
    // derselbe Haenger darf nicht ein zweites Mal gezaehlt werden, wenn die naechsten Messfenster eintreffen
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => ({ dropouts: audioLoadState.dropouts, lostMs: audioLoadState.lostMs }));
    expect(r.dropouts).toBe(1);
    expect(r.lostMs).toBeGreaterThan(100);
    expect(r.lostMs).toBeLessThan(400);
    await openTool(page, '#phase31PerformanceToggleBtn');
    await page.waitForTimeout(700);
    await expect(page.locator('#dropoutDisplay')).toHaveText(/^1 \(\d+ ms\)$/);
    await page.click('button:has-text("Zaehler zuruecksetzen")');
    await page.waitForTimeout(700);
    await expect(page.locator('#dropoutDisplay')).toHaveText('0');
  });

  test('Sondenlogik mit simulierter Uhr: Renderzeit, Grenzen des Schaetzers, ein Haenger genau ein Dropout', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(() => {
      // Prozessor-Quelltext der App mit simulierter Wanduhr (ms-genau wie Date.now) und Audio-Uhr ausfuehren.
      // Geraetemodell: Callback alle "buffer" Frames; Chromium rendert so viele Quanten, bis der FIFO reicht.
      const env = { t: 0, frame: 0 };
      const run = ({ sr = 48000, buffer = 512, renderMs, seconds, warmup = 2, stallAt = -1, stallMs = 0, offset = 0 }) => {
        let Cls = null;
        class Base { constructor() { this.port = { postMessage: m => this.port.msgs.push(m), msgs: [] }; } }
        const src = AUDIO_LOAD_PROBE_WORKLET.replace(/Date\.now\(\)/g, 'Math.floor(env.t)').replace(/currentFrame/g, 'env.frame');
        new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'env', src)(Base, (n, c) => { Cls = c; }, sr, env);
        const p = new Cls({ processorOptions: {} }), period = buffer / sr * 1000, warm = Math.round(warmup * 1000 / period);
        const total = warm + Math.round(seconds * 1000 / period);
        env.frame = 0; let fifo = 0;
        for (let c = 0; c < total; c++) {
          // Phase gegenueber dem ms-Raster gleichmaessig verteilt (goldener Schnitt), wie bei einer echten Uhr
          const start = 1000 + offset + c * period + ((c * 0.6180339887) % 1) * 0.999 + (stallAt >= 0 && c >= stallAt ? stallMs : 0);
          let j = 0;
          while (fifo < buffer) { j++; env.t = start + j * (c < warm ? 0.1 : renderMs); p.process(); env.frame += 128; fifo += 128; }
          fifo -= buffer;
        }
        const m = p.port.msgs, from = 1000 + offset + warm * period + 600;
        const valid = m.filter(x => x.renderMs != null && x.t > from), n = valid.reduce((s, x) => s + x.samples, 0);
        return { renderMs: n ? valid.reduce((s, x) => s + x.renderMs * x.samples, 0) / n : null, q: 128 / sr * 1000, dropouts: m.at(-1).dropouts, lostMs: m.at(-1).lostMs };
      };
      return {
        k4low: run({ renderMs: 0.3, seconds: 10 }),
        k4mid: run({ renderMs: 1.2, seconds: 10 }),
        fifo441: run({ sr: 44100, buffer: 441, renderMs: 0.8, seconds: 10 }),
        fifo441mid: run({ sr: 44100, buffer: 441, renderMs: 1.6, seconds: 10 }),
        k8: run({ renderMs: 0.8, seconds: 10, buffer: 1024 }),
        k4high: run({ renderMs: 2.4, seconds: 10 }),
        k2high: run({ renderMs: 2.0, seconds: 10, buffer: 256 }),
        k1: run({ renderMs: 0.5, seconds: 4, buffer: 128 }),
        stalls: [0, 3, 7, 11, 17, 23].map(off => run({ renderMs: 0.3, seconds: 6, stallAt: 500, stallMs: 150, offset: off }))
      };
    });
    // genau bei geringer Last, auch bei wechselnder Zahl Quanten je Callback (441-Frame-Puffer)
    for (const [k, want] of [['k4low', 0.3], ['fifo441', 0.8], ['k8', 0.8]])
      expect(Math.abs(r[k].renderMs - want), k).toBeLessThan(0.08);
    // mittlere Last: hoechstens leicht zu hoch, nie zu niedrig
    for (const [k, want] of [['k4mid', 1.2], ['fifo441mid', 1.6]]) {
      expect(r[k].renderMs, k).toBeGreaterThan(want - 0.08);
      expect(r[k].renderMs, k).toBeLessThan(want + 0.15);
    }
    // bei hoher Last ueberschaetzt der Schaetzer (Richtung 100 %), er unterschaetzt nicht
    for (const [k, want] of [['k4high', 2.4], ['k2high', 2.0]]) {
      expect(r[k].renderMs, k).toBeGreaterThan(want - 0.08);
      expect(r[k].renderMs, k).toBeLessThanOrEqual(r[k].q + 0.08);
    }
    // ein Quantum je Callback: keine Zahl statt einer falschen
    expect(r.k1.renderMs).toBeNull();
    for (const s of r.stalls) {
      expect(s.dropouts).toBe(1);
      expect(Math.abs(s.lostMs - 150)).toBeLessThan(10);
    }
  });
});
