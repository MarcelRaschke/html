#!/usr/bin/env node
'use strict';
// Beat Architekt (Phase 44): Auslieferungs-Proxy vor einem eigenen Kubo-Knoten.
//
// Die RPC-API von Kubo (Port 5001) ist nie oeffentlich. Dieser Proxy ist der einzige Weg nach aussen und gibt nur frei:
//   POST /api/v0/add          eine Datei hinzufuegen und pinnen (Basic-Auth); CID-Parameter erzwingt der Proxy
//   POST /api/v0/pin/ls?arg=  Pin-Status einer CID pruefen (Basic-Auth)
//   GET|HEAD /ipfs/<cid>      Datei ueber das Gateway lesen (optional Bearer-Token)
//   GET /healthz              Lebenszeichen ohne Inhalt
// Alles andere beantwortet er mit 404. Keine Abhaengigkeiten ausser Node (ab Version 18).
//
// Konfiguration ueber Umgebungsvariablen (Geheimnisse wahlweise als Datei: NAME_FILE=/pfad):
//   PROXY_HOST (127.0.0.1), PROXY_PORT (8443), TLS_CERT_FILE, TLS_KEY_FILE, ALLOW_PLAIN_HTTP (nur hinter eigenem TLS)
//   KUBO_API_URL (http://127.0.0.1:5001), KUBO_API_SECRET, KUBO_GATEWAY_URL (http://127.0.0.1:8080)
//   PUBLISH_USER, PUBLISH_PASSWORD, GATEWAY_TOKEN (leer: Gateway ohne Token), ALLOWED_ORIGINS, MAX_UPLOAD_MB (2048)
//
// Protokoll: eine Zeile je Anfrage mit Methode, Route, Status, Dauer und Bytes. Keine IP-Adressen, keine Parameter,
// keine Zugangsdaten (DSGVO/revDSG: keine Personendaten im Protokoll).

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');

