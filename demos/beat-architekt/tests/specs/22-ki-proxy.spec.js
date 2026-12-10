// Phase 49: KI-Proxy. Der Anthropic-Schluessel bleibt auf dem Server (deploy/ipfs/ai-proxy.cjs); davor eine Attrappe der
// Messages-API (deploy/ipfs/test/mock-anthropic.cjs). Abnahme: der Schluessel taucht in keiner Browser-Anfrage, keinem
// Speicher und keinem Datenexport auf; ohne Anmeldung 401; andere Wege, Methoden, Felder, Token- und Kontingent-
// Ueberschreitungen werden abgelehnt; der Proxy sendet anthropic-version.
const { test, expect } = require('../helpers');
const crypto = require('crypto');
const { startProxy, validateConfig, ANTHROPIC_VERSION, FALLBACK_BETA } = require('../../deploy/ipfs/ai-proxy.cjs');
const { startMock, PATTERN } = require('../../deploy/ipfs/test/mock-anthropic.cjs');

const USER = 'jj_nachtfahrt_49';
const PASSWORD = crypto.randomBytes(18).toString('base64');
const API_KEY = 'sk-ant-attrappe-' + crypto.randomBytes(16).toString('hex');
const ORIGIN = `http://127.0.0.1:${Number(process.env.BA_TEST_PORT || 8090)}`;
const PROMPT = 'Techno Nachtfahrt Phase49-Prompt';
const basic = (u, p) => 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64');
const AUTH = basic(USER, PASSWORD);
const OK_BODY = { max_tokens: 200, messages: [{ role: 'user', content: PROMPT }] };

let mock, proxy, logs;

async function newProxy(extra = {}) {
  const lines = [];
  const p = await startProxy({ host: '127.0.0.1', port: 0, user: USER, password: PASSWORD, apiKey: API_KEY,
    upstream: `http://127.0.0.1:${mock.port}`, upstreamTest: true, allowedOrigins: [ORIGIN], log: l => lines.push(l), ...extra });
  return { ...p, url: `http://127.0.0.1:${p.port}`, lines };
}

