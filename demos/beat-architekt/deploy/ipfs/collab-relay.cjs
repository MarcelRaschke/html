#!/usr/bin/env node
'use strict';
// Beat Architekt (Phase 51): Kollaborations-Relay fuer Live-Raeume ueber das Internet.
//
// Der Browser kennt nur die Adresse dieses Relays und ein Raum-Token. Das Relay versteht keine
// Dokumentinhalte: es prueft nur Raum, Token und Rolle der Verbindung, begrenzt Groesse und Rate
// und verteilt Nachrichten an die anderen Mitglieder des Raums. Es speichert nichts dauerhaft:
// Raeume, Verbindungen und Tokens leben nur im Arbeitsspeicher und verfallen, wenn der letzte
// Teilnehmer gegangen ist. Protokolliert wird eine Zeile je Ereignis ohne Namen, Tokens oder
// Nachrichteninhalte (DSGVO/revDSG).
//
// Freigegeben sind nur:
//   GET  /healthz      Lebenszeichen ohne Inhalt
//   GET  /relay        WebSocket-Aufnahme (RFC 6455), danach JSON-Textframes
// Alles andere: 404. Keine Abhaengigkeiten ausser Node (ab 18).
//
// Konfiguration ueber Umgebungsvariablen:
//   RELAY_HOST (127.0.0.1), RELAY_PORT (8445), TLS_CERT_FILE, TLS_KEY_FILE, ALLOW_PLAIN_HTTP (nur hinter eigenem TLS)
//   RELAY_MAX_FRAME_KB (64), RELAY_RATE_PER_S (30), RELAY_MAX_ROOMS (50), RELAY_MAX_MEMBERS (8),
//   RELAY_ROOM_TTL_MIN (15) und RELAY_IDLE_MS (90000): Raum bleibt nach dem letzten Abgang so lange bestehen
//
// Protokoll (JSON-Textframes, jeweils Client -> Relay):
//   { t:'join',   room, token? }          Raum betreten; ohne Token wird der Raum neu angelegt
//                                         (Besitzer), sofern er nicht schon existiert
//   { t:'create', room }                  Alias des Clients dafuer (Anlegen durch den Besitzer)
//   { t:'ops',    ops:[...] }             Grid-/Metadaten-Aenderungen (nur Editor/Besitzer-Verbindung)
//   { t:'state',  to, ops:[...] }         Raumzustand an einen Beitretenden (nur Editor/Besitzer-Verbindung)
//   { t:'hello'|'presence'|'clash'|'bye', ... }  Anwesenheit und Tab-Erkennung (jede Rolle)
// Das Relay verteidigt das Feld room (muss zum Joined-Raum passen) und haengt conn (Verbindungsnummer)
// an. ops werden serverseitig nach Schluesselpraefix gegen die Rolle der Verbindung geprueft:
//   s:/m:  nur Editor oder Besitzer    member:/room:owner  nur Besitzer    c:  jede Rolle (Kommentare)
// Ein Verstoss ist ein Fehler an den Absender; wiederholte Verstoesse trennen die Verbindung.

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const ROOM_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const TOKEN_RE = /^[0-9a-f]{32,128}$/;
const OP_PREFIXES = { edit: ['s:', 'm:'], admin: ['member:', 'room:owner'] };

function flag(v) { return /^(1|true|yes|on)$/i.test(v || ''); }

function loadConfig(env = process.env) {
  const cfg = {
    host: env.RELAY_HOST || '127.0.0.1',
    port: Number(env.RELAY_PORT ?? 8445),
    tlsCert: env.TLS_CERT_FILE || '',
    tlsKey: env.TLS_KEY_FILE || '',
    allowPlainHttp: flag(env.ALLOW_PLAIN_HTTP),
    maxFrameBytes: Number(env.RELAY_MAX_FRAME_KB || 64) * 1024,
    ratePerS: Number(env.RELAY_RATE_PER_S || 30),
    maxRooms: Number(env.RELAY_MAX_ROOMS || 50),
    maxMembers: Number(env.RELAY_MAX_MEMBERS || 8),
    roomTtlMs: Number(env.RELAY_ROOM_TTL_MIN || 15) * 60_000
  };
  validateConfig(cfg);
  return cfg;
}

