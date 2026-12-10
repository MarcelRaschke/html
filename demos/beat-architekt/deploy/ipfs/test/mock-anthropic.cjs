#!/usr/bin/env node
'use strict';
// Beat Architekt (Phase 49): Attrappe der Anthropic-Messages-API fuer Tests und CI. Nie produktiv einsetzen.
//
// Prueft, was der KI-Proxy sendet (Schluessel, anthropic-version, Modell, Denkaufwand), und antwortet wie die echte API:
// zuerst ein Denkblock ohne Text, danach der Textblock mit einem Pattern als JSON. Enthaelt der Prompt "VERWEIGERN",
// antwortet sie mit stop_reason "refusal".
//
// Protokoll: eine Zeile je Anfrage mit den Pruefergebnissen, nie Schluessel oder Prompt.
//   MOCK_PORT (8099), MOCK_HOST (0.0.0.0), MOCK_API_KEY bzw. MOCK_API_KEY_FILE

const http = require('http');
const fs = require('fs');

const PATTERN = {
  name: 'Attrappe Nachtfahrt',
  genre: 'techno',
  grid: {
    kick:   [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    snare:  [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    clap:   [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1],
    hihat:  [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
    perc:   [0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0],
    bass:   [0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1],
    fx:     [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    shaker: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
  }
};
// Dieselbe Antwort passt fuer Generate (grid) und Remix (Spuren auf oberster Ebene)
const PATTERN_TEXT = JSON.stringify({ ...PATTERN, ...PATTERN.grid });

function startMock({ host = '127.0.0.1', port = 0, apiKey, log = () => {} } = {}) {
  if (!apiKey) throw new Error('apiKey fehlt');
  const received = [];
  const state = { model: null, status: null };

  const server = http.createServer((req, res) => {
    const parts = [];
    req.on('data', c => parts.push(c));
    req.on('end', () => {
      const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      const err = (status, type, message) => reply(status, { type: 'error', error: { type, message } });
      let body = null;
      try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* unten */ }
      const prompt = body && Array.isArray(body.messages) ? JSON.stringify(body.messages) : '';
      const seen = {
        path: req.url, method: req.method,
        keyOk: req.headers['x-api-key'] === apiKey,
        version: req.headers['anthropic-version'] || null,
        beta: req.headers['anthropic-beta'] || null,
        model: body?.model ?? null,
        effort: body?.output_config?.effort ?? null,
        maxTokens: body?.max_tokens ?? null,
        fallbacks: body?.fallbacks ?? null,
        fields: body ? Object.keys(body).sort() : [],
        promptChars: prompt.length
      };
      received.push(seen);
      log(`mock: ${req.method} ${req.url} key=${seen.keyOk ? 'ok' : 'falsch'} version=${seen.version} beta=${seen.beta} model=${seen.model} effort=${seen.effort} max_tokens=${seen.maxTokens} fallbacks=${seen.fallbacks}`);

      if (req.method !== 'POST' || req.url !== '/v1/messages') return err(404, 'not_found_error', 'nicht gefunden');
      if (!seen.keyOk) return err(401, 'authentication_error', 'invalid x-api-key');
      if (!seen.version) return err(400, 'invalid_request_error', 'anthropic-version header is required');
      if (!body || !seen.model || !Array.isArray(body.messages)) return err(400, 'invalid_request_error', 'model und messages erforderlich');
      if (state.status) return err(state.status, state.status === 529 ? 'overloaded_error' : 'api_error', 'Attrappe: erzwungener Fehler');
      const model = state.model || seen.model;
      const usage = { input_tokens: Math.ceil(prompt.length / 4), output_tokens: 120 };
      if (/VERWEIGERN/.test(prompt)) {
        return reply(200, { id: 'msg_attrappe_refusal', type: 'message', role: 'assistant', model, content: [], stop_reason: 'refusal', stop_sequence: null, usage });
      }
      reply(200, {
        id: 'msg_attrappe_' + received.length, type: 'message', role: 'assistant', model,
        content: [{ type: 'thinking', thinking: '', signature: 'attrappe' }, { type: 'text', text: PATTERN_TEXT }],
        stop_reason: 'end_turn', stop_sequence: null, usage
      });
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve({
        port: server.address().port, server, received, state,
        close: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); })
      });
    });
  });
}

module.exports = { startMock, PATTERN };

if (require.main === module) {
  const env = process.env;
  const apiKey = env.MOCK_API_KEY_FILE ? fs.readFileSync(env.MOCK_API_KEY_FILE, 'utf8').trim() : (env.MOCK_API_KEY || '').trim();
  startMock({ host: env.MOCK_HOST || '0.0.0.0', port: Number(env.MOCK_PORT || 8099), apiKey, log: l => process.stdout.write(l + '\n') })
    .then(m => process.stdout.write(`Anthropic-Attrappe auf Port ${m.port}\n`))
    .catch(e => { process.stderr.write(`Start fehlgeschlagen: ${e.message}\n`); process.exit(1); });
}
