#!/usr/bin/env node
'use strict';
// Beat Architekt (Phase 49): KI-Proxy vor der Anthropic-API.
//
// Der Anthropic-Schluessel bleibt auf dem Server. Der Browser kennt nur die Adresse dieses Proxys und ein eigenes Login.
// Freigegeben sind nur:
//   POST /v1/messages   eine Anfrage an Claude (Basic-Auth); Modell, Denkaufwand und Token-Obergrenze setzt der Proxy
//   GET  /healthz       Lebenszeichen ohne Inhalt
// Alles andere: 404 (andere Pfade) bzw. 405 (andere Methoden auf /v1/messages). Keine Abhaengigkeiten ausser Node (ab 18).
//
// Konfiguration ueber Umgebungsvariablen (Geheimnisse wahlweise als Datei: NAME_FILE=/pfad):
//   AI_PROXY_HOST (127.0.0.1), AI_PROXY_PORT (8444), TLS_CERT_FILE, TLS_KEY_FILE, ALLOW_PLAIN_HTTP (nur hinter eigenem TLS)
//   AI_USER, AI_PASSWORD, ANTHROPIC_API_KEY, ALLOWED_ORIGINS
//   AI_MODEL (claude-opus-5-5), AI_MAX_TOKENS (16000), AI_EFFORT (medium), AI_FALLBACKS (default | off)
//   AI_RATE_PER_MIN (10), AI_RATE_PER_DAY (300), AI_MAX_BODY_KB (64), AI_UPSTREAM_TIMEOUT_S (120)
//   ANTHROPIC_BASE_URL (https://api.anthropic.com; eine andere Adresse nur mit AI_UPSTREAM_TEST=1, fuer Tests mit Attrappe)
//
// Protokoll: eine Zeile je Anfrage mit Methode, Route, Status, Dauer, Bytes, Modell und Token-Zahlen.
// Keine IP-Adressen, keine Prompts, keine Antworten, keine Zugangsdaten (DSGVO/revDSG).

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');

const ANTHROPIC_API = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2026-10-21';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const OBVIOUS_USERS = new Set(['admin', 'administrator', 'root', 'ipfs', 'kubo', 'user', 'test', 'publish', 'upload', 'guest', 'operator',
  'claude', 'anthropic', 'openai', 'api', 'apikey', 'proxy', 'ki', 'ai', 'llm', 'hier-eigenen-namen-eintragen']);
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const AUTH_MAX_FAILURES = 10, AUTH_WINDOW_MS = 10 * 60 * 1000;
// Erlaubte Felder im Anfrage-Body; alles andere (model, stream, temperature, tools ...) lehnt der Proxy ab
const BODY_FIELDS = new Set(['messages', 'max_tokens', 'system']);
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

function secret(env, name) {
  const file = env[name + '_FILE'];
  if (file) return fs.readFileSync(file, 'utf8').trim();
  return (env[name] || '').trim();
}
const flag = v => /^(1|true|yes|on)$/i.test(v || '');

function loadConfig(env = process.env) {
  const cfg = {
    host: env.AI_PROXY_HOST || '127.0.0.1',
    port: Number(env.AI_PROXY_PORT ?? 8444),
    tlsCert: env.TLS_CERT_FILE || '',
    tlsKey: env.TLS_KEY_FILE || '',
    allowPlainHttp: flag(env.ALLOW_PLAIN_HTTP),
    user: (env.AI_USER || '').trim(),
    password: secret(env, 'AI_PASSWORD'),
    apiKey: secret(env, 'ANTHROPIC_API_KEY'),
    model: (env.AI_MODEL || 'claude-opus-5-5').trim(),
    maxTokens: Number(env.AI_MAX_TOKENS || 16000),
    effort: (env.AI_EFFORT || 'medium').trim(),
    fallbacks: !/^(off|0|false|no)$/i.test(env.AI_FALLBACKS || 'default'),
    ratePerMin: Number(env.AI_RATE_PER_MIN || 10),
    ratePerDay: Number(env.AI_RATE_PER_DAY || 300),
    maxBodyBytes: Number(env.AI_MAX_BODY_KB || 64) * 1024,
    upstreamTimeoutMs: Number(env.AI_UPSTREAM_TIMEOUT_S || 120) * 1000,
    upstream: (env.ANTHROPIC_BASE_URL || ANTHROPIC_API).replace(/\/+$/, ''),
    upstreamTest: flag(env.AI_UPSTREAM_TEST),
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  };
  validateConfig(cfg);
  return cfg;
}