// Unsichere Einstellungen fuehren zum Abbruch beim Start, nicht zu einer Warnung im Protokoll
function validateConfig(cfg) {
  const errors = [];
  if (!Number.isInteger(cfg.port) || cfg.port < 0 || cfg.port > 65535) errors.push('RELAY_PORT ungueltig');
  if (!(cfg.maxFrameBytes >= 1024)) errors.push('RELAY_MAX_FRAME_KB ungueltig');
  if (!Number.isInteger(cfg.ratePerS) || cfg.ratePerS < 1) errors.push('RELAY_RATE_PER_S ungueltig');
  if (!Number.isInteger(cfg.maxRooms) || cfg.maxRooms < 1) errors.push('RELAY_MAX_ROOMS ungueltig');
  if (!Number.isInteger(cfg.maxMembers) || cfg.maxMembers < 2) errors.push('RELAY_MAX_MEMBERS: mindestens 2');
  if (!(cfg.roomTtlMs >= 10_000)) errors.push('RELAY_ROOM_TTL_MIN ungueltig');
  if (!!cfg.tlsCert !== !!cfg.tlsKey) errors.push('TLS_CERT_FILE und TLS_KEY_FILE nur zusammen angeben');
  if (!cfg.tlsCert && !LOOPBACK.has(cfg.host) && !cfg.allowPlainHttp)
    errors.push(`ohne TLS nur auf 127.0.0.1 lauschen (RELAY_HOST=${cfg.host}); hinter einem eigenen TLS-Terminator ALLOW_PLAIN_HTTP=1 setzen`);
  if (errors.length) { const e = new Error('Konfiguration abgelehnt:\n- ' + errors.join('\n- ')); e.code = 'EBADCONFIG'; throw e; }
}

// --- WebSocket-Transport (RFC 6455, Serverseite, ohne Pakete) -------------------------------

// Kleinstmoegliche Implementierung: Text-Frames mit Laengenbegrenzung, Fragmentierung,
// Ping/Pong und sauberem Close. Binary-Frames werden abgelehnt (die App schickt nur JSON-Text).
function wsAccept(key) { return crypto.createHash('sha1').update(key + WS_GUID).digest('base64'); }

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65_536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

function closeFrame(code, reason = '') {
  const r = Buffer.from(reason, 'utf8');
  const body = Buffer.alloc(2 + r.length);
  body.writeUInt16BE(code, 0); r.copy(body, 2);
  return encodeFrame(0x8, body);
}

// Parser: ruft cb(type, data) mit 'text' | 'ping' | 'pong' | 'close' | 'too_big' | 'protocol' auf
function wsParser(limit, cb) {
  let buf = Buffer.alloc(0), frag = null;
  return data => {
    buf = buf.length ? Buffer.concat([buf, data]) : data;
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0, opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; const big = buf.readBigUInt64BE(2); off = 10; if (big > BigInt(limit)) return cb('too_big'); len = Number(big); }
      if (len > limit) return cb('too_big');
      if (!masked) return cb('protocol'); // Client-Frames muessen maskiert sein (RFC 6455)
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4), payload = buf.subarray(off + 4, off + 4 + len);
      buf = buf.subarray(off + 4 + len);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      if (opcode === 0x9) { cb('ping', payload); continue; }
      if (opcode === 0xa) { cb('pong', payload); continue; }
      if (opcode === 0x8) { const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000; cb('close', code); continue; }
      if (opcode === 0x2) return cb('protocol'); // kein Binary in dieser Anwendung
      if (opcode === 0x1 || opcode === 0x0) {
        if (opcode === 0x0 && !frag) return cb('protocol'); // Fortsetzung ohne Beginn
        frag = frag ? Buffer.concat([frag, payload]) : payload;
        if (frag.length > limit) { frag = null; return cb('too_big'); }
        if (fin) { const text = frag.toString('utf8'); frag = null; cb('text', text); }
        continue;
      }
      return cb('protocol'); // unbekannter Opcode
    }
  };
}

