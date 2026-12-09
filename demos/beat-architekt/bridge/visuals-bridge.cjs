#!/usr/bin/env node
// Beat Architekt Visuals-Bridge (Phase 43): WebSocket vom Browser -> OSC/UDP fuer TouchDesigner, Resolume & Co.
// Ohne Abhaengigkeiten (nur Node-Kernmodule). Standardmaessig nur auf 127.0.0.1, mit Token und Origin-Pruefung.
//
//   node visuals-bridge.cjs [--ws-port 9030] [--host 127.0.0.1] [--osc-host 127.0.0.1] [--osc-port 7000]
//                          [--token <hex>] [--allow-origin http://localhost:*,http://127.0.0.1:*] [--allow-file-origin]
//
// OSC-Adressen (OSC 1.0, als Bundle mit Zeitmarke "sofort"):
//   /ba/bands      f f f f   Pegel 0..1 je Band: tief <150 Hz, tiefe Mitten 150-800, hohe Mitten 800-5k, Hoehen >5k
//   /ba/loudness   f         momentane Lautheit (400 ms, K-gewichtet) in LUFS
//   /ba/beat       i i f     Takt, Schlag im Takt (0-3), Phase im Schlag 0..1
//   /ba/bpm        f         Tempo des Sequencers
//   /ba/audio-latency f      Ausgabe-Latenz des Browsers (ms): so viel frueher als der hoerbare Ton kommen die Daten
//   /ba/onset/kick f         Onset mit Staerke (auch /snare, /hat)
//   /ba/beat/tick  i i       bei jedem neuen Schlag: Takt, Schlag
//   /ba/ts         s         Erfassungszeit im Browser (Unix-ms, als Text) fuer eigene Latenzmessung
//   /ba/latency    f         Erfassung im Browser bis Versand an der Bridge (ms, uhrenkorrigiert)
'use strict';
const http = require('http');
const crypto = require('crypto');
const dgram = require('dgram');

// ---------- OSC 1.0 ----------
function oscString(s) {
  const b = Buffer.from(String(s) + '\0', 'utf8');
  const pad = (4 - (b.length % 4)) % 4;
  return pad ? Buffer.concat([b, Buffer.alloc(pad)]) : b;
}

function encodeOscMessage(address, args = []) {
  let tags = ',';
  const parts = [];
  for (const a of args) {
    if (a && typeof a === 'object' && a.type) {
      tags += a.type;
      if (a.type === 'i') { const b = Buffer.alloc(4); b.writeInt32BE(a.value | 0); parts.push(b); }
      else if (a.type === 'f') { const b = Buffer.alloc(4); b.writeFloatBE(Number(a.value)); parts.push(b); }
      else if (a.type === 's') parts.push(oscString(a.value));
      else throw new Error('OSC-Typ nicht unterstuetzt: ' + a.type);
    } else if (typeof a === 'string') { tags += 's'; parts.push(oscString(a)); }
    else if (Number.isInteger(a)) { tags += 'i'; const b = Buffer.alloc(4); b.writeInt32BE(a); parts.push(b); }
    else { tags += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(Number(a)); parts.push(b); }
  }
  return Buffer.concat([oscString(address), oscString(tags), ...parts]);
}

// Zeitmarke 1 = sofort (OSC 1.0)
function encodeOscBundle(messages) {
  const head = Buffer.concat([oscString('#bundle'), Buffer.from([0, 0, 0, 0, 0, 0, 0, 1])]);
  const els = messages.map(m => { const s = Buffer.alloc(4); s.writeInt32BE(m.length); return Buffer.concat([s, m]); });
  return Buffer.concat([head, ...els]);
}

