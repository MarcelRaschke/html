#!/usr/bin/env node
// Phase 46: pflegt die SHA-256-Hashes der Inline-Skripte in der Content-Security-Policy von index.html.
//   node tools/csp-hash.cjs --check   Exit 1, wenn die Hashes im Meta-Tag nicht zu den Skripten passen
//   node tools/csp-hash.cjs --write   traegt die aktuellen Hashes ein
// Ohne Pakete; dieselbe Logik nutzt tests/specs/19-security.spec.js.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = path.resolve(__dirname, '..', 'index.html');

// Inline-Skripte: <script> ohne src. Der Hash gilt dem exakten Text zwischen den Tags (UTF-8).
function inlineScripts(html) {
  const out = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs);
    if (type && !/^(text|application)\/(java|ecma)script$|^module$/i.test(type[1])) continue; // Daten-Bloecke
    out.push(m[2]);
  }
  return out;
}

function hashOf(text) { return "'sha256-" + crypto.createHash('sha256').update(text, 'utf8').digest('base64') + "'"; }

function cspMeta(html) {
  const m = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*>/i.exec(html);
  return m ? { tag: m[0], policy: m[1] } : null;
}

function policyHashes(policy) {
  const d = policy.split(';').map(s => s.trim()).find(s => s.startsWith('script-src '));
  return d ? d.split(/\s+/).filter(t => /^'sha256-/.test(t)) : [];
}

function analyse(html) {
  const want = inlineScripts(html).map(hashOf);
  const meta = cspMeta(html);
  const have = meta ? policyHashes(meta.policy) : [];
  const ok = !!meta && want.length === have.length && want.every((h, i) => h === have[i]);
  return { want, have, meta, ok };
}

function write(html) {
  const { want, meta } = analyse(html);
  if (!meta) throw new Error('Kein Content-Security-Policy-Meta-Tag gefunden');
  const policy = meta.policy.split(';').map(s => s.trim()).filter(Boolean).map(d => {
    if (!d.startsWith('script-src ')) return d;
    return d.split(/\s+/).filter(t => !/^'sha256-/.test(t)).concat(want).join(' ');
  }).join('; ');
  return html.replace(meta.tag, meta.tag.replace(meta.policy, policy));
}

module.exports = { inlineScripts, hashOf, cspMeta, policyHashes, analyse, write };

if (require.main === module) {
  const mode = process.argv[2];
  const html = fs.readFileSync(FILE, 'utf8');
  if (mode === '--write') {
    fs.writeFileSync(FILE, write(html));
    const r = analyse(fs.readFileSync(FILE, 'utf8'));
    console.log(`CSP-Hashes eingetragen: ${r.want.join(' ')}`);
  } else if (mode === '--check') {
    const r = analyse(html);
    if (r.ok) { console.log(`CSP-Hashes stimmen (${r.want.length} Inline-Skripte).`); process.exit(0); }
    console.error('CSP-Hashes stimmen nicht.');
    console.error('  erwartet: ' + r.want.join(' '));
    console.error('  im Meta:  ' + (r.meta ? r.have.join(' ') : '(kein Meta-Tag)'));
    console.error('  Beheben:  node demos/beat-architekt/tools/csp-hash.cjs --write');
    process.exit(1);
  } else {
    console.error('Aufruf: node tools/csp-hash.cjs --check | --write');
    process.exit(2);
  }
}