// Unsichere Einstellungen fuehren zum Abbruch beim Start, nicht zu einer Warnung im Protokoll
function validateConfig(cfg) {
  const errors = [];
  if (!Number.isInteger(cfg.port) || cfg.port < 0 || cfg.port > 65535) errors.push('AI_PROXY_PORT ungueltig');
  if (!cfg.user) errors.push('AI_USER fehlt');
  else if (OBVIOUS_USERS.has(cfg.user.toLowerCase()) || cfg.user.length < 6) errors.push('AI_USER ist zu naheliegend (mindestens 6 Zeichen, nicht admin/root/claude ...)');
  else if (cfg.user.includes(':')) errors.push('AI_USER darf keinen Doppelpunkt enthalten');
  if ((cfg.password || '').length < 16) errors.push('AI_PASSWORD fehlt oder hat weniger als 16 Zeichen');
  if (!cfg.apiKey) errors.push('ANTHROPIC_API_KEY fehlt');
  else if (cfg.apiKey === cfg.password) errors.push('AI_PASSWORD darf nicht der Anthropic-Schluessel sein');
  if (!/^[a-z0-9][a-z0-9.-]{2,80}$/.test(cfg.model || '')) errors.push('AI_MODEL ungueltig');
  if (!Number.isInteger(cfg.maxTokens) || cfg.maxTokens < 1 || cfg.maxTokens > 128000) errors.push('AI_MAX_TOKENS: ganze Zahl von 1 bis 128000');
  if (!EFFORTS.has(cfg.effort)) errors.push(`AI_EFFORT: eines von ${[...EFFORTS].join(', ')}`);
  if (!Number.isInteger(cfg.ratePerMin) || cfg.ratePerMin < 1) errors.push('AI_RATE_PER_MIN: ganze Zahl ab 1');
  if (!Number.isInteger(cfg.ratePerDay) || cfg.ratePerDay < 1) errors.push('AI_RATE_PER_DAY: ganze Zahl ab 1');
  if (!(cfg.maxBodyBytes >= 1024)) errors.push('AI_MAX_BODY_KB ungueltig');
  if (!(cfg.upstreamTimeoutMs >= 1000)) errors.push('AI_UPSTREAM_TIMEOUT_S ungueltig');
  if (!!cfg.tlsCert !== !!cfg.tlsKey) errors.push('TLS_CERT_FILE und TLS_KEY_FILE nur zusammen angeben');
  if (!cfg.tlsCert && !LOOPBACK.has(cfg.host) && !cfg.allowPlainHttp)
    errors.push(`ohne TLS nur auf 127.0.0.1 lauschen (AI_PROXY_HOST=${cfg.host}); hinter einem eigenen TLS-Terminator ALLOW_PLAIN_HTTP=1 setzen`);
  // Der Schluessel geht nur an Anthropic; eine andere Gegenstelle (Attrappe) nur ausdruecklich fuer Tests
  try {
    const u = new URL(cfg.upstream);
    if (u.username || u.password || u.search || u.hash) errors.push('ANTHROPIC_BASE_URL: ohne Zugangsdaten, Query oder Fragment');
    else if (!cfg.upstreamTest && cfg.upstream !== ANTHROPIC_API) errors.push(`ANTHROPIC_BASE_URL: nur ${ANTHROPIC_API} (andere Gegenstellen nur mit AI_UPSTREAM_TEST=1)`);
    else if (!/^https?:$/.test(u.protocol)) errors.push('ANTHROPIC_BASE_URL: nur http(s)');
  } catch { errors.push('ANTHROPIC_BASE_URL ist keine Adresse'); }
  for (const o of cfg.allowedOrigins || []) if (!/^https?:\/\/[^/]+$/.test(o)) errors.push(`ALLOWED_ORIGINS: "${o}" ist keine Herkunft (Schema://Host[:Port])`);
  if (errors.length) { const e = new Error('Konfiguration abgelehnt:\n- ' + errors.join('\n- ')); e.code = 'EBADCONFIG'; throw e; }
}

