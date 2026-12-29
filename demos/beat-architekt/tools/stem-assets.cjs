#!/usr/bin/env node
// Phase 52: Dateien der Stem-Trennung. Beide Gruppen liegen nicht im Git-Verlauf (zu gross), sondern werden geholt und geprueft.
//   node tools/stem-assets.cjs --fetch [--from datei.onnx]   Modell aus dem GitHub-Release holen (oder aus einer lokalen Datei
//                                                            uebernehmen), SHA-256 pruefen, nach assets/models/ legen;
//                                                            ONNX-Runtime-Dateien aus deploy/stems/node_modules kopieren;
//                                                            Exit 3, wenn das Release-Asset nicht existiert (HTTP 404), Exit 1 bei jedem anderen Fehler
//   node tools/stem-assets.cjs --write                       traegt SRI der ONNX-Runtime-Dateien in index.html ein (nach einem Versionssprung)
//   node tools/stem-assets.cjs --print-model-sha             gibt die erwartete SHA-256 des Modells aus (Schluessel fuer den CI-Cache)
//   node tools/stem-assets.cjs --check [--require-model]     Exit 1, wenn Dateien fehlen oder von den Werten in index.html abweichen;
//                                                            ohne --require-model gilt ein fehlendes Modell nur als Hinweis
// Die erwarteten Werte stehen ausschliesslich in index.html (STEM_MODEL, STEM_ORT_FILES, STEM_ORT_VERSION).
'use strict';
const EXIT_NOT_PUBLISHED = 3; // --fetch: Release-Asset existiert nicht (HTTP 404)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const INDEX = path.join(ROOT, 'index.html');
const PKG = path.join(ROOT, 'deploy', 'stems', 'package.json');
const NPM_DIST = path.join(ROOT, 'deploy', 'stems', 'node_modules', 'onnxruntime-web', 'dist');
const ORT_FILES = { js: 'ort.webgpu.min.js', mjs: 'ort-wasm-simd-threaded.asyncify.mjs', wasm: 'ort-wasm-simd-threaded.asyncify.wasm' };

const sri = buf => 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

function readExpected(html) {
  const pick = (re, what) => { const m = html.match(re); if (!m) throw new Error(`${what} nicht in index.html gefunden`); return m; };
  const model = {
    src: pick(/const STEM_MODEL = Object\.freeze\(\{[^}]*?src: '([^']+)'/, 'STEM_MODEL.src')[1],
    sha256: pick(/const STEM_MODEL = Object\.freeze\(\{[^}]*?sha256: '([0-9a-f]{64})'/, 'STEM_MODEL.sha256')[1],
    bytes: Number(pick(/const STEM_MODEL = Object\.freeze\(\{[^}]*?bytes: (\d+)/, 'STEM_MODEL.bytes')[1]),
    url: pick(/const STEM_MODEL = Object\.freeze\(\{[^}]*?url: '([^']+)'/, 'STEM_MODEL.url')[1]
  };
  const version = pick(/const STEM_ORT_VERSION = '([^']+)';/, 'STEM_ORT_VERSION')[1];
  const ort = {};
  for (const k of Object.keys(ORT_FILES)) {
    const m = html.match(new RegExp(`${k}: \\{ src: '([^']+)', integrity: '(sha384-[^']+)' \\}`));
    if (!m) throw new Error(`STEM_ORT_FILES.${k} nicht in index.html gefunden`);
    ort[k] = { src: m[1], integrity: m[2] };
  }
  return { model, version, ort };
}

async function download(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) { const e = new Error(`${url}: HTTP ${res.status}`); e.status = res.status; throw e; }
  return Buffer.from(await res.arrayBuffer());
}