// Nachricht aus dem Browser in OSC-Nachrichten uebersetzen
function toOsc(msg, latencyMs) {
  const f = v => ({ type: 'f', value: Number.isFinite(v) ? v : 0 });
  const i = v => ({ type: 'i', value: Number.isFinite(v) ? Math.trunc(v) : 0 });
  const out = [];
  if (msg.t === 'f') {
    if (Array.isArray(msg.b) && msg.b.length === 4) out.push(encodeOscMessage('/ba/bands', msg.b.map(f)));
    if (Number.isFinite(msg.lufs)) out.push(encodeOscMessage('/ba/loudness', [f(msg.lufs)]));
    if (Number.isFinite(msg.bar)) out.push(encodeOscMessage('/ba/beat', [i(msg.bar), i(msg.beat), f(msg.phase)]));
    if (Number.isFinite(msg.bpm)) out.push(encodeOscMessage('/ba/bpm', [f(msg.bpm)]));
    if (Number.isFinite(msg.ol)) out.push(encodeOscMessage('/ba/audio-latency', [f(msg.ol)]));
  } else if (msg.t === 'o' && ['kick', 'snare', 'hat'].includes(msg.k)) {
    out.push(encodeOscMessage('/ba/onset/' + msg.k, [f(msg.s)]));
  } else if (msg.t === 'b') {
    out.push(encodeOscMessage('/ba/beat/tick', [i(msg.bar), i(msg.beat)]));
  } else return null;
  // nur endliche Zahlen umwandeln: String() auf ein Objekt mit kaputtem toString wirft
  out.push(encodeOscMessage('/ba/ts', [{ type: 's', value: Number.isFinite(msg.ts) ? String(msg.ts) : '' }]));
  if (Number.isFinite(latencyMs)) out.push(encodeOscMessage('/ba/latency', [f(latencyMs)]));
  return encodeOscBundle(out);
}

// ---------- WebSocket (RFC 6455, nur was die Bridge braucht) ----------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 64 * 1024;

function wsFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

function originAllowed(origin, patterns, allowFile) {
  if (!origin) return false;
  if (origin === 'null') return !!allowFile;
  return patterns.some(p => {
    const re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[0-9]+') + '$');
    return re.test(origin);
  });
}

function percentile(sorted, p) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null; }