// CIDv1 base32 (b...) oder CIDv0 (Qm...); andere Zeichen, Pfade oder Kodierungen kommen nicht zum Knoten
const CID_RE = /^(b[a-z2-7]{50,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;
const FILENAME_RE = /^[A-Za-z0-9._-]{1,128}$/;
// Feste Parameter fuer "add": dieselben, mit denen die App die CID vorab selbst berechnet
const ADD_PARAMS = 'cid-version=1&raw-leaves=true&chunker=size-262144&hash=sha2-256&pin=true&quieter=true&progress=false&wrap-with-directory=false';
const OBVIOUS_USERS = new Set(['admin', 'administrator', 'root', 'ipfs', 'kubo', 'user', 'test', 'publish', 'upload', 'guest', 'operator',
  'hier-eigenen-namen-eintragen']);
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const AUTH_MAX_FAILURES = 10, AUTH_WINDOW_MS = 10 * 60 * 1000;
const GATEWAY_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'cache-control',
  'content-disposition', 'x-ipfs-path', 'x-ipfs-roots'];

function secret(env, name) {
  const file = env[name + '_FILE'];
  if (file) return fs.readFileSync(file, 'utf8').trim();
  return (env[name] || '').trim();
}

function loadConfig(env = process.env) {
  const cfg = {
    host: env.PROXY_HOST || '127.0.0.1',
    port: Number(env.PROXY_PORT ?? 8443),
    tlsCert: env.TLS_CERT_FILE || '',
    tlsKey: env.TLS_KEY_FILE || '',
    allowPlainHttp: /^(1|true|yes)$/i.test(env.ALLOW_PLAIN_HTTP || ''),
    kuboApi: env.KUBO_API_URL || 'http://127.0.0.1:5001',
    kuboApiSecret: secret(env, 'KUBO_API_SECRET'),
    kuboGateway: env.KUBO_GATEWAY_URL || 'http://127.0.0.1:8080',
    publishUser: (env.PUBLISH_USER || '').trim(),
    publishPassword: secret(env, 'PUBLISH_PASSWORD'),
    gatewayToken: secret(env, 'GATEWAY_TOKEN'),
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    maxUploadBytes: Number(env.MAX_UPLOAD_MB || 2048) * 1024 * 1024
  };
  validateConfig(cfg);
  return cfg;
}

// Unsichere Einstellungen fuehren zum Abbruch beim Start, nicht zu einer Warnung im Protokoll
function validateConfig(cfg) {
  const errors = [];
  if (!Number.isInteger(cfg.port) || cfg.port < 0 || cfg.port > 65535) errors.push('PROXY_PORT ungueltig');
  if (!cfg.publishUser) errors.push('PUBLISH_USER fehlt');
  else if (OBVIOUS_USERS.has(cfg.publishUser.toLowerCase()) || cfg.publishUser.length < 6) errors.push('PUBLISH_USER ist zu naheliegend (mindestens 6 Zeichen, nicht admin/root/ipfs ...)');
  else if (cfg.publishUser.includes(':')) errors.push('PUBLISH_USER darf keinen Doppelpunkt enthalten');
  if (cfg.publishPassword.length < 16) errors.push('PUBLISH_PASSWORD fehlt oder hat weniger als 16 Zeichen');
  if (cfg.gatewayToken && cfg.gatewayToken.length < 24) errors.push('GATEWAY_TOKEN hat weniger als 24 Zeichen');
  if (!!cfg.tlsCert !== !!cfg.tlsKey) errors.push('TLS_CERT_FILE und TLS_KEY_FILE nur zusammen angeben');
  if (!cfg.tlsCert && !LOOPBACK.has(cfg.host) && !cfg.allowPlainHttp)
    errors.push(`ohne TLS nur auf 127.0.0.1 lauschen (PROXY_HOST=${cfg.host}); hinter einem eigenen TLS-Terminator ALLOW_PLAIN_HTTP=1 setzen`);
  for (const [k, v] of [['KUBO_API_URL', cfg.kuboApi], ['KUBO_GATEWAY_URL', cfg.kuboGateway]]) {
    try { const u = new URL(v); if (!/^https?:$/.test(u.protocol) || u.username || u.password) errors.push(`${k}: nur http(s) ohne Zugangsdaten in der Adresse`); }
    catch { errors.push(`${k} ist keine Adresse`); }
  }
  for (const o of cfg.allowedOrigins) if (!/^https?:\/\/[^/]+$/.test(o)) errors.push(`ALLOWED_ORIGINS: "${o}" ist keine Herkunft (Schema://Host[:Port])`);
  if (!(cfg.maxUploadBytes > 0)) errors.push('MAX_UPLOAD_MB ungueltig');
  if (errors.length) { const e = new Error('Konfiguration abgelehnt:\n- ' + errors.join('\n- ')); e.code = 'EBADCONFIG'; throw e; }
}

// Vergleich in konstanter Zeit, auch bei unterschiedlicher Laenge (Hash vorab)
function safeEqual(a, b) {
  const h = s => crypto.createHash('sha256').update(String(s), 'utf8').digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

function createProxy(cfg) {
  const failures = new Map(); // IP -> { count, since }; nur im Speicher, nur fuer die Sperre
  const tls = !!cfg.tlsCert;
  const api = new URL(cfg.kuboApi), gw = new URL(cfg.kuboGateway);
  const log = cfg.log || (line => process.stdout.write(line + '\n'));

  function blocked(ip) {
    const f = failures.get(ip);
    if (!f) return false;
    if (Date.now() - f.since > AUTH_WINDOW_MS) { failures.delete(ip); return false; }
    return f.count >= AUTH_MAX_FAILURES;
  }
  function failed(ip) {
    const f = failures.get(ip);
    if (!f || Date.now() - f.since > AUTH_WINDOW_MS) failures.set(ip, { count: 1, since: Date.now() });
    else f.count++;
    if (failures.size > 10000) failures.delete(failures.keys().next().value);
  }

  function publishAuthorized(req) {
    const m = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.headers.authorization || '');
    if (!m) return false;
    const raw = Buffer.from(m[1], 'base64').toString('utf8'), i = raw.indexOf(':');
    if (i < 0) return false;
    const userOk = safeEqual(raw.slice(0, i), cfg.publishUser), passOk = safeEqual(raw.slice(i + 1), cfg.publishPassword);
    return userOk && passOk;
  }
  function gatewayAuthorized(req) {
    if (!cfg.gatewayToken) return true;
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
    return !!m && safeEqual(m[1], cfg.gatewayToken);
  }

  function baseHeaders(req) {
    const h = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
    if (tls) h['Strict-Transport-Security'] = 'max-age=31536000';
    const origin = req.headers.origin;
    if (origin && cfg.allowedOrigins.includes(origin)) {
      Object.assign(h, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin',
        'Access-Control-Expose-Headers': 'Content-Length, Content-Range, ETag, X-Ipfs-Path, X-Ipfs-Roots' });
    }
    return h;
  }
  function send(req, res, status, body, extra = {}) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { ...baseHeaders(req), 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', ...extra });
    res.end(req.method === 'HEAD' ? undefined : text);
  }

  function upstream(base, path, { method, headers = {}, auth } = {}) {
    const lib = base.protocol === 'https:' ? https : http;
    const h = { ...headers, Host: base.host };
    if (auth) h.Authorization = `Bearer ${auth}`;
    return lib.request({ protocol: base.protocol, hostname: base.hostname, port: base.port, method, path: base.pathname.replace(/\/$/, '') + path, headers: h });
  }

  // POST /api/v0/add: Datei durchreichen (Groesse begrenzt), Antwort von Kubo pruefen und auf eine Zeile reduzieren
  function add(req, res, done) {
    const type = req.headers['content-type'] || '';
    if (!/^multipart\/form-data;\s*boundary=/i.test(type)) return done(send(req, res, 415, { error: 'multipart/form-data erwartet' }));
    const declared = Number(req.headers['content-length']);
    // Rest der Anfrage verwerfen und die Verbindung danach schliessen (sonst haengt der Client beim Senden)
    if (declared > cfg.maxUploadBytes) { req.resume(); return done(send(req, res, 413, { error: 'Datei zu gross' }, { Connection: 'close' })); }
    const up = upstream(api, '/api/v0/add?' + ADD_PARAMS, { method: 'POST', auth: cfg.kuboApiSecret,
      headers: { 'Content-Type': type, ...(req.headers['content-length'] ? { 'Content-Length': req.headers['content-length'] } : { 'Transfer-Encoding': 'chunked' }) } });
    let bytes = 0, over = false;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > cfg.maxUploadBytes && !over) { over = true; req.unpipe(up); up.destroy(); send(req, res, 413, { error: 'Datei zu gross' }, { Connection: 'close' }); done(); req.resume(); }
    });
    req.pipe(up);
    up.on('response', r => {
      const parts = [];
      r.on('data', c => parts.push(c));
      r.on('end', () => {
        if (over) return;
        const text = Buffer.concat(parts).toString('utf8').trim();
        if (r.statusCode !== 200) { log(`kubo add: HTTP ${r.statusCode}`); return done(send(req, res, 502, { error: `Knoten antwortet mit HTTP ${r.statusCode}` }), bytes); }
        const lines = text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
        if (lines.length !== 1 || !lines[0] || !CID_RE.test(lines[0].Hash || '')) return done(send(req, res, 400, { error: 'genau eine Datei je Anfrage' }), bytes);
        const { Name, Hash, Size } = lines[0];
        done(send(req, res, 200, { Name, Hash, Size }), bytes);
      });
    });
    up.on('error', err => { if (!over && !res.headersSent) { log(`kubo add: ${err.code || err.message}`); done(send(req, res, 502, { error: 'Knoten nicht erreichbar' }), bytes); } });
  }

  // POST /api/v0/pin/ls?arg=<cid>: nur rekursive Pins dieser einen CID
  function pinLs(req, res, url, done) {
    const cid = url.searchParams.get('arg') || '';
    if (!CID_RE.test(cid)) return done(send(req, res, 400, { error: 'CID ungueltig' }));
    req.resume();
    const up = upstream(api, `/api/v0/pin/ls?arg=${cid}&type=recursive`, { method: 'POST', auth: cfg.kuboApiSecret });
    up.on('response', r => {
      const parts = [];
      r.on('data', c => parts.push(c));
      r.on('end', () => {
        let j = null; try { j = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* unten */ }
        // Kubo meldet "nicht gepinnt" als HTTP 500 mit Fehlertext; das ist hier ein gewoehnliches Ergebnis
        if (r.statusCode === 200 && j && j.Keys) return done(send(req, res, 200, { Keys: { [cid]: { Type: j.Keys[cid]?.Type || null } } }));
        if (j && /not pinned/i.test(j.Message || '')) return done(send(req, res, 200, { Keys: {} }));
        done(send(req, res, 502, { error: `Knoten antwortet mit HTTP ${r.statusCode}` }));
      });
    });
    up.on('error', () => done(send(req, res, 502, { error: 'Knoten nicht erreichbar' })));
    up.end();
  }

  // GET|HEAD /ipfs/<cid>: nur eine CID ohne Unterpfad; Range fuer grosse Pakete
  function gateway(req, res, cid, url, done) {
    const q = new URLSearchParams();
    const name = url.searchParams.get('filename');
    if (name !== null) { if (!FILENAME_RE.test(name)) return done(send(req, res, 400, { error: 'Dateiname ungueltig' })); q.set('filename', name); }
    if (url.searchParams.get('download') === 'true') q.set('download', 'true');
    const headers = {};
    for (const k of ['range', 'if-none-match']) if (req.headers[k]) headers[k] = req.headers[k];
    const up = upstream(gw, `/ipfs/${cid}${q.toString() ? '?' + q : ''}`, { method: req.method, headers });
    up.on('response', r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.statusCode !== 304) { r.resume(); return done(send(req, res, 502, { error: 'unerwartete Weiterleitung' })); }
      const h = { ...baseHeaders(req), 'Content-Security-Policy': "default-src 'none'; sandbox" };
      delete h['Cache-Control'];
      for (const k of GATEWAY_HEADERS) if (r.headers[k] !== undefined) h[k] = r.headers[k];
      res.writeHead(r.statusCode, h);
      let bytes = 0;
      r.on('data', c => { bytes += c.length; });
      r.pipe(res);
      r.on('end', () => done(undefined, bytes));
    });
    up.on('error', () => { if (!res.headersSent) done(send(req, res, 502, { error: 'Gateway nicht erreichbar' })); });
    up.end();
  }

  function handler(req, res) {
    const started = process.hrtime.bigint();
    let route = 'other', finished = false;
    const done = (_, bytes = 0) => {
      if (finished) return; finished = true;
      const line = () => log(`${new Date().toISOString()} ${req.method} ${route} ${res.statusCode} ${Number(process.hrtime.bigint() - started) / 1e6 | 0}ms ${bytes}B`);
      if (res.writableFinished) line(); else res.on('finish', line);
    };
    let url;
    try { url = new URL(req.url, 'http://proxy.invalid'); } catch { route = 'bad'; done(send(req, res, 400, { error: 'Adresse ungueltig' })); return; }
    const ip = req.socket.remoteAddress || '?';
    const origin = req.headers.origin;

    if (req.method === 'OPTIONS') {
      route = 'preflight';
      if (!origin || !cfg.allowedOrigins.includes(origin)) return done(send(req, res, 403, { error: 'Herkunft nicht erlaubt' }));
      res.writeHead(204, { ...baseHeaders(req), 'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range', 'Access-Control-Max-Age': '600' });
      res.end();
      return done();
    }
    if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) { route = 'healthz'; return done(send(req, res, 200, 'ok')); }

    const isAdd = url.pathname === '/api/v0/add', isPin = url.pathname === '/api/v0/pin/ls';
    if ((isAdd || isPin) && req.method === 'POST') {
      route = isAdd ? 'add' : 'pin-ls';
      if (blocked(ip)) { req.resume(); return done(send(req, res, 429, { error: 'zu viele Fehlversuche, spaeter erneut' }, { 'Retry-After': '600' })); }
      if (!publishAuthorized(req)) {
        failed(ip); req.resume();
        return done(send(req, res, 401, { error: 'Anmeldung erforderlich' }, { 'WWW-Authenticate': 'Basic realm="beat-architekt-ipfs", charset="UTF-8"' }));
      }
      return isAdd ? add(req, res, done) : pinLs(req, res, url, done);
    }
    const m = /^\/ipfs\/([^/]+)$/.exec(url.pathname);
    if (m && (req.method === 'GET' || req.method === 'HEAD')) {
      route = 'gateway';
      if (!CID_RE.test(m[1])) return done(send(req, res, 400, { error: 'CID ungueltig' }));
      if (cfg.gatewayToken) {
        if (blocked(ip)) return done(send(req, res, 429, { error: 'zu viele Fehlversuche, spaeter erneut' }, { 'Retry-After': '600' }));
        if (!gatewayAuthorized(req)) { failed(ip); return done(send(req, res, 401, { error: 'Token erforderlich' }, { 'WWW-Authenticate': 'Bearer realm="beat-architekt-ipfs"' })); }
      }
      return gateway(req, res, m[1], url, done);
    }
    req.resume();
    done(send(req, res, 404, { error: 'nicht gefunden' }));
  }

  const server = tls
    ? https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey), minVersion: 'TLSv1.2' }, handler)
    : http.createServer(handler);
  server.headersTimeout = 20_000;
  server.requestTimeout = 30 * 60_000; // grosse Pakete ueber langsame Leitungen
  const sockets = new Set();
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return { server, sockets, failures };
}