function copyOrt(exp, problems) {
  const pkgVersion = JSON.parse(fs.readFileSync(PKG, 'utf8')).devDependencies['onnxruntime-web'];
  if (pkgVersion !== exp.version) problems.push(`deploy/stems/package.json nennt onnxruntime-web ${pkgVersion}, index.html ${exp.version}`);
  if (!fs.existsSync(NPM_DIST)) { problems.push(`npm-Paket fehlt: ${path.relative(ROOT, NPM_DIST)} (cd deploy/stems && npm ci)`); return false; }
  for (const [k, name] of Object.entries(ORT_FILES)) {
    const target = path.join(ROOT, exp.ort[k].src);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(NPM_DIST, name), target);
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.find(a => /^--(fetch|write|check|print-model-sha)$/.test(a));
  if (!mode) { console.error('Aufruf: --fetch [--from datei] | --write | --check [--require-model] | --print-model-sha'); process.exit(2); }
  const html = fs.readFileSync(INDEX, 'utf8');
  const exp = readExpected(html);
  const problems = [];

  if (mode === '--print-model-sha') { console.log(exp.model.sha256); return; }

  if (mode === '--write') {
    if (!fs.existsSync(NPM_DIST)) { console.error(`npm-Paket fehlt: ${NPM_DIST} (cd deploy/stems && npm ci)`); process.exit(2); }
    const installed = JSON.parse(fs.readFileSync(path.join(NPM_DIST, '..', 'package.json'), 'utf8')).version;
    const pkgVersion = JSON.parse(fs.readFileSync(PKG, 'utf8')).devDependencies['onnxruntime-web'];
    if (installed !== pkgVersion) { console.error(`installiert ${installed}, erwartet ${pkgVersion}`); process.exit(2); }
    let out = html.replace(/const STEM_ORT_VERSION = '[^']+';/, `const STEM_ORT_VERSION = '${pkgVersion}';`);
    for (const [k, name] of Object.entries(ORT_FILES)) {
      const src = `assets/vendor/onnxruntime-web-${pkgVersion}/${name}`;
      const target = path.join(ROOT, src);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(NPM_DIST, name), target);
      out = out.replace(new RegExp(`${k}: \\{ src: '[^']+', integrity: 'sha384-[^']+' \\}`), `${k}: { src: '${src}', integrity: '${sri(fs.readFileSync(target))}' }`);
    }
    fs.writeFileSync(INDEX, out);
    console.log(`ONNX Runtime ${pkgVersion}: 3 Dateien kopiert, SRI in index.html eingetragen`);
    return;
  }

  if (mode === '--fetch') {
    const from = args.includes('--from') ? args[args.indexOf('--from') + 1] : null;
    const target = path.join(ROOT, exp.model.src);
    let buf;
    if (from) buf = fs.readFileSync(path.resolve(from));
    else if (fs.existsSync(target) && sha256(fs.readFileSync(target)) === exp.model.sha256) { console.log(`Modell vorhanden und geprueft: ${exp.model.src}`); buf = null; }
    else {
      console.log(`Lade ${exp.model.url}`);
      try { buf = await download(exp.model.url); }
      catch (e) {
        // 404: das Release-Asset ist (noch) nicht veroeffentlicht. Eigener Exit-Code, damit die CI die Stem-Tests ueberspringen kann;
        // jeder andere Fehler (Netz, 5xx) und jede Abweichung der Pruefsumme bleibt ein harter Fehler.
        if (e.status === 404) { console.error(`NICHT VEROEFFENTLICHT: ${e.message}`); process.exit(EXIT_NOT_PUBLISHED); }
        throw e;
      }
    }
    if (buf) {
      if (buf.length !== exp.model.bytes) problems.push(`Modell hat ${buf.length} Bytes, erwartet ${exp.model.bytes}`);
      else if (sha256(buf) !== exp.model.sha256) problems.push(`Modell-SHA-256 ${sha256(buf)} statt ${exp.model.sha256}`);
      if (!problems.length) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, buf);
        console.log(`Modell geprueft und abgelegt: ${exp.model.src} (${buf.length} Bytes)`);
      }
    }
    if (!problems.length && copyOrt(exp, problems)) console.log(`ONNX Runtime ${exp.version}: 3 Dateien nach assets/vendor/`);
  } else {
    // --check
    const modelFile = path.join(ROOT, exp.model.src);
    if (fs.existsSync(modelFile)) {
      const buf = fs.readFileSync(modelFile);
      if (buf.length !== exp.model.bytes) problems.push(`Modell hat ${buf.length} Bytes, erwartet ${exp.model.bytes}`);
      else if (sha256(buf) !== exp.model.sha256) problems.push(`Modell-SHA-256 passt nicht: ${exp.model.src}`);
    } else if (args.includes('--require-model')) problems.push(`Modell fehlt: ${exp.model.src} (node tools/stem-assets.cjs --fetch)`);
    else console.log(`Hinweis: ${exp.model.src} fehlt (node tools/stem-assets.cjs --fetch); die App zeigt dann den Installationshinweis`);
    for (const [k, name] of Object.entries(ORT_FILES)) {
      const e = exp.ort[k];
      if (!e.src.startsWith(`assets/vendor/onnxruntime-web-${exp.version}/`) || path.basename(e.src) !== name) problems.push(`STEM_ORT_FILES.${k} passt nicht zu Version ${exp.version}: ${e.src}`);
      const file = path.join(ROOT, e.src);
      if (!fs.existsSync(file)) { problems.push(`fehlt: ${e.src} (node tools/stem-assets.cjs --fetch)`); continue; }
      const buf = fs.readFileSync(file);
      if (sri(buf) !== e.integrity) problems.push(`SRI passt nicht: ${e.src}`);
      const original = path.join(NPM_DIST, name);
      if (fs.existsSync(original) && !buf.equals(fs.readFileSync(original))) problems.push(`weicht vom npm-Paket onnxruntime-web@${exp.version} ab: ${e.src}`);
    }
  }
  if (problems.length) { for (const p of problems) console.error('FEHLER: ' + p); process.exit(1); }
  console.log(mode === '--check' ? 'Stem-Dateien in Ordnung' : 'Fertig');
}

main().catch(e => { console.error('FEHLER: ' + e.message); process.exit(1); });
