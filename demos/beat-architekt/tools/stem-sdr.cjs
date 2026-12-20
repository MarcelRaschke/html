#!/usr/bin/env node
// Phase 52: misst die Stem-Trennung der App an eigenen Produktionen mit vorhandenen Einzelspuren (SDR je Stem, Laufzeit).
// Die Dateien bleiben lokal: sie gehen weder ins Repository noch an einen Dienst; die Trennung laeuft im Browser dieses Rechners.
//
//   node tools/stem-sdr.cjs --dir <Ordner> [--backend cpu|webgpu|auto] [--seconds 30] [--start 0] [--json bericht.json]
//                           [--headed] [--chrome <Pfad zu Chrome>] [--other-from-rest]
//
// Ordnerstruktur (je Produktion ein Unterordner, alle Dateien WAV mit 44,1 kHz):
//   <Ordner>/<Titel>/mix.wav  drums.wav  bass.wav  other.wav  vocals.wav
// Fehlt other.wav, kann --other-from-rest den Rest als mix - drums - bass - vocals bilden. Mehr als vier Einzelspuren
// werden vorher zu diesen vier Gruppen zusammengemischt (Drums, Bass, Vocals, alles Uebrige).
// Gemessen wird ein Ausschnitt (--seconds ab --start, Standard 30 s ab Sekunde 0) bei 44,1 kHz.
//
// GPU-Laufzeit: WebGPU braucht einen echten Grafikadapter. Im Headless-Modus fehlt er meist; dann --headed und --chrome
// (Pfad zum installierten Chrome) angeben und --backend webgpu waehlen.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { createRequire } = require('module');

const ROOT = path.resolve(__dirname, '..');
const requireFromTests = createRequire(path.join(ROOT, 'tests', 'package.json'));
const { stemSdr, STEM_SOURCES } = require(path.join(ROOT, 'tests', 'fixtures', 'stem-reference.js'));
const { floatWav, readWav } = require(path.join(ROOT, 'tests', 'fixtures', 'wav-io.js'));
const RATE = 44100;

function parseArgs(argv) {
  const a = { backend: 'auto', seconds: 30, start: 0, headed: false, otherFromRest: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--dir') a.dir = argv[++i];
    else if (k === '--backend') a.backend = argv[++i];
    else if (k === '--seconds') a.seconds = Number(argv[++i]);
    else if (k === '--start') a.start = Number(argv[++i]);
    else if (k === '--json') a.json = argv[++i];
    else if (k === '--chrome') a.chrome = argv[++i];
    else if (k === '--headed') a.headed = true;
    else if (k === '--other-from-rest') a.otherFromRest = true;
    else { console.error(`Unbekannte Option: ${k}`); process.exit(2); }
  }
  if (!a.dir) { console.error('Aufruf: node tools/stem-sdr.cjs --dir <Ordner> [Optionen]; Kopf der Datei beschreibt die Struktur'); process.exit(2); }
  if (!['cpu', 'webgpu', 'auto'].includes(a.backend)) { console.error('--backend: cpu, webgpu oder auto'); process.exit(2); }
  return a;
}

function loadTrack(file, a) {
  const w = readWav(fs.readFileSync(file));
  if (w.sampleRate !== RATE) throw new Error(`${path.basename(file)}: ${w.sampleRate} Hz, erwartet ${RATE} Hz (vorher umwandeln)`);
  const from = Math.round(a.start * RATE), to = from + Math.round(a.seconds * RATE);
  const ch = w.channels.length === 1 ? [w.channels[0], w.channels[0]] : w.channels.slice(0, 2);
  return ch.map(c => c.slice(from, Math.min(to, c.length)));
}

function loadProduction(dir, a) {
  const get = n => { const f = path.join(dir, `${n}.wav`); return fs.existsSync(f) ? loadTrack(f, a) : null; };
  const mix = get('mix');
  if (!mix) throw new Error(`${dir}: mix.wav fehlt`);
  const stems = { drums: get('drums'), bass: get('bass'), other: get('other'), vocals: get('vocals') };
  for (const n of ['drums', 'bass', 'vocals']) if (!stems[n]) throw new Error(`${dir}: ${n}.wav fehlt`);
  if (!stems.other) {
    if (!a.otherFromRest) throw new Error(`${dir}: other.wav fehlt (oder --other-from-rest angeben)`);
    stems.other = mix.map((m, c) => m.map((v, i) => v - stems.drums[c][i] - stems.bass[c][i] - stems.vocals[c][i]));
  }
  const len = Math.min(mix[0].length, ...STEM_SOURCES.map(n => stems[n][0].length));
  if (len < RATE) throw new Error(`${dir}: weniger als 1 s Audio im gewaehlten Ausschnitt`);
  const cut = t => t.map(c => c.subarray(0, len));
  return { mix: cut(mix), stems: Object.fromEntries(STEM_SOURCES.map(n => [n, cut(stems[n])])) };
}