// Vergleich in konstanter Zeit, auch bei unterschiedlicher Laenge (Hash vorab)
function safeEqual(a, b) {
  const h = s => crypto.createHash('sha256').update(String(s), 'utf8').digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

// Inhalt einer Nachricht: Text oder Liste von Bloecken (text, image ...); Struktur prueft danach Anthropic
function validContent(c) {
  if (typeof c === 'string') return c.length > 0;
  return Array.isArray(c) && c.length > 0 && c.every(b => b && typeof b === 'object' && !Array.isArray(b) && typeof b.type === 'string');
}

// Body pruefen; liefert eine Fehlermeldung oder null
function checkBody(body, maxTokens) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'JSON-Objekt erwartet';
  const extra = Object.keys(body).filter(k => !BODY_FIELDS.has(k));
  if (extra.length) return `Feld nicht erlaubt: ${extra.slice(0, 5).join(', ')} (Modell und Parameter setzt der Proxy)`;
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 100) return 'messages: 1 bis 100 Nachrichten';
  for (const m of body.messages) {
    if (!m || typeof m !== 'object' || (m.role !== 'user' && m.role !== 'assistant') || !validContent(m.content)) return 'messages: jede Nachricht mit role user/assistant und Inhalt';
    if (Object.keys(m).some(k => k !== 'role' && k !== 'content')) return 'messages: nur role und content';
  }
  if (body.messages[body.messages.length - 1].role !== 'user') return 'messages: die letzte Nachricht muss von user sein';
  if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1) return 'max_tokens: ganze Zahl ab 1';
  if (body.max_tokens > maxTokens) return `max_tokens: hoechstens ${maxTokens}`;
  if (body.system !== undefined && !(typeof body.system === 'string' || (Array.isArray(body.system) && body.system.every(b => b && b.type === 'text' && typeof b.text === 'string'))))
    return 'system: Text oder Liste von Textbloecken';
  return null;
}