function post(base, body, headers = {}) {
  return fetch(`${base}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: AUTH, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body) });
}

test.describe('KI-Proxy (Phase 49)', () => {
  test.beforeAll(async () => { mock = await startMock({ apiKey: API_KEY }); });
  test.afterAll(async () => { if (mock) await mock.close(); });
  // Je Test ein frischer Proxy: Kontingent und Fehlversuch-Sperre beginnen bei null (auch mit --repeat-each)
  test.beforeEach(async () => {
    mock.state.model = null; mock.state.status = null;
    proxy = await newProxy();
    logs = proxy.lines;
  });
  test.afterEach(async () => { if (proxy) await proxy.close(); proxy = null; });

  test('Zugriff: nur POST /v1/messages mit Anmeldung, nur erlaubte Felder, Groessen begrenzt', async () => {
    const before = mock.received.length;
    // Ohne und mit falscher Anmeldung
    let r = await fetch(`${proxy.url}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(OK_BODY) });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toMatch(/^Basic /);
    expect((await r.json()).error.type).toBe('authentication_error');
    expect((await post(proxy.url, OK_BODY, { authorization: basic(USER, PASSWORD + 'x') })).status).toBe(401);
    expect((await post(proxy.url, OK_BODY, { authorization: basic('admin', PASSWORD) })).status).toBe(401);
    // Andere Methoden und Wege
    for (const method of ['GET', 'PUT', 'DELETE']) {
      r = await fetch(`${proxy.url}/v1/messages`, { method, headers: { authorization: AUTH } });
      expect(r.status, method).toBe(405);
      expect(r.headers.get('allow')).toBe('POST, OPTIONS');
    }
    for (const path of ['/v1/models', '/v1/messages/batches', '/v1/complete', '/', '/v1/messages/../models']) {
      expect((await fetch(`${proxy.url}${path}`, { method: 'POST', headers: { authorization: AUTH } })).status, path).toBe(404);
    }
    expect((await fetch(`${proxy.url}/v1/messages?beta=true`, { method: 'POST', headers: { authorization: AUTH } })).status).toBe(400);
    expect((await post(proxy.url, OK_BODY, { 'content-type': 'text/plain' })).status).toBe(415);
    // Felder: Modell und Parameter setzt nur der Proxy
    const reject = [
      { ...OK_BODY, model: 'claude-opus-4-1' }, { ...OK_BODY, stream: true }, { ...OK_BODY, temperature: 0.5 },
      { ...OK_BODY, top_p: 0.9 }, { ...OK_BODY, tools: [] }, { ...OK_BODY, output_config: { effort: 'max' } },
      { ...OK_BODY, max_tokens: 16001 }, { ...OK_BODY, max_tokens: 0 }, { ...OK_BODY, max_tokens: '100' },
      { max_tokens: 100, messages: [] }, { max_tokens: 100, messages: [{ role: 'system', content: 'x' }] },
      { max_tokens: 100, messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: '{' }] },
      { max_tokens: 100, messages: [{ role: 'user', content: 'a', cache_control: {} }] }
    ];
    for (const body of reject) {
      const res = await post(proxy.url, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).error.type).toBe('invalid_request_error');
    }
    expect((await post(proxy.url, '{kein json')).status).toBe(400);
    // Zu grosser Body: 413, ohne dass er weitergeleitet wird
    const big = { max_tokens: 100, messages: [{ role: 'user', content: 'x'.repeat(70 * 1024) }] };
    expect((await post(proxy.url, big)).status).toBe(413);
    // Nichts davon erreicht Anthropic
    expect(mock.received.length).toBe(before);
    // Preflight nur fuer die eingetragene Herkunft
    r = await fetch(`${proxy.url}/v1/messages`, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' } });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('access-control-allow-headers')).toMatch(/Authorization/);
    r = await fetch(`${proxy.url}/v1/messages`, { method: 'OPTIONS', headers: { origin: 'https://fremd.example', 'access-control-request-method': 'POST' } });
    expect(r.status).toBe(403);
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
    expect((await fetch(`${proxy.url}/healthz`)).status).toBe(200);
  });

  test('Weiterleitung: Schluessel, anthropic-version, Modell und Denkaufwand setzt der Proxy; Protokoll ohne Inhalte', async () => {
    const r = await post(proxy.url, { ...OK_BODY, system: 'Du bist ein Drum-Programmierer.' }, { origin: ORIGIN });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const data = await r.json();
    expect(data.content.map(b => b.type)).toEqual(['thinking', 'text']);
    expect(JSON.parse(data.content[1].text).grid.kick).toEqual(PATTERN.grid.kick);
    const seen = mock.received[mock.received.length - 1];
    expect(seen).toMatchObject({ path: '/v1/messages', method: 'POST', keyOk: true, version: ANTHROPIC_VERSION, beta: FALLBACK_BETA,
      model: 'claude-opus-5-5', effort: 'medium', maxTokens: 200, fallbacks: 'default' });
    expect(seen.fields).toEqual(['fallbacks', 'max_tokens', 'messages', 'model', 'output_config', 'system']);
    expect(ANTHROPIC_VERSION).toBe('2026-10-21');
    // Fehler von Anthropic werden mit Status durchgereicht
    mock.state.status = 529;
    const over = await post(proxy.url, OK_BODY);
    expect(over.status).toBe(529);
    expect((await over.json()).error.type).toBe('overloaded_error');
    mock.state.status = null;
    expect((await post(proxy.url, OK_BODY, { authorization: basic(USER, 'falsch') })).status).toBe(401);
    // Protokoll: Metadaten ja, Inhalte und Geheimnisse nein
    const text = logs.join('\n');
    expect(text).toMatch(/POST messages 200 \d+ms \d+B model=claude-opus-5-5 tin=\d+ tout=120 stop=end_turn/);
    expect(text).toMatch(/POST messages 401 /);
    for (const s of [PROMPT, 'Drum-Programmierer', API_KEY, PASSWORD, USER, '127.0.0.1']) expect(text, s).not.toContain(s);

    // Ohne Server-Fallbacks: weder Beta-Header noch Feld
    const plain = await newProxy({ fallbacks: false, effort: 'high', model: 'claude-sonnet-5-5', maxTokens: 4000 });
    try {
      expect((await post(plain.url, OK_BODY)).status).toBe(200);
      const s2 = mock.received[mock.received.length - 1];
      expect(s2).toMatchObject({ keyOk: true, version: ANTHROPIC_VERSION, beta: null, fallbacks: null, model: 'claude-sonnet-5-5', effort: 'high' });
      expect((await post(plain.url, { ...OK_BODY, max_tokens: 4001 })).status).toBe(400);
    } finally { await plain.close(); }
  });

  test('Kontingent je Login und Sperre nach Fehlversuchen', async () => {
    let t = Date.parse('2026-12-10T12:00:00Z');
    const p = await newProxy({ ratePerMin: 2, ratePerDay: 3, now: () => t });
    try {
      const before = mock.received.length;
      expect((await post(p.url, OK_BODY)).status).toBe(200);
      expect((await post(p.url, OK_BODY)).status).toBe(200);
      let r = await post(p.url, OK_BODY);
      expect(r.status).toBe(429);
      expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await r.json()).error.type).toBe('rate_limit_error');
      // Abgelehnte Anfragen zaehlen nicht und erreichen Anthropic nicht
      expect(mock.received.length).toBe(before + 2);
      t += 61_000;
      expect((await post(p.url, OK_BODY)).status).toBe(200);
      t += 61_000;
      // Tageskontingent (3) erschoepft: Retry-After bis Mitternacht UTC
      r = await post(p.url, OK_BODY);
      expect(r.status).toBe(429);
      expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(11 * 3600);
      t = Date.parse('2026-12-11T00:00:05Z');
      expect((await post(p.url, OK_BODY)).status).toBe(200);
    } finally { await p.close(); }

    // Sperre: nach 10 Fehlversuchen auch mit richtigem Login 429 fuer 10 Minuten
    const q = await newProxy();
    try {
      for (let i = 0; i < 10; i++) expect((await post(q.url, OK_BODY, { authorization: basic(USER, 'falsch' + i) })).status).toBe(401);
      const r = await post(q.url, OK_BODY);
      expect(r.status).toBe(429);
      expect(r.headers.get('retry-after')).toBe('600');
    } finally { await q.close(); }
  });

  test('Konfiguration: unsichere Einstellungen brechen den Start ab', () => {
    const ok = { host: '127.0.0.1', port: 8444, user: USER, password: PASSWORD, apiKey: API_KEY, model: 'claude-opus-5-5', maxTokens: 16000,
      effort: 'medium', ratePerMin: 10, ratePerDay: 300, maxBodyBytes: 65536, upstreamTimeoutMs: 120000, upstream: 'https://api.anthropic.com',
      upstreamTest: false, allowedOrigins: [], tlsCert: '', tlsKey: '', allowPlainHttp: false };
    expect(() => validateConfig(ok)).not.toThrow();
    const bad = {
      'naheliegender Benutzer': { user: 'admin' }, 'Benutzer claude': { user: 'Claude' }, 'Benutzer api': { user: 'api' },
      'kurzer Benutzer': { user: 'jj49' }, 'Doppelpunkt': { user: 'jj:nacht49' }, 'kurzes Passwort': { password: 'kurz' },
      'Schluessel fehlt': { apiKey: '' }, 'Passwort gleich Schluessel': { password: API_KEY },
      'fremde Gegenstelle': { upstream: 'https://ki.example.ch' }, 'Zugangsdaten in der Adresse': { upstream: 'https://a:b@api.anthropic.com', upstreamTest: true },
      'Klartext auf oeffentlicher Adresse': { host: '0.0.0.0' }, 'Aufwand': { effort: 'turbo' }, 'Token-Obergrenze': { maxTokens: 200000 },
      'Kontingent': { ratePerMin: 0 }, 'Modell': { model: 'claude opus' }, 'Herkunft': { allowedOrigins: ['https://a.example/pfad'] }
    };
    for (const [name, patch] of Object.entries(bad)) {
      let err = null;
      try { validateConfig({ ...ok, ...patch }); } catch (e) { err = e; }
      expect(err, name).not.toBeNull();
      expect(err.code, name).toBe('EBADCONFIG');
    }
    // Hinter eigenem TLS-Terminator bzw. mit Zertifikat ist eine oeffentliche Adresse erlaubt
    expect(() => validateConfig({ ...ok, host: '0.0.0.0', allowPlainHttp: true })).not.toThrow();
  });

  test('App: Generate und Remix ueber den Proxy, Schluessel in keiner Anfrage, keinem Speicher und keinem Export', async ({ app, page }) => {
    const requests = [];
    page.on('request', req => requests.push({ url: req.url(), headers: req.headers(), body: req.postData() || '' }));
    await app.load();
    await app.openBeatArchitekt();

    // Einrichten ueber den Dialog: Adresse gespeichert, Anmeldung nur fuer die Sitzung, Passwortfeld danach leer
    await page.click('#cloudSyncToggle');
    await expect(page.locator('#aiProxyStatus')).toHaveText('Nicht angemeldet');
    await page.fill('#aiProxyUrlInput', proxy.url + '/');
    await page.fill('#aiProxyUserInput', USER);
    await page.fill('#aiProxyPasswordInput', PASSWORD);
    await page.click('#cloudSyncModal button:has-text("Cancel")');
    await expect(page.locator('#cloudSyncModal')).toBeHidden();
    expect(await page.evaluate(() => [localStorage.getItem('aiProxyUrl'), sessionStorage.getItem('aiProxyAuth')])).toEqual([proxy.url, AUTH]);
    await page.click('#cloudSyncToggle');
    await expect(page.locator('#aiProxyPasswordInput')).toHaveValue('');
    await expect(page.locator('#aiProxyStatus')).toContainText(`Angemeldet für diese Sitzung: 127.0.0.1:${proxy.port}`);
    await page.click('#cloudSyncModal button:has-text("Cancel")');

    // Generate: Pattern aus der Antwort (Denkblock vor dem Text), Herkunft mit dem Modell aus der Antwort
    const before = mock.received.length;
    await page.fill('#aiPrompt', PROMPT);
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiStatus')).toContainText('Pattern generated');
    expect(await page.evaluate(() => grid.kick.map(s => s.active ? 1 : 0))).toEqual(PATTERN.grid.kick);
    expect(await page.evaluate(() => gridProvenance)).toMatchObject({ system: 'pattern', model: 'claude-opus-5-5', title: PATTERN.name,
      provider: 'Eigener KI-Proxy (Auftragsverarbeiter: Anthropic PBC, USA)' });
    expect(mock.received.length).toBe(before + 1);
    expect(mock.received[before]).toMatchObject({ keyOk: true, version: ANTHROPIC_VERSION, model: 'claude-opus-5-5', maxTokens: 8000 });

    // Remix: bei Server-Fallback nennt die Herkunft das tatsaechliche Modell
    mock.state.model = 'claude-sonnet-5-5';
    await page.evaluate(() => { clearGrid(); document.getElementById('remixPanel').style.display = 'block'; });
    await page.fill('#remixPrompt', 'mehr Druck im Bass');
    await page.click('#remixPanel button:has-text("Remix")');
    await expect(page.locator('#remixComparisonPanel')).toBeVisible();
    await page.click('#remixApplyBtn');
    expect(await page.evaluate(() => gridProvenance)).toMatchObject({ system: 'remix', model: 'claude-sonnet-5-5' });
    expect(await page.evaluate(() => grid.bass.map(s => s.active ? 1 : 0))).toEqual(PATTERN.grid.bass);
    expect(mock.received.length).toBe(before + 2);

    // Pattern speichern, damit auch IndexedDB Inhalte hat
    await page.evaluate(async () => { if (!db) await initDB(); await savePattern('Phase49-KI', 'techno'); });

    // Keine Anfrage traegt den Schluessel oder geht an Anthropic; Anfragen an den Proxy nur mit dem eigenen Login
    expect(requests.some(r => r.url.includes('anthropic.com'))).toBe(false);
    for (const r of requests) {
      expect(JSON.stringify(r), r.url).not.toContain(API_KEY);
      expect(Object.keys(r.headers)).not.toContain('x-api-key');
    }
    const toProxy = requests.filter(r => r.url === `${proxy.url}/v1/messages` && r.body);
    expect(toProxy.length).toBe(2);
    for (const r of toProxy) {
      expect(r.headers.authorization).toBe(AUTH);
      expect(Object.keys(JSON.parse(r.body)).sort()).toEqual(['max_tokens', 'messages']);
    }

    // Kein Speicher enthaelt den Schluessel; der Datenexport schwaerzt die Anmeldung und enthaelt den Schluessel auch mit Geheimnissen nicht
    const dump = await page.evaluate(async () => ({
      local: JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))),
      session: JSON.stringify(Object.fromEntries(Object.keys(sessionStorage).map(k => [k, sessionStorage.getItem(k)]))),
      idb: JSON.stringify(await privacyReadStore(STORE_NAME)) + JSON.stringify(await privacyReadStore(AUTOMATION_STORE)),
      exportPlain: JSON.stringify(await privacyCollect()),
      exportSecrets: JSON.stringify(await privacyCollect({ includeSecrets: true }))
    }));
    expect(dump.idb).toContain('Phase49-KI');
    for (const [where, value] of Object.entries(dump)) expect(value, where).not.toContain(API_KEY);
    expect(dump.exportPlain).not.toContain(AUTH);
    expect(dump.exportPlain).not.toContain(PASSWORD);
    expect(dump.exportPlain).toContain(`[geschwaerzt: ${AUTH.length} Zeichen]`);
    expect(dump.exportSecrets).toContain(AUTH);
    expect(dump.local).not.toContain(PASSWORD);
  });

  test('App: Verweigerung, abgelehnte Anmeldung und ungueltige Adresse werden verstaendlich gemeldet', async ({ app, page }) => {
    // Erwartete Fehlermeldungen der App (Konsole) bei Verweigerung und 401
    app.allowErrors(/AI generation error: Error: (Die KI hat die Anfrage abgelehnt|Anmeldung am KI-Proxy abgelehnt)/);
    app.allowErrors(/Failed to load resource: the server responded with a status of 401/);
    await app.load();
    await app.openBeatArchitekt();
    // Ohne Proxy: Hinweis statt Anfrage
    await page.fill('#aiPrompt', PROMPT);
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiStatus')).toContainText('KI-Proxy einrichten');

    // Ungueltige Adresse: Dialog bleibt offen, nichts gespeichert
    await page.click('#cloudSyncToggle');
    await page.fill('#aiProxyUrlInput', 'http://ki.example.ch');
    await page.click('#cloudSyncModal button:has-text("Cancel")');
    await expect(page.locator('#cloudSyncModal')).toBeVisible();
    await expect(page.locator('#aiProxyStatus')).toContainText('nur ueber https');
    expect(await page.evaluate(() => localStorage.getItem('aiProxyUrl'))).toBeNull();

    // Verweigerung: Meldung, Grid bleibt leer
    await page.fill('#aiProxyUrlInput', proxy.url);
    await page.fill('#aiProxyUserInput', USER);
    await page.fill('#aiProxyPasswordInput', PASSWORD);
    await page.click('#cloudSyncModal button:has-text("Cancel")');
    await expect(page.locator('#cloudSyncModal')).toBeHidden();
    await page.evaluate(() => clearGrid());
    await page.fill('#aiPrompt', 'VERWEIGERN bitte');
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiStatus')).toContainText('abgelehnt');
    expect(await page.evaluate(() => [gridProvenance, TRACKS.some(t => grid[t.key].some(s => s.active))])).toEqual([null, false]);

    // Falsches Passwort: 401, Anmeldung wird verworfen
    await page.evaluate(([u]) => sessionStorage.setItem('aiProxyAuth', ipfsBasicAuth(u, 'falsches-passwort-123')), [USER]);
    await page.fill('#aiPrompt', PROMPT);
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiStatus')).toContainText('Anmeldung am KI-Proxy abgelehnt');
    expect(await page.evaluate(() => sessionStorage.getItem('aiProxyAuth'))).toBeNull();

    // Zuruecksetzen loescht Adresse und Anmeldung
    await page.evaluate(() => sessionStorage.setItem('aiProxyAuth', 'Basic eA=='));
    // Rueckfrage bestaetigen (die Fixture lehnt Dialoge sonst ab)
    await page.evaluate(() => { window.confirm = () => true; window.alert = () => {}; clearCloudCredentials(); });
    expect(await page.evaluate(() => [localStorage.getItem('aiProxyUrl'), sessionStorage.getItem('aiProxyAuth')])).toEqual([null, null]);
  });

  test('Altbestand: ein gespeicherter Anthropic-Schluessel wird einmal geloescht, mit Hinweis', async ({ app, page }) => {
    await app.load();
    await expect(page.locator('#aiKeyRetiredNotice')).toBeHidden();
    await page.evaluate(() => { localStorage.setItem('anthropicApiKey', 'sk-ant-alt-0123456789'); localStorage.setItem('claudeApiKey', 'sk-ant-alt-2'); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof privacyCollect === 'function');
    const notice = page.locator('#aiKeyRetiredNotice');
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute('role', 'status');
    await expect(page.locator('#aiKeyRetiredText')).toContainText('Anthropic-Schlüssel wurde gelöscht');
    expect(await page.evaluate(() => [localStorage.getItem('anthropicApiKey'), localStorage.getItem('claudeApiKey'), retiredAiKeysRemoved])).toEqual([null, null, ['anthropicApiKey', 'claudeApiKey']]);
    const exported = await page.evaluate(async () => JSON.stringify(await privacyCollect({ includeSecrets: true })));
    expect(exported).not.toContain('sk-ant-alt');
    await page.click('#aiKeyRetiredNotice button');
    await expect(notice).toBeHidden();
    // Beim naechsten Start kein Hinweis mehr
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof privacyCollect === 'function');
    await page.waitForTimeout(200);
    await expect(notice).toBeHidden();
  });
});