async function startServer() {
  const port = 18000 + Math.floor(Math.random() * 2000);
  const child = spawn(process.execPath, [path.join(ROOT, 'tests', 'serve.js')], { env: { ...process.env, BA_TEST_PORT: String(port) }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    const ok = await new Promise(r => http.get({ host: '127.0.0.1', port, path: '/index.html' }, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false)));
    if (ok) return { port, child };
    await new Promise(r => setTimeout(r, 200));
  }
  child.kill();
  throw new Error('Testserver startet nicht');
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const dirs = fs.readdirSync(a.dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(a.dir, d.name)).sort();
  if (!dirs.length) { console.error(`Keine Unterordner in ${a.dir}`); process.exit(2); }
  if (!fs.existsSync(path.join(ROOT, 'assets', 'models', 'htdemucs-955717e8.onnx'))) {
    console.error('Modell fehlt: node tools/stem-assets.cjs --fetch'); process.exit(2);
  }
  const { chromium } = requireFromTests('@playwright/test');
  const server = await startServer();
  const args = ['--autoplay-policy=no-user-gesture-required'];
  if (a.backend !== 'cpu') args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan');
  const browser = await chromium.launch({ headless: !a.headed, executablePath: a.chrome, args });
  const results = [];
  try {
    for (const dir of dirs) {
      const name = path.basename(dir);
      let prod;
      try { prod = loadProduction(dir, a); } catch (e) { console.error(`uebersprungen: ${e.message}`); continue; }
      const page = await browser.newPage();
      page.on('pageerror', e => console.error(`Seitenfehler: ${e.message}`));
      await page.goto(`http://127.0.0.1:${server.port}/index.html`);
      await page.waitForFunction(() => typeof stemStart === 'function' && !!document.getElementById('stemFile'));
      await page.evaluate(() => { document.getElementById('stemPanel').style.display = 'block'; });
      await page.setInputFiles('#stemFile', { name: `${name}.wav`, mimeType: 'audio/wav', buffer: floatWav(prod.mix, RATE) });
      await page.selectOption('#stemBackend', a.backend);
      process.stdout.write(`${name}: ${(prod.mix[0].length / RATE).toFixed(1)} s, Backend ${a.backend} ... `);
      await page.click('#stemStartBtn');
      // fertig, oder ein Hinweis (kein WebGPU, Modell fehlt) beendet den Lauf ohne Ergebnis
      await page.waitForFunction(() => !stemState.busy && (stemState.stems || /Nicht gestartet|Fehler|nicht installiert|Prüfsumme|Abgebrochen/.test(document.getElementById('stemStatus').textContent)),
        null, { timeout: 0, polling: 1000 });
      const run = await page.evaluate(() => stemState.run);
      if (!run) {
        console.log('kein Ergebnis: ' + await page.locator('#stemStatus').textContent());
        const notice = await page.locator('#stemNoticeText').textContent();
        if (notice) console.log('  ' + notice);
        await page.close();
        continue;
      }
      const est = {};
      for (const n of STEM_SOURCES) {
        est[n] = [];
        for (const c of [0, 1]) {
          const b64 = await page.evaluate(([s, ch]) => {
            const x = stemState.stems[s][ch], u = new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
            let t = ''; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
            return btoa(t);
          }, [n, c]);
          const b = Buffer.from(b64, 'base64');
          est[n].push(new Float32Array(b.buffer, b.byteOffset, b.length / 4));
        }
      }
      const sdr = Object.fromEntries(STEM_SOURCES.map(n => [n, stemSdr(prod.stems[n], est[n])]));
      results.push({ title: name, backend: run.backend, audioSeconds: run.audioSeconds, segments: run.segments, separationSeconds: run.ms / 1000, loadSeconds: run.loadMs / 1000, sdr });
      console.log(`${(run.ms / 1000).toFixed(1)} s (${run.backend === 'webgpu' ? 'WebGPU' : 'CPU/WASM'}); ` + STEM_SOURCES.map(n => `${n} ${sdr[n].toFixed(2)} dB`).join(', '));
      await page.close();
    }
  } finally {
    await browser.close();
    server.child.kill();
  }
  if (results.length) {
    const mean = n => results.reduce((s, r) => s + r.sdr[n], 0) / results.length;
    console.log(`\nMittel ueber ${results.length} Produktion(en): ` + STEM_SOURCES.map(n => `${n} ${mean(n).toFixed(2)} dB`).join(', '));
    const rt = results.reduce((s, r) => s + r.separationSeconds, 0) / results.reduce((s, r) => s + r.audioSeconds, 0);
    console.log(`Laufzeit: ${rt.toFixed(2)} s je Sekunde Audio (${(30 * rt).toFixed(0)} s fuer 30 s Audio)`);
  }
  if (a.json) fs.writeFileSync(a.json, JSON.stringify({ options: { backend: a.backend, seconds: a.seconds, start: a.start }, results }, null, 2));
  process.exit(results.length ? 0 : 1);
}

main().catch(e => { console.error('FEHLER: ' + e.message); process.exit(1); });