// Startet den Proxy; liefert { port, close } (auch fuer Tests)
function startProxy(cfgIn) {
  const cfg = { ...cfgIn };
  validateConfig(cfg);
  const { server, sockets } = createProxy(cfg);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => {
      server.off('error', reject);
      resolve({
        port: server.address().port,
        server,
        close: () => new Promise(r => { for (const s of sockets) s.destroy(); server.close(() => r()); })
      });
    });
  });
}

// Fuer den Healthcheck im Container: GET /healthz an die eigene Adresse
function healthcheck(env = process.env) {
  const port = Number(env.PROXY_PORT ?? 8443), lib = env.TLS_CERT_FILE ? https : http;
  // Nur die eigene Loopback-Adresse; das Zertifikat lautet auf den oeffentlichen Namen, daher hier ohne Namenspruefung
  const req = lib.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 3000, rejectUnauthorized: false }, r => process.exit(r.statusCode === 200 ? 0 : 1));
  req.on('error', () => process.exit(1));
  req.on('timeout', () => { req.destroy(); process.exit(1); });
}

module.exports = { startProxy, loadConfig, validateConfig, CID_RE, ADD_PARAMS };

if (require.main === module) {
  if (process.argv.includes('--healthcheck')) { healthcheck(); }
  else {
    let cfg;
    try { cfg = loadConfig(); } catch (e) { process.stderr.write(e.message + '\n'); process.exit(2); }
    startProxy(cfg).then(p => {
      process.stdout.write(`Auslieferungs-Proxy: ${cfg.tlsCert ? 'https' : 'http'}://${cfg.host}:${p.port}  ->  Kubo-API ${new URL(cfg.kuboApi).host}, Gateway ${new URL(cfg.kuboGateway).host}` +
        `${cfg.gatewayToken ? ' (Gateway mit Token)' : ''}\n`);
      const stop = () => p.close().then(() => process.exit(0));
      process.on('SIGTERM', stop); process.on('SIGINT', stop);
    }).catch(e => { process.stderr.write(`Start fehlgeschlagen: ${e.message}\n`); process.exit(1); });
  }
}