function createProxy(cfg) {
  const failures = new Map(); // IP -> { count, since }; nur im Speicher, nur fuer die Sperre
  const usage = new Map();    // Login -> { minute: [Zeitpunkte], day: 'JJJJ-MM-TT', dayCount }
  const tls = !!cfg.tlsCert;
  const up = new URL(cfg.upstream);
  const log = cfg.log || (line => process.stdout.write(line + '\n'));
  const now = cfg.now || Date.now;

  function blocked(ip) {
    const f = failures.get(ip);
    if (!f) return false;
    if (now() - f.since > AUTH_WINDOW_MS) { failures.delete(ip); return false; }
    return f.count >= AUTH_MAX_FAILURES;
  }
  function failed(ip) {
    const f = failures.get(ip);
    if (!f || now() - f.since > AUTH_WINDOW_MS) failures.set(ip, { count: 1, since: now() });
    else f.count++;
    if (failures.size > 10000) failures.delete(failures.keys().next().value);
  }

  // Liefert den Benutzernamen bei gueltigem Login, sonst null
  function authorized(req) {
    const m = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.headers.authorization || '');
    if (!m) return null;
    const raw = Buffer.from(m[1], 'base64').toString('utf8'), i = raw.indexOf(':');
    if (i < 0) return null;
    const userOk = safeEqual(raw.slice(0, i), cfg.user), passOk = safeEqual(raw.slice(i + 1), cfg.password);
    return userOk && passOk ? cfg.user : null;
  }

  // Gleitendes Minutenfenster und Tageskontingent (UTC) je Login; liefert Sekunden bis zum naechsten Versuch oder 0
  function rateLimited(login) {
    const t = now(), day = new Date(t).toISOString().slice(0, 10);
    let u = usage.get(login);
    if (!u) usage.set(login, u = { minute: [], day, dayCount: 0 });
    if (u.day !== day) { u.day = day; u.dayCount = 0; }
    u.minute = u.minute.filter(x => t - x < 60_000);
    if (u.dayCount >= cfg.ratePerDay) return Math.max(1, Math.ceil((Date.parse(day + 'T00:00:00Z') + 86_400_000 - t) / 1000));
    if (u.minute.length >= cfg.ratePerMin) return Math.max(1, Math.ceil((u.minute[0] + 60_000 - t) / 1000));
    u.minute.push(t); u.dayCount++;
    return 0;
  }

  function baseHeaders(req) {
    const h = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
    if (tls) h['Strict-Transport-Security'] = 'max-age=31536000';
    const origin = req.headers.origin;
    if (origin && cfg.allowedOrigins.includes(origin))
      Object.assign(h, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Expose-Headers': 'Retry-After' });
    return h;
  }
  function send(req, res, status, body, extra = {}) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { ...baseHeaders(req), 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', ...extra });
    res.end(req.method === 'HEAD' ? undefined : text);
  }
  // Fehlerform wie bei Anthropic, damit die App nur eine Form auswerten muss
  const fail = (req, res, status, type, message, extra) => send(req, res, status, { type: 'error', error: { type, message } }, extra);

  // Body mit Groessenlimit lesen; ruft cb(err, buffer)
  function readBody(req, cb) {
    const declared = Number(req.headers['content-length']);
    if (declared > cfg.maxBodyBytes) { req.resume(); return cb('too_large'); }
    const parts = []; let bytes = 0, over = false;
    req.on('data', c => {
      if (over) return;
      bytes += c.length;
      if (bytes > cfg.maxBodyBytes) { over = true; parts.length = 0; return cb('too_large'); }
      parts.push(c);
    });
    req.on('end', () => { if (!over) cb(null, Buffer.concat(parts)); });
    req.on('error', () => { if (!over) { over = true; cb('aborted'); } });
  }

  // Anfrage an Anthropic; Schluessel, Version, Modell und Denkaufwand setzt nur der Proxy
  function forward(req, res, body, done) {
    const payload = Buffer.from(JSON.stringify({
      model: cfg.model,
      max_tokens: body.max_tokens,
      ...(body.system !== undefined ? { system: body.system } : {}),
      messages: body.messages,
      output_config: { effort: cfg.effort },
      ...(cfg.fallbacks ? { fallbacks: 'default' } : {})
    }), 'utf8');
    const headers = {
      'content-type': 'application/json',
      'content-length': payload.length,
      'x-api-key': cfg.apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      ...(cfg.fallbacks ? { 'anthropic-beta': FALLBACK_BETA } : {})
    };
    const lib = up.protocol === 'https:' ? https : http;
    const r0 = lib.request({ protocol: up.protocol, hostname: up.hostname, port: up.port, method: 'POST',
      path: up.pathname.replace(/\/$/, '') + '/v1/messages', headers });
    let settled = false;
    const finish = (fn) => { if (settled) return; settled = true; clearTimeout(timer); fn(); };
    const timer = setTimeout(() => finish(() => { r0.destroy(); done(fail(req, res, 504, 'timeout_error', 'Anthropic antwortet nicht rechtzeitig')); }), cfg.upstreamTimeoutMs);
    r0.on('response', r => {
      const parts = []; let bytes = 0;
      r.on('data', c => { bytes += c.length; if (bytes <= MAX_RESPONSE_BYTES) parts.push(c); });
      r.on('end', () => finish(() => {
        if (bytes > MAX_RESPONSE_BYTES) return done(fail(req, res, 502, 'api_error', 'Antwort zu gross'));
        const text = Buffer.concat(parts).toString('utf8');
        let json = null; try { json = JSON.parse(text); } catch { /* unten */ }
        if (!json || typeof json !== 'object') return done(fail(req, res, 502, 'api_error', `Anthropic antwortet mit HTTP ${r.statusCode} ohne JSON`));
        const extra = {};
        if (r.headers['retry-after'] && /^\d{1,6}$/.test(r.headers['retry-after'])) extra['Retry-After'] = r.headers['retry-after'];
        // Nur Metadaten ins Protokoll: tatsaechliches Modell und Token-Zahlen
        const meta = json.type === 'message'
          ? { model: json.model, tin: json.usage?.input_tokens, tout: json.usage?.output_tokens, stop: json.stop_reason }
          : { err: json.error?.type };
        done(send(req, res, r.statusCode, json, extra), bytes, meta);
      }));
      r.on('error', () => finish(() => done(fail(req, res, 502, 'api_error', 'Verbindung zu Anthropic abgebrochen'))));
    });
    r0.on('error', () => finish(() => done(fail(req, res, 502, 'api_error', 'Anthropic nicht erreichbar'))));
    r0.end(payload);
  }

  function handler(req, res) {
    const started = process.hrtime.bigint();
    let route = 'other', finished = false;
    const done = (_, bytes = 0, meta = {}) => {
      if (finished) return; finished = true;
      const m = Object.entries(meta).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}=${String(v).replace(/[^\w.-]/g, '')}`).join('');
      const line = () => log(`${new Date().toISOString()} ${req.method} ${route} ${res.statusCode} ${Number(process.hrtime.bigint() - started) / 1e6 | 0}ms ${bytes}B${m}`);
      if (res.writableFinished) line(); else res.on('finish', line);
    };
    let url;
    try { url = new URL(req.url, 'http://proxy.invalid'); } catch { route = 'bad'; req.resume(); done(fail(req, res, 400, 'invalid_request_error', 'Adresse ungueltig')); return; }
    const ip = req.socket.remoteAddress || '?';
    const origin = req.headers.origin;

    if (req.method === 'OPTIONS') {
      route = 'preflight';
      if (!origin || !cfg.allowedOrigins.includes(origin)) return done(fail(req, res, 403, 'permission_error', 'Herkunft nicht erlaubt'));
      res.writeHead(204, { ...baseHeaders(req), 'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' });
      res.end();
      return done();
    }
    if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) { route = 'healthz'; return done(send(req, res, 200, 'ok')); }
    if (url.pathname !== '/v1/messages') { req.resume(); return done(fail(req, res, 404, 'not_found_error', 'nicht gefunden')); }
    route = 'messages';
    if (req.method !== 'POST') { req.resume(); return done(fail(req, res, 405, 'invalid_request_error', 'nur POST', { Allow: 'POST, OPTIONS' })); }
    if (url.search) { req.resume(); return done(fail(req, res, 400, 'invalid_request_error', 'keine Parameter in der Adresse')); }

    if (blocked(ip)) { req.resume(); return done(fail(req, res, 429, 'rate_limit_error', 'zu viele Fehlversuche, spaeter erneut', { 'Retry-After': '600' })); }
    const login = authorized(req);
    if (!login) {
      failed(ip); req.resume();
      return done(fail(req, res, 401, 'authentication_error', 'Anmeldung erforderlich', { 'WWW-Authenticate': 'Basic realm="beat-architekt-ki", charset="UTF-8"' }));
    }
    if (!/^application\/json(;|$)/i.test(req.headers['content-type'] || '')) { req.resume(); return done(fail(req, res, 415, 'invalid_request_error', 'application/json erwartet')); }

    readBody(req, (err, buf) => {
      if (err === 'too_large') return done(fail(req, res, 413, 'request_too_large', `Anfrage groesser als ${cfg.maxBodyBytes / 1024 | 0} KiB`, { Connection: 'close' }));
      if (err) return done();
      let body;
      try { body = JSON.parse(buf.toString('utf8')); } catch { return done(fail(req, res, 400, 'invalid_request_error', 'kein gueltiges JSON'), buf.length); }
      const problem = checkBody(body, cfg.maxTokens);
      if (problem) return done(fail(req, res, 400, 'invalid_request_error', problem), buf.length);
      const wait = rateLimited(login);
      if (wait) return done(fail(req, res, 429, 'rate_limit_error', 'Kontingent erschoepft, spaeter erneut', { 'Retry-After': String(wait) }), buf.length);
      forward(req, res, body, done);
    });
  }

  const server = tls
    ? https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey), minVersion: 'TLSv1.2' }, handler)
    : http.createServer(handler);
  server.headersTimeout = 20_000;
  server.requestTimeout = cfg.upstreamTimeoutMs + 30_000;
  const sockets = new Set();
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return { server, sockets };
}

// Startet den Proxy; liefert { port, server, close } (auch fuer Tests)
function startProxy(cfgIn) {
  const cfg = {
    model: 'claude-opus-5-5', maxTokens: 16000, effort: 'medium', fallbacks: true, ratePerMin: 10, ratePerDay: 300,
    maxBodyBytes: 64 * 1024, upstreamTimeoutMs: 120_000, upstream: ANTHROPIC_API, upstreamTest: false, allowedOrigins: [], tlsCert: '', tlsKey: '',
    ...cfgIn
  };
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
  const port = Number(env.AI_PROXY_PORT ?? 8444), lib = env.TLS_CERT_FILE ? https : http;
  // Nur die eigene Loopback-Adresse; das Zertifikat lautet auf den oeffentlichen Namen, daher hier ohne Namenspruefung
  const req = lib.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 3000, rejectUnauthorized: false }, r => process.exit(r.statusCode === 200 ? 0 : 1));
  req.on('error', () => process.exit(1));
  req.on('timeout', () => { req.destroy(); process.exit(1); });
}

module.exports = { startProxy, loadConfig, validateConfig, checkBody, ANTHROPIC_VERSION, FALLBACK_BETA };

if (require.main === module) {
  if (process.argv.includes('--healthcheck')) { healthcheck(); }
  else {
    let cfg;
    try { cfg = loadConfig(); } catch (e) { process.stderr.write(e.message + '\n'); process.exit(2); }
    startProxy(cfg).then(p => {
      process.stdout.write(`KI-Proxy: ${cfg.tlsCert ? 'https' : 'http'}://${cfg.host}:${p.port}  ->  ${new URL(cfg.upstream).host} ` +
        `(Modell ${cfg.model}, Aufwand ${cfg.effort}, max_tokens ${cfg.maxTokens}, ${cfg.ratePerMin}/min, ${cfg.ratePerDay}/Tag${cfg.fallbacks ? ', Server-Fallbacks an' : ''})\n`);
      const stop = () => p.close().then(() => process.exit(0));
      process.on('SIGTERM', stop); process.on('SIGINT', stop);
    }).catch(e => { process.stderr.write(`Start fehlgeschlagen: ${e.message}\n`); process.exit(1); });
  }
}