function startBridge(opts = {}) {
  const cfg = {
    wsPort: opts.wsPort ?? 9030, host: opts.host || '127.0.0.1',
    oscHost: opts.oscHost || '127.0.0.1', oscPort: opts.oscPort ?? 7000,
    token: opts.token || crypto.randomBytes(16).toString('hex'),
    allowOrigin: opts.allowOrigin || ['http://localhost:*', 'http://127.0.0.1:*'],
    allowFileOrigin: !!opts.allowFileOrigin, log: opts.log || (() => {})
  };
  const udp = dgram.createSocket(cfg.oscHost.includes(':') ? 'udp6' : 'udp4');
  const stats = { clients: 0, received: 0, sent: 0, udpErrors: 0, rejected: 0, latencies: [] };
  udp.on('error', () => { stats.udpErrors++; });
  const sockets = new Set();

  const server = http.createServer((req, res) => {
    // kein Inhalt per HTTP; nur Gesundheitspruefung ohne Geheimnisse
    if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, clients: stats.clients })); return; }
    res.writeHead(404); res.end();
  });

  server.on('upgrade', (req, socket) => {
    const reject = (code, text) => { stats.rejected++; socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    let url;
    try { url = new URL(req.url, 'http://bridge'); } catch { return reject(400, 'Bad Request'); }
    if (url.pathname !== '/') return reject(404, 'Not Found');
    if (!originAllowed(req.headers.origin, cfg.allowOrigin, cfg.allowFileOrigin)) return reject(403, 'Forbidden');
    const tok = url.searchParams.get('token') || '';
    const a = Buffer.from(tok), b = Buffer.from(cfg.token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return reject(401, 'Unauthorized');
    const key = req.headers['sec-websocket-key'];
    if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') return reject(400, 'Bad Request');
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.setNoDelay(true);
    sockets.add(socket);
    stats.clients++;
    const client = { offset: 0, rtt: null };
    const send = obj => { if (!socket.destroyed) socket.write(wsFrame(1, Buffer.from(JSON.stringify(obj)))); };
    send({ t: 'hello', osc: `${cfg.oscHost}:${cfg.oscPort}`, version: 1 });
    const statsTimer = setInterval(() => {
      const s = [...stats.latencies].sort((x, y) => x - y);
      send({ t: 'stats', n: s.length, p50: percentile(s, 0.5), p95: percentile(s, 0.95), max: s.length ? s[s.length - 1] : null, sent: stats.sent, udpErrors: stats.udpErrors, rtt: client.rtt, offset: client.offset });
    }, 1000);

    let buf = Buffer.alloc(0);
    const closeWith = code => { const p = Buffer.alloc(2); p.writeUInt16BE(code); if (!socket.destroyed) socket.end(wsFrame(8, p)); };
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const fin = (buf[0] & 0x80) !== 0, op = buf[0] & 0x0f, masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; const big = buf.readBigUInt64BE(2); if (big > BigInt(MAX_PAYLOAD)) return closeWith(1009); len = Number(big); off = 10; }
        if (len > MAX_PAYLOAD) return closeWith(1009);
        if (!masked) return closeWith(1002); // Client-Frames muessen maskiert sein
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4), data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
        buf = buf.subarray(off + 4 + len);
        if (!fin && op !== 0) return closeWith(1003); // fragmentierte Nachrichten werden nicht benoetigt
        if (op === 8) { closeWith(1000); return; }
        if (op === 9) { if (!socket.destroyed) socket.write(wsFrame(10, data)); continue; }
        if (op !== 1) continue;
        const t1 = Date.now();
        let msg; try { msg = JSON.parse(data.toString('utf8')); } catch { continue; }
        if (!msg || typeof msg !== 'object' || Array.isArray(msg)) continue; // gueltiges JSON, aber keine Nachricht (null, Zahl, Liste)
        stats.received++;
        if (msg.t === 'ping') { send({ t: 'pong', id: msg.id, t0: msg.t0, t1, t2: Date.now() }); continue; }
        if (msg.t === 'clock') { if (Number.isFinite(msg.offset)) client.offset = msg.offset; if (Number.isFinite(msg.rtt)) client.rtt = msg.rtt; continue; }
        // Latenz: Browser-Erfassung (auf Bridge-Uhr umgerechnet) bis Versand
        const sendAt = Date.now(), lat = Number.isFinite(msg.ts) ? sendAt - (msg.ts + client.offset) : NaN;
        let pkt; try { pkt = toOsc(msg, lat); } catch { continue; } // eine kaputte Nachricht beendet nie die Verbindung
        if (!pkt) continue;
        udp.send(pkt, cfg.oscPort, cfg.oscHost, err => { if (err) stats.udpErrors++; });
        stats.sent++;
        if (Number.isFinite(lat) && (msg.t === 'o' || msg.t === 'b')) { stats.latencies.push(lat); if (stats.latencies.length > 2000) stats.latencies.shift(); }
      }
    });
    const done = () => { clearInterval(statsTimer); sockets.delete(socket); stats.clients = Math.max(0, stats.clients - 1); };
    socket.on('close', done); socket.on('error', () => socket.destroy());
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.wsPort, cfg.host, () => {
      const port = server.address().port;
      cfg.log(`Visuals-Bridge: ws://${cfg.host}:${port}/?token=${cfg.token}  ->  OSC ${cfg.oscHost}:${cfg.oscPort}`);
      resolve({ port, token: cfg.token, stats, config: cfg, close: () => new Promise(r => { for (const s of sockets) s.destroy(); udp.close(); server.close(() => r()); }) });
    });
  });
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === '--ws-port') o.wsPort = Number(v()); else if (a === '--host') o.host = v();
    else if (a === '--osc-host') o.oscHost = v(); else if (a === '--osc-port') o.oscPort = Number(v());
    else if (a === '--token') o.token = v(); else if (a === '--allow-origin') o.allowOrigin = v().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--allow-file-origin') o.allowFileOrigin = true;
    else if (a === '-h' || a === '--help') { console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(1, 20).join('\n')); process.exit(0); }
    else { console.error('Unbekannte Option: ' + a); process.exit(2); }
  }
  return o;
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.host && !['127.0.0.1', 'localhost', '::1'].includes(opts.host)) console.warn(`Hinweis: Bridge lauscht auf ${opts.host}, also nicht nur lokal. Token geheim halten.`);
  startBridge({ ...opts, log: console.log }).catch(e => { console.error(e.message); process.exit(1); });
}

module.exports = { startBridge, encodeOscMessage, encodeOscBundle, toOsc, originAllowed, wsFrame };