// --- Relay-Kern -----------------------------------------------------------------------------

function createRelay(cfg) {
  const rooms = new Map();   // roomId -> { tokens: {owner,editor,viewer}, conns: Set, emptySince }
  let connSeq = 0;
  const log = cfg.log || (line => process.stdout.write(line + '\n'));
  const now = cfg.now || Date.now;
  const ROOMS_LOG = new Set(['join', 'create', 'leave', 'full', 'close']);

  // Rolle einer Verbindung darf diese Schluesselpraefixe schreiben?
  function mayWriteOp(role, key) {
    if (typeof key !== 'string') return false;
    if (key.startsWith('c:')) return true;                     // Kommentare: jede Rolle (wie COLLAB_ROLES)
    if (key.startsWith('member:') || key === 'room:owner') return role === 'owner';
    if (key.startsWith('s:') || key.startsWith('m:')) return role === 'owner' || role === 'editor';
    return false;                                              // unbekannte Schluessel: ablehnen
  }
  function maySendType(role, t) {
    if (t === 'hello' || t === 'presence' || t === 'bye' || t === 'clash') return true;
    if (t === 'ops') return true;          // je Operation nach Schluesselpraefix geprueft (Kommentare auch fuer Viewer)
    if (t === 'state') return role === 'owner' || role === 'editor';
    return false;
  }

  function newToken() { return crypto.randomBytes(24).toString('hex'); }
  function mintTokens() { return { owner: newToken(), editor: newToken(), viewer: newToken() }; }
  function roleFor(room, token) {
    if (!token) return null;
    if (safeEqual(token, room.tokens.owner)) return 'owner';
    if (safeEqual(token, room.tokens.editor)) return 'editor';
    if (safeEqual(token, room.tokens.viewer)) return 'viewer';
    return null;
  }
  function safeEqual(a, b) {
    const h = s => crypto.createHash('sha256').update(String(s), 'utf8').digest();
    return crypto.timingSafeEqual(h(a), h(b));
  }
  function gc() {
    const t = now();
    for (const [id, room] of rooms) {
      if (!room.conns.size && room.emptySince && t - room.emptySince > cfg.roomTtlMs) { rooms.delete(id); log(`Raum verworfen (leer): ${id}`); }
    }
  }
  const gcTimer = setInterval(gc, 30_000); gcTimer.unref();

  function handleJoin(conn, m) {
    const room = String(m.room || ''), token = String(m.token || '');
    if (!ROOM_RE.test(room)) return error(conn, 'Raumcode ungueltig', true);
    if (token && !TOKEN_RE.test(token)) return error(conn, 'Token ungueltig', true);
    let r = rooms.get(room);
    if (!r) {
      if (token) return error(conn, 'Raum unbekannt oder Token abgelaufen', true);
      if (rooms.size >= cfg.maxRooms) return error(conn, 'Relay voll, spaeter erneut', true);
      r = { tokens: mintTokens(), conns: new Set(), emptySince: 0 };
      rooms.set(room, r);
      log(`Raum angelegt: ${room}`);
    }
    const role = token ? roleFor(r, token) : (r.conns.size ? null : 'owner');
    if (!role) return error(conn, token ? 'Token ungueltig' : 'Raum existiert bereits; mit Token beitreten', true);
    if (r.conns.size >= cfg.maxMembers) return error(conn, 'Raum voll', true);
    conn.room = room; conn.role = role; r.conns.add(conn); r.emptySince = 0;
    send(conn, { t: 'joined', role, conn: conn.id, tokens: role === 'owner' && !token ? r.tokens : undefined });
    log(`Beitritt: ${room} Rolle ${role} (${r.conns.size} im Raum)`);
  }

  function handleAppMessage(conn, m) {
    const r = rooms.get(conn.room);
    if (!r || !r.conns.has(conn)) return error(conn, 'Raum geschlossen', true);
    if (!maySendType(conn.role, m.t)) return violation(conn, `Nachricht ${m.t} ist fuer Rolle ${conn.role} nicht erlaubt`);
    if (m.t === 'ops') {
      if (!Array.isArray(m.ops) || !m.ops.length) return error(conn, 'ops: Liste erwartet');
      if (m.ops.length > 500) return violation(conn, 'zu viele Operationen in einer Nachricht');
      const bad = m.ops.find(op => !op || !mayWriteOp(conn.role, op.k));
      if (bad) return violation(conn, `Operation ${String(bad && bad.k).slice(0, 24)} ist fuer Rolle ${conn.role} nicht erlaubt`);
    }
    const out = { ...m, room: conn.room, conn: conn.id };
    for (const other of r.conns) if (other !== conn) send(other, out);
  }

  function violation(conn, message) {
    conn.violations = (conn.violations || 0) + 1;
    error(conn, message);
    if (conn.violations >= 3) { log(`Trennung nach wiederholten Verstossen (${conn.room || '?'})`); close(conn, 1008, 'wiederholte Regelverstoesse'); }
  }

  function send(conn, obj) { if (conn.socket && conn.socket.writable) conn.socket.write(encodeFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'))); }
  function error(conn, message, fatal = false) { send(conn, { t: 'error', message, ...(fatal ? { fatal: true } : {}) }); }
  function close(conn, code, reason) { try { conn.socket.end(closeFrame(code, reason)); } catch (e) {} }

  function rateOk(conn) {
    const t = now();
    conn.window = (conn.window || []).filter(x => t - x < 1000);
    if (conn.window.length >= cfg.ratePerS) return false;
    conn.window.push(t);
    return true;
  }

  function handleText(conn, text) {
    if (!rateOk(conn)) return close(conn, 1008, 'zu viele Nachrichten');
    let m;
    try { m = JSON.parse(text); } catch { return error(conn, 'kein gueltiges JSON'); }
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return error(conn, 'Nachricht ohne t');
    if (Object.keys(m).length > 16) return error(conn, 'zu viele Felder');
    if (!conn.room) {
      // 'create' ist der Alias des Clients beim Anlegen (join ohne Token, nur fuer neue Raeume)
      if (m.t !== 'join' && m.t !== 'create') return error(conn, 'erst join senden', true);
      return handleJoin(conn, m);
    }
    if (m.t === 'join') return error(conn, 'bereits im Raum', true);
    return handleAppMessage(conn, m);
  }

  // Upgrade (ueber das 'upgrade'-Event des Servers) und Verbindungslebenslauf
  function upgrade(req, socket, head) {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/relay' || req.method !== 'GET') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\nnicht gefunden');
      return socket.destroy();
    }
    return handleUpgrade(req, socket, head);
  }

  function handleUpgrade(req, socket, head = null) {
    const key = req.headers['sec-websocket-key'];
    if (req.headers.upgrade?.toLowerCase() !== 'websocket' || !key || !/^[A-Za-z0-9+/=]{20,40}$/.test(key)) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return socket.destroy();
    }
    const origin = req.headers.origin;
    socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${wsAccept(key)}\r\n` +
      (origin ? `Access-Control-Allow-Origin: ${origin}\r\nVary: Origin\r\n` : '') + '\r\n');
    socket.setNoDelay(true);
    const conn = { id: ++connSeq, socket, room: null, role: null, violations: 0, window: [] };
    const parse = wsParser(cfg.maxFrameBytes, (type, data) => {
      if (type === 'text') return handleText(conn, data);
      if (type === 'ping') return socket.write(encodeFrame(0xa, data || Buffer.alloc(0)));
      if (type === 'close') return socket.end(closeFrame(1000));
      if (type === 'too_big') return close(conn, 1009, 'Nachricht zu gross');
      if (type === 'protocol') return close(conn, 1002, 'Protokollverletzung');
    });
    socket.on('data', parse);
    if (head && head.length) parse(head);
    const gone = () => {
      if (conn.room) {
        const r = rooms.get(conn.room);
        if (r) { r.conns.delete(conn); if (!r.conns.size) r.emptySince = now(); log(`Gegangen: ${conn.room} Rolle ${conn.role} (${r.conns.size} im Raum)`); }
      }
      socket.destroy();
    };
    socket.on('close', gone); socket.on('error', gone);
    // Stille Verbindungen beenden
    conn.keepalive = setInterval(() => { try { socket.write(encodeFrame(0x9, Buffer.from('ka'))); } catch (e) {} }, 30_000);
    conn.keepalive.unref();
  }

  function request(req, res) {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : 'ok');
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : 'nicht gefunden');
  }

  function handler(req, res) {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/relay') { res.writeHead(400, { Connection: 'close' }); return res.end('nur WebSocket-Upgrade'); }
    return request(req, res);
  }

  return { handler, upgrade, rooms, gc, gcTimer, _internals: { mayWriteOp, maySendType, roleFor, mintTokens } };
}

// Startet das Relay; liefert { port, server, rooms, close } (auch fuer Tests)
function startRelay(cfgIn) {
  const cfg = {
    maxFrameBytes: 64 * 1024, ratePerS: 30, maxRooms: 50, maxMembers: 8, roomTtlMs: 15 * 60_000,
    tlsCert: '', tlsKey: '', log: undefined, now: undefined, ...cfgIn
  };
  validateConfig(cfg);
  const relay = createRelay(cfg);
  const server = cfg.tlsCert
    ? https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey), minVersion: 'TLSv1.2' }, relay.handler)
    : http.createServer(relay.handler);
  server.on('upgrade', relay.upgrade);
  server.headersTimeout = 20_000;
  const sockets = new Set();
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => {
      server.off('error', reject);
      resolve({
        port: server.address().port, server, rooms: relay.rooms,
        close: () => new Promise(r => { for (const s of sockets) s.destroy(); clearInterval(relay.gcTimer); server.close(() => r()); })
      });
    });
  });
}

// Fuer den Healthcheck im Container: GET /healthz an die eigene Adresse
function healthcheck(env = process.env) {
  const port = Number(env.RELAY_PORT ?? 8445), lib = env.TLS_CERT_FILE ? https : http;
  // Nur die eigene Loopback-Adresse; das Zertifikat lautet auf den oeffentlichen Namen, daher hier ohne Namenspruefung
  const req = lib.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 3000, rejectUnauthorized: false }, r => process.exit(r.statusCode === 200 ? 0 : 1));
  req.on('error', () => process.exit(1));
  req.on('timeout', () => { req.destroy(); process.exit(1); });
}

module.exports = { startRelay, loadConfig, validateConfig };

if (require.main === module) {
  if (process.argv.includes('--healthcheck')) { healthcheck(); }
  else {
    let cfg;
    try { cfg = loadConfig(); } catch (e) { process.stderr.write(e.message + '\n'); process.exit(2); }
    startRelay(cfg).then(p => {
      process.stdout.write(`Collab-Relay: ${cfg.tlsCert ? 'wss' : 'ws'}://${cfg.host}:${p.port}/relay ` +
        `(Frame ${cfg.maxFrameBytes / 1024 | 0} KiB, ${cfg.ratePerS} Nachr./s, ${cfg.maxMembers} je Raum, ${cfg.maxRooms} Raeume, TTL ${cfg.roomTtlMs / 60_000 | 0} min)\n`);
      const stop = () => p.close().then(() => process.exit(0));
      process.on('SIGTERM', stop); process.on('SIGINT', stop);
    }).catch(e => { process.stderr.write(`Start fehlgeschlagen: ${e.message}\n`); process.exit(1); });
  }
}
