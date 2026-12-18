#!/usr/bin/env node
// Phase 48: das mitgelieferte Firebase-SDK (Compat-Build, nur App, Auth und Firestore) unter assets/vendor/.
//   node tools/firebase-vendor.cjs --check   Exit 1, wenn die Dateien nicht byte-gleich mit dem npm-Paket in deploy/firebase
//                                            sind oder die SRI-Werte in index.html nicht passen (ohne npm-Paket: nur SRI)
//   node tools/firebase-vendor.cjs --write   kopiert die Dateien aus deploy/firebase/node_modules/firebase und traegt die SRI ein
// Ohne Pakete; die Version steht in deploy/firebase/package.json und in FIREBASE_SDK_VERSION in index.html.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const INDEX = path.join(ROOT, 'index.html');
const PKG = path.join(ROOT, 'deploy', 'firebase', 'package.json');
const FILES = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js'];

const version = JSON.parse(fs.readFileSync(PKG, 'utf8')).devDependencies.firebase;
const vendorDir = path.join(ROOT, 'assets', 'vendor', `firebase-${version}`);
const npmDir = path.join(ROOT, 'deploy', 'firebase', 'node_modules', 'firebase');

const sri = buf => 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');

// Erwartete Zeilen im Quelltext: { src: 'assets/vendor/firebase-X/datei.js', integrity: 'sha384-...' }
function sdkEntries(html) {
  const re = /\{\s*src:\s*'(assets\/vendor\/firebase-[^']+)',\s*integrity:\s*'(sha384-[^']+)'\s*\}/g;
  return [...html.matchAll(re)].map(m => ({ src: m[1], integrity: m[2] }));
}

function main(mode) {
  const problems = [];
  let html = fs.readFileSync(INDEX, 'utf8');
  if (!new RegExp(`const FIREBASE_SDK_VERSION = '${version.replace(/\./g, '\\.')}';`).test(html)) {
    problems.push(`FIREBASE_SDK_VERSION in index.html ist nicht ${version}`);
  }
  if (mode === '--write') {
    if (!fs.existsSync(npmDir)) { console.error(`npm-Paket fehlt: ${npmDir} (cd deploy/firebase && npm ci)`); process.exit(2); }
    const installed = JSON.parse(fs.readFileSync(path.join(npmDir, 'package.json'), 'utf8')).version;
    if (installed !== version) { console.error(`installiert ${installed}, erwartet ${version}`); process.exit(2); }
    fs.mkdirSync(vendorDir, { recursive: true });
    for (const f of FILES) fs.copyFileSync(path.join(npmDir, f), path.join(vendorDir, f));
    const entries = FILES.map(f => `{ src: 'assets/vendor/firebase-${version}/${f}', integrity: '${sri(fs.readFileSync(path.join(vendorDir, f)))}' }`);
    const block = /(const FIREBASE_SDK_FILES = Object\.freeze\(\[)[\s\S]*?(\]\);)/;
    if (!block.test(html)) { console.error('FIREBASE_SDK_FILES nicht gefunden'); process.exit(2); }
    html = html.replace(block, `$1\n  ${entries.join(',\n  ')}\n$2`);
    fs.writeFileSync(INDEX, html);
    console.log(`Firebase ${version}: ${FILES.length} Dateien nach ${path.relative(ROOT, vendorDir)}, SRI eingetragen`);
    return;
  }
  const entries = sdkEntries(html);
  if (entries.map(e => path.basename(e.src)).join() !== FILES.join()) problems.push(`FIREBASE_SDK_FILES nennt ${entries.map(e => e.src).join(', ') || 'nichts'}`);
  for (const e of entries) {
    const file = path.join(ROOT, e.src);
    if (!fs.existsSync(file)) { problems.push(`fehlt: ${e.src}`); continue; }
    const buf = fs.readFileSync(file);
    if (sri(buf) !== e.integrity) problems.push(`SRI passt nicht: ${e.src}`);
    if (!e.src.startsWith(`assets/vendor/firebase-${version}/`)) problems.push(`falsche Version im Pfad: ${e.src}`);
    const original = path.join(npmDir, path.basename(e.src));
    if (fs.existsSync(original) && !buf.equals(fs.readFileSync(original))) problems.push(`weicht vom npm-Paket firebase@${version} ab: ${e.src}`);
  }
  if (!fs.existsSync(npmDir)) console.log('Hinweis: deploy/firebase/node_modules fehlt, Vergleich mit dem npm-Paket uebersprungen');
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(`Firebase-SDK ${version}: ${entries.length} Dateien, SRI und Inhalt stimmen`);
}

const mode = process.argv[2];
if (!['--check', '--write'].includes(mode)) { console.error('Aufruf: node tools/firebase-vendor.cjs --check|--write'); process.exit(2); }
main(mode);
