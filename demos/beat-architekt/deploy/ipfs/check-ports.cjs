#!/usr/bin/env node
'use strict';
// Beat Architekt (Phase 44): Portpruefung fuer den eigenen IPFS-Knoten.
// Verbindet sich per TCP mit jedem Port und meldet offen, geschlossen (Verbindung abgewiesen) oder gefiltert (keine Antwort).
// Ports unter --closed duerfen nicht offen sein (RPC-API 5001, internes Gateway 8080), Ports unter --open muessen offen sein.
//
//   node check-ports.cjs --host 203.0.113.10 --closed 5001,8080 --open 443
//   node check-ports.cjs --host ipfs.example.ch --host 2001:db8::10 --closed 5001
//
// Exit-Code 0: alles wie erwartet, 1: Abweichung, 2: Aufruf fehlerhaft. Von einem Rechner ausserhalb des Servers
// ausfuehren; auf dem Server selbst zeigt die Pruefung nur, was die Firewall lokal zulaesst.
const net = require('net');

function scanPort(host, port, timeoutMs = 2000) {
  return new Promise(resolve => {
    const started = Date.now();
    const s = net.connect({ host, port });
    const finish = state => { s.destroy(); resolve({ host, port, state, ms: Date.now() - started }); };
    s.setTimeout(timeoutMs, () => finish('gefiltert'));
    s.once('connect', () => finish('offen'));
    s.once('error', e => finish(e.code === 'ECONNREFUSED' ? 'geschlossen' : e.code === 'ENOTFOUND' ? 'unbekannter Host' : 'gefiltert'));
  });
}

async function checkPorts({ hosts, closed = [], open = [], timeoutMs = 2000 }) {
  const results = [];
  for (const host of hosts) {
    for (const port of closed) results.push({ ...(await scanPort(host, port, timeoutMs)), expect: 'nicht offen' });
    for (const port of open) results.push({ ...(await scanPort(host, port, timeoutMs)), expect: 'offen' });
  }
  for (const r of results) r.ok = r.state === 'unbekannter Host' ? false : r.expect === 'offen' ? r.state === 'offen' : r.state !== 'offen';
  return { ok: results.every(r => r.ok), results };
}

function parseArgs(argv) {
  const a = { hosts: [], closed: [], open: [], timeoutMs: 2000 };
  const ports = v => v.split(',').map(x => Number(x.trim())).map(p => { if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error(`Port ungueltig: ${v}`); return p; });
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (k === '--host') { a.hosts.push(...v.split(',').map(s => s.trim()).filter(Boolean)); i++; }
    else if (k === '--closed') { a.closed.push(...ports(v)); i++; }
    else if (k === '--open') { a.open.push(...ports(v)); i++; }
    else if (k === '--timeout') { a.timeoutMs = Number(v); i++; }
    else throw new Error(`unbekannte Option: ${k}`);
  }
  if (!a.hosts.length || !(a.closed.length + a.open.length)) throw new Error('mindestens --host und --closed oder --open angeben');
  return a;
}

module.exports = { scanPort, checkPorts, parseArgs };

if (require.main === module) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(e.message + '\n'); process.exit(2); }
  checkPorts(args).then(({ ok, results }) => {
    for (const r of results) process.stdout.write(`${r.ok ? 'OK    ' : 'FEHLER'} ${r.host}:${r.port}  ${r.state.padEnd(16)} erwartet: ${r.expect}\n`);
    process.stdout.write(ok ? 'Portpruefung bestanden.\n' : 'Portpruefung NICHT bestanden.\n');
    process.exit(ok ? 0 : 1);
  });
}
