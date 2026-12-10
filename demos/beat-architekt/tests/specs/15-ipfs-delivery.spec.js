// Phase 44: Auslieferung ueber einen eigenen IPFS-Knoten. Echter Kubo (Version und SHA-512 fest in tests/kubo.js),
// davor der Auslieferungs-Proxy aus deploy/ipfs. Abnahme: Paket ist ueber das Gateway abrufbar, Hash stimmt;
// ein Portscan zeigt die RPC-API geschlossen.
const { test, expect, openTool } = require('../helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const { execFileSync, spawnSync } = require('child_process');
const { kuboBinary, startKubo } = require('../kubo');
const { startProxy, validateConfig } = require('../../deploy/ipfs/delivery-proxy.cjs');
const { checkPorts } = require('../../deploy/ipfs/check-ports.cjs');

const CHECK_PORTS = path.join(__dirname, '..', '..', 'deploy', 'ipfs', 'check-ports.cjs');
const USER = 'jj_nachtfahrt_44';
const PASSWORD = crypto.randomBytes(18).toString('base64');
const GATEWAY_TOKEN = crypto.randomBytes(24).toString('hex');
const ORIGIN = `http://127.0.0.1:${Number(process.env.BA_TEST_PORT || 8090)}`;
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const basic = (u, p) => 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64');
const PYTHON = (() => { try { execFileSync('python3', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// Erste nicht-interne IPv4-Adresse: von dort aus "von aussen" scannen
function externalIPv4() {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return null;
}

// Multipart von Hand (fuer Anfragen ohne Browser)
function multipart(files) {
  const boundary = '----ba' + crypto.randomBytes(8).toString('hex');
  const parts = files.flatMap(f => [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${f.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), f.data, Buffer.from('\r\n')]);
  return { body: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]), type: `multipart/form-data; boundary=${boundary}` };
}

// CID unabhaengig von der App: Kubo selbst rechnet (only-hash, nichts wird gespeichert)
async function kuboCid(node, data) {
  const m = multipart([{ name: 'x.bin', data }]);
  const r = await fetch(`${node.apiUrl}/api/v0/add?only-hash=true&cid-version=1&raw-leaves=true&chunker=size-262144&hash=sha2-256&pin=false&quieter=true`,
    { method: 'POST', body: m.body, headers: { 'Content-Type': m.type, Authorization: `Bearer ${node.secret}` } });
  expect(r.status).toBe(200);
  return (await r.json()).Hash;
}

const kubo = kuboBinary();
test.skip(!!kubo.skip && !process.env.CI, kubo.skip || '');

let node, proxy, base;
test.beforeAll(async () => {
  if (kubo.skip) throw new Error(kubo.skip);
  node = await startKubo(kubo.bin);
  // Auf allen Adressen, damit der Portscan von der externen Adresse den Proxy offen und die Kubo-API geschlossen sieht
  proxy = await startProxy({ host: '0.0.0.0', port: 0, allowPlainHttp: true, kuboApi: node.apiUrl, kuboApiSecret: node.secret,
    kuboGateway: node.gatewayUrl, publishUser: USER, publishPassword: PASSWORD, gatewayToken: GATEWAY_TOKEN,
    allowedOrigins: [ORIGIN], maxUploadBytes: 64 * 1024 * 1024, log: () => {} });
  base = `http://127.0.0.1:${proxy.port}`;
});
test.afterAll(async () => {
  if (proxy) await proxy.close();
  if (node) await node.stop();
});

// ---------- Release-Paket im Browser (synthetischer Take, ohne ERN: braucht weder ffmpeg noch xmllint) ----------
const META = { '#metadataTitle': 'Blue Dimension 44', '#metadataArtist': 'DJ Jesse Jay', '#metadataGenre': 'Techno', '#metadataReleaseDate': '2026-12-18',
  '#metadataISRC': 'CH-JJY-26-00044', '#metadataUPC': '036000291452', '#metadataLabel': 'Blue Dimension Records' };

async function buildPackage(app, page, testInfo) {
  await app.load();
  await app.initAudio();
  await page.waitForFunction(() => !masterRecorder.recording && !!playbackState.audioBuffer);
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const fs = 48000, n = fs * 6, b = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: fs });
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) { const t = i / fs, bt = t % 0.5;
        d[i] = 0.5 * Math.exp(-bt * 25) * Math.sin(2 * Math.PI * (55 + 120 * Math.exp(-bt * 40)) * bt) + 0.2 * Math.sin(2 * Math.PI * 110 * t + ch); } }
    playbackState.audioBuffer = b;
  });
  await openTool(page, '#phase30DistributionToggleBtn');
  for (const [sel, v] of Object.entries(META)) await page.fill(sel, v);
  const cover = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 3000; c.height = 3000;
    const g = c.getContext('2d'); g.fillStyle = '#1b0b4a'; g.fillRect(0, 0, 3000, 3000); g.fillStyle = '#00e5ff'; g.fillRect(900, 900, 1200, 1200);
    const u = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer()); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s);
  });
  await page.setInputFiles('#coverArtInput', { name: 'cover.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(cover, 'base64') });
  await expect(page.locator('#releasePackageBtn')).toBeEnabled();
  await expect(page.locator('#ipfsPublishBtn')).toBeDisabled();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#releasePackageBtn')]);
  const zipFile = testInfo.outputPath(dl.suggestedFilename());
  await dl.saveAs(zipFile);
  await expect(page.locator('#ipfsPublishBtn')).toBeEnabled();
  return { zipFile, zip: fs.readFileSync(zipFile), pkg: await page.evaluate(() => ({ cid: distributionState.lastPackage.cid, sha256: distributionState.lastPackage.sha256,
    contents: distributionState.lastPackage.contents, filename: distributionState.lastPackage.filename })) };
}

async function fillNode(page, { endpoint = base, user = USER, password = PASSWORD, token = GATEWAY_TOKEN } = {}) {
  await page.fill('#ipfsEndpoint', endpoint);
  await page.fill('#ipfsUser', user);
  await page.fill('#ipfsPassword', password);
  await page.fill('#ipfsGatewayToken', token);
}

test.describe('IPFS-Auslieferung', () => {
  test('Paket ist ueber das Gateway abrufbar, Hash stimmt; CID im Paket gleich der von Kubo', async ({ app, page }, testInfo) => {
    const { zip, zipFile, pkg } = await buildPackage(app, page, testInfo);
    // Inhalts-Hash und Pruefsumme des Pakets: von der App vorab berechnet, von Kubo und Node unabhaengig nachgerechnet
    expect(pkg.sha256).toBe(sha256(zip));
    expect(zip.length).toBeGreaterThan(262144); // mehrere Bloecke: dag-pb-Baum, nicht nur ein roher Block
    expect(pkg.cid).toMatch(/^bafybei[a-z2-7]{52}$/);
    expect(pkg.cid).toBe(await kuboCid(node, zip));
    // CID je Datei im Datenblatt, gegen die entpackten Dateien
    expect(pkg.contents.map(c => c.path).sort()).toEqual(['036000291452/resources/036000291452_cover.jpg', '036000291452/resources/CHJJY2600044.wav']);
    if (PYTHON) {
      const dir = testInfo.outputPath('paket');
      execFileSync('python3', ['-I', '-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zipFile, dir]);
      const sheet = fs.readFileSync(path.join(dir, '036000291452', 'Datenblatt.txt'), 'utf8');
      expect(sheet).toContain('DATEIEN (SHA-256, IPFS-CID)');
      for (const c of pkg.contents) {
        const data = fs.readFileSync(path.join(dir, c.path));
        expect(c.sha256).toBe(sha256(data));
        expect(c.cid).toBe(await kuboCid(node, data));
        expect(sheet).toContain(`${c.path}\n  ${data.length} Bytes  ${c.sha256}\n  ipfs://${c.cid}`);
      }
    }

    await fillNode(page);
    const [mdl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#ipfsPublishBtn')]);
    expect(mdl.suggestedFilename()).toBe('036000291452_CHJJY2600044.ipfs.json');
    const manifest = JSON.parse(fs.readFileSync(await mdl.path(), 'utf8'));
    await expect(page.locator('#ipfsPublishStatus')).toHaveAttribute('data-state', 'ok');
    await expect(page.locator('#ipfsPublishStatus')).toContainText(`Veroeffentlicht und geprueft: ${pkg.cid}`);
    expect(manifest).toMatchObject({ schema: 'beat-architekt/ipfs-auslieferung@1', filename: pkg.filename, size: zip.length, sha256: sha256(zip),
      cid: pkg.cid, pin: 'recursive', gatewayToken: true, gateway: `${base}/ipfs/${pkg.cid}?filename=${pkg.filename}` });
    expect(manifest.contents).toEqual(pkg.contents);
    // Keine Zugangsdaten im Manifest
    const text = JSON.stringify(manifest);
    for (const s of [PASSWORD, GATEWAY_TOKEN, USER]) expect(text).not.toContain(s);

    // Abnahme: ueber das Gateway (Proxy, mit Token) abrufbar, Hash stimmt
    const viaProxy = await fetch(`${base}/ipfs/${pkg.cid}`, { headers: { Authorization: `Bearer ${GATEWAY_TOKEN}` } });
    expect(viaProxy.status).toBe(200);
    expect(viaProxy.headers.get('content-security-policy')).toContain('sandbox');
    expect(sha256(Buffer.from(await viaProxy.arrayBuffer()))).toBe(sha256(zip));
    // Teilbereich (grosse Pakete fortsetzen)
    const range = await fetch(`${base}/ipfs/${pkg.cid}`, { headers: { Authorization: `Bearer ${GATEWAY_TOKEN}`, Range: 'bytes=100-199' } });
    expect(range.status).toBe(206);
    expect(Buffer.from(await range.arrayBuffer()).equals(zip.subarray(100, 200))).toBe(true);
    // Direkt am Kubo-Gateway (nur im Test erreichbar) dieselben Bytes; der Pin liegt auf dem Knoten
    const direct = await fetch(`${node.gatewayUrl}/ipfs/${pkg.cid}`);
    expect(sha256(Buffer.from(await direct.arrayBuffer()))).toBe(sha256(zip));
    const pins = await (await fetch(`${node.apiUrl}/api/v0/pin/ls?arg=${pkg.cid}&type=recursive`, { method: 'POST', headers: { Authorization: `Bearer ${node.secret}` } })).json();
    expect(pins.Keys[pkg.cid].Type).toBe('recursive');
    // Ohne Token kein Lesen
    expect((await fetch(`${base}/ipfs/${pkg.cid}`)).status).toBe(401);

    const hist = await page.evaluate(() => distributionState.deliveryHistory.map(d => ({ kind: d.kind, status: d.status, id: d.deliveryId })));
    expect(hist).toEqual([{ kind: 'release-package', status: 'delivered', id: pkg.filename }, { kind: 'ipfs-publish', status: 'delivered', id: pkg.cid }]);
    // Zugangsdaten landen nirgends im Zustand der App
    const state = await page.evaluate(() => JSON.stringify({ d: distributionState.deliveryHistory, i: ipfsDeliveryState }) + JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
    for (const s of [PASSWORD, GATEWAY_TOKEN]) expect(state).not.toContain(s);
  });

  test('Abweichungen und Fehler werden erkannt und gemeldet, nicht uebergangen', async ({ app, page }, testInfo) => {
    app.allowErrors(/status of (401|500)/);
    const { pkg } = await buildPackage(app, page, testInfo);
    const publish = opts => page.evaluate(o => ipfsPublishRelease({ download: false, ...o }).then(m => ({ ok: true, cid: m.cid }), e => ({ ok: false, error: e.message })), opts);
    const creds = { endpoint: base, user: USER, password: PASSWORD, gatewayToken: GATEWAY_TOKEN };

    expect(await publish({ ...creds, endpoint: 'http://ipfs.example.ch' })).toEqual({ ok: false, error: expect.stringMatching(/nur ueber https/) });
    expect(await publish({ ...creds, endpoint: `http://${USER}:x@127.0.0.1:${proxy.port}` })).toEqual({ ok: false, error: expect.stringMatching(/ohne Zugangsdaten/) });
    expect(await publish({ ...creds, password: 'falsch-falsch-falsch' })).toEqual({ ok: false, error: 'Hochladen: Anmeldung abgelehnt (HTTP 401)' });
    expect(await publish({ ...creds, gatewayToken: 'x'.repeat(40) })).toEqual({ ok: false, error: 'Gateway: Anmeldung abgelehnt (HTTP 401)' });

    // Knoten meldet eine andere CID: Abbruch vor dem Gateway
    const onPath = p => url => url.origin === base && url.pathname.startsWith(p);
    const addPath = onPath('/api/v0/add'), pinPath = onPath('/api/v0/pin/ls'), gwPath = onPath('/ipfs/');
    await page.route(addPath, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': ORIGIN },
      body: JSON.stringify({ Name: pkg.filename, Hash: 'bafkreieeq44fjw5aft3koznge55dceybwjswu73xbbiyfd7hslwo7ees4m', Size: '1' }) }));
    expect(await publish(creds)).toEqual({ ok: false, error: `CID weicht ab: Knoten meldet bafkreieeq44fjw5aft3koznge55dceybwjswu73xbbiyfd7hslwo7ees4m, im Paket berechnet ${pkg.cid}` });
    await page.unroute(addPath);

    // Kein Pin
    await page.route(pinPath, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': ORIGIN }, body: '{"Keys":{}}' }));
    expect(await publish(creds)).toEqual({ ok: false, error: 'Paket ist auf dem Knoten nicht gepinnt (kein Pin)' });
    await page.unroute(pinPath);

    // Gateway liefert veraenderte Bytes (ein Bit gekippt)
    await page.route(gwPath, async r => {
      const res = await r.fetch(); const body = Buffer.from(await res.body()); body[1000] ^= 1;
      await r.fulfill({ response: res, body, headers: { ...res.headers(), 'access-control-allow-origin': ORIGIN } });
    });
    const tampered = await publish(creds);
    expect(tampered.ok).toBe(false);
    expect(tampered.error).toMatch(new RegExp(`^Gateway liefert andere Daten: \\d+ Bytes, SHA-256 [0-9a-f]{64}; erwartet \\d+ Bytes, SHA-256 ${pkg.sha256}$`));
    await page.unroute(gwPath);

    // Fehler stehen im Verlauf und in der Anzeige; Wiederholung ueber die alten Plattform-Regeln greift nicht
    await expect(page.locator('#ipfsPublishStatus')).toHaveAttribute('data-state', 'err');
    const failed = await page.evaluate(() => distributionState.deliveryHistory.filter(d => d.kind === 'ipfs-publish').map(d => d.status));
    expect(failed).toEqual(Array(7).fill('failed'));
    await expect(page.locator('#ipfsPublishBtn')).toBeEnabled();

    // Danach klappt es mit den richtigen Angaben
    expect(await publish(creds)).toEqual({ ok: true, cid: pkg.cid });
  });
});

test.describe('IPFS-CID', () => {
  test('CID-Berechnung der App gleich Kubo an Blockgrenzen und im zweistufigen Baum', async ({ app, page }) => {
    await app.load();
    // Gleiche Pseudozufallsbytes in Browser und Node (xorshift32), damit nicht 45 MB uebertragen werden muessen
    const gen = n => { const b = new Uint8Array(n); let x = 0x9E3779B9; for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b[i] = x & 255; } return b; };
    const sizes = [1, 262143, 262144, 262145, 3 * 262144 + 17, 174 * 262144, 174 * 262144 + 1];
    const browser = await page.evaluate(async ({ sizes, genSrc }) => {
      const gen = eval(genSrc), out = [];
      for (const n of sizes) out.push(await ipfsCidForBytes(gen(n)));
      return out;
    }, { sizes, genSrc: gen.toString() });
    for (let i = 0; i < sizes.length; i++) expect(browser[i], `${sizes[i]} Bytes`).toBe(await kuboCid(node, Buffer.from(gen(sizes[i]))));
    expect(browser[0]).toMatch(/^bafkrei/);   // ein Block: roh
    expect(browser[3]).toMatch(/^bafybei/);   // ab zwei Bloecken: dag-pb
  });
});

test.describe('Auslieferungs-Proxy', () => {
  test('nur freigegebene Wege, Anmeldung Pflicht, Parameter erzwungen, Kubo-API zweifach gesperrt', async () => {
    const ok = basic(USER, PASSWORD);
    const post = (p, init = {}) => fetch(base + p, { method: 'POST', ...init });
    const data = crypto.randomBytes(300_000), m = multipart([{ name: 'a.bin', data }]);

    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    const anon = await post('/api/v0/add', { body: m.body, headers: { 'Content-Type': m.type } });
    expect(anon.status).toBe(401);
    expect(anon.headers.get('www-authenticate')).toMatch(/^Basic /);
    expect((await post('/api/v0/add', { body: m.body, headers: { 'Content-Type': m.type, Authorization: basic(USER, PASSWORD + 'x') } })).status).toBe(401);
    expect((await post('/api/v0/add', { body: m.body, headers: { 'Content-Type': m.type, Authorization: basic('admin', PASSWORD) } })).status).toBe(401);
    // Gefaehrliche RPC-Befehle gibt es ueber den Proxy nicht, auch nicht angemeldet
    for (const p of ['/api/v0/config/show', '/api/v0/cat?arg=bafkqaaa', '/api/v0/shutdown', '/api/v0/pin/rm?arg=bafkqaaa', '/webui', '/api/v0/add/../config/show', '/ipns/x'])
      expect((await post(p, { headers: { Authorization: ok } })).status, p).toBe(404);
    expect((await fetch(`${base}/api/v0/add`, { headers: { Authorization: ok } })).status).toBe(404); // GET
    expect((await fetch(`${base}/ipfs/nichtsicher`, { headers: { Authorization: `Bearer ${GATEWAY_TOKEN}` } })).status).toBe(400);
    expect((await fetch(`${base}/ipfs/bafkqaaa/unterpfad`, { headers: { Authorization: `Bearer ${GATEWAY_TOKEN}` } })).status).toBe(404);
    expect((await post('/api/v0/add', { body: 'x', headers: { 'Content-Type': 'text/plain', Authorization: ok } })).status).toBe(415);

    // Parameter der Anfrage werden ignoriert: CIDv1, raw leaves, gepinnt
    const forced = await post('/api/v0/add?pin=false&cid-version=0&raw-leaves=false&chunker=size-1024&only-hash=true', { body: m.body, headers: { 'Content-Type': m.type, Authorization: ok } });
    expect(forced.status).toBe(200);
    const added = await forced.json();
    expect(added.Hash).toBe(await kuboCid(node, data));
    const pin = await (await post(`/api/v0/pin/ls?arg=${added.Hash}`, { headers: { Authorization: ok } })).json();
    expect(pin.Keys[added.Hash].Type).toBe('recursive');
    expect((await post('/api/v0/pin/ls?arg=../../config', { headers: { Authorization: ok } })).status).toBe(400);
    // Mehrere Dateien in einer Anfrage: abgelehnt
    const two = multipart([{ name: 'a', data: Buffer.from('a') }, { name: 'b', data: Buffer.from('b') }]);
    expect((await post('/api/v0/add', { body: two.body, headers: { 'Content-Type': two.type, Authorization: ok } })).status).toBe(400);

    // CORS nur fuer die eingetragene Herkunft
    const pre = await fetch(`${base}/api/v0/add`, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(pre.headers.get('access-control-allow-headers')).toMatch(/Authorization/);
    const evil = await fetch(`${base}/api/v0/add`, { method: 'OPTIONS', headers: { Origin: 'https://boese.example', 'Access-Control-Request-Method': 'POST' } });
    expect(evil.status).toBe(403);
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();

    // Kubo selbst: ohne Token gesperrt, mit Token nur die Pfade des Proxys (zweite Schicht hinter dem Proxy)
    expect((await fetch(`${node.apiUrl}/api/v0/add`, { method: 'POST', body: m.body, headers: { 'Content-Type': m.type } })).status).toBe(403);
    expect((await fetch(`${node.apiUrl}/api/v0/config/show`, { method: 'POST', headers: { Authorization: `Bearer ${node.secret}` } })).status).toBe(403);
    // Gateway liefert nur eigene Inhalte (NoFetch): unbekannte CID sofort 404 statt Suche im Netz
    const t0 = Date.now();
    expect((await fetch(`${node.gatewayUrl}/ipfs/bafkreigbx2mktbefulfadj6og62jxwk2xgx6nalnn3rsegghw5o5p6l7py`)).status).toBe(404);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  test('Groessenlimit, Sperre nach Fehlversuchen, unsichere Konfiguration wird abgelehnt', async () => {
    const small = await startProxy({ host: '127.0.0.1', port: 0, kuboApi: node.apiUrl, kuboApiSecret: node.secret, kuboGateway: node.gatewayUrl,
      publishUser: USER, publishPassword: PASSWORD, gatewayToken: '', allowedOrigins: [], maxUploadBytes: 100_000, log: () => {} });
    try {
      const sb = `http://127.0.0.1:${small.port}`;
      const big = multipart([{ name: 'gross.bin', data: crypto.randomBytes(200_000) }]);
      expect((await fetch(`${sb}/api/v0/add`, { method: 'POST', body: big.body, headers: { 'Content-Type': big.type, Authorization: basic(USER, PASSWORD) } })).status).toBe(413);
      // Ohne Content-Length (chunked) greift die Zaehlung beim Durchreichen
      // (asynchron: der Proxy laeuft in diesem Prozess, ein blockierender Aufruf wuerde ihn anhalten)
      const chunked = await new Promise((resolve, reject) => {
        const req = http.request(`${sb}/api/v0/add`, { method: 'POST', headers: { 'Content-Type': big.type, Authorization: basic(USER, PASSWORD) } }, res => { res.resume(); resolve(res.statusCode); });
        req.on('error', reject);
        let sent = 0;
        const pump = () => { while (sent < big.body.length) { const c = big.body.subarray(sent, sent + 16384); sent += c.length; if (!req.write(c)) return req.once('drain', pump); } req.end(); };
        pump();
      });
      expect(chunked).toBe(413);
      // Innerhalb des Limits: angenommen; Gateway ohne Token: lesbar
      const tiny = Buffer.from('Blue Dimension, Radio LoRa'), tm = multipart([{ name: 'klein.txt', data: tiny }]);
      const tr = await fetch(`${sb}/api/v0/add`, { method: 'POST', body: tm.body, headers: { 'Content-Type': tm.type, Authorization: basic(USER, PASSWORD) } });
      expect(tr.status).toBe(200);
      const back = await fetch(`${sb}/ipfs/${(await tr.json()).Hash}`);
      expect(back.status).toBe(200);
      expect(Buffer.from(await back.arrayBuffer()).equals(tiny)).toBe(true);
      // 10 Fehlversuche, danach 429 auch mit richtigem Passwort
      for (let i = 0; i < 10; i++) expect((await fetch(`${sb}/api/v0/pin/ls?arg=bafkqaaa`, { method: 'POST', headers: { Authorization: basic(USER, 'falsch' + i) } })).status).toBe(401);
      const locked = await fetch(`${sb}/api/v0/pin/ls?arg=bafkqaaa`, { method: 'POST', headers: { Authorization: basic(USER, PASSWORD) } });
      expect(locked.status).toBe(429);
      expect(locked.headers.get('retry-after')).toBe('600');
    } finally { await small.close(); }

    const good = { host: '127.0.0.1', port: 8443, kuboApi: 'http://ipfs:5001', kuboGateway: 'http://ipfs:8080', publishUser: USER,
      publishPassword: PASSWORD, gatewayToken: '', allowedOrigins: [], maxUploadBytes: 1 };
    expect(() => validateConfig(good)).not.toThrow();
    const bad = [
      [{ publishUser: 'admin' }, /zu naheliegend/], [{ publishUser: 'IPFS' }, /zu naheliegend/], [{ publishUser: 'hier-eigenen-namen-eintragen' }, /zu naheliegend/],
      [{ publishUser: 'a:bcdefg' }, /Doppelpunkt/], [{ publishPassword: 'kurz' }, /16 Zeichen/], [{ gatewayToken: 'zu-kurz' }, /24 Zeichen/],
      [{ host: '0.0.0.0' }, /ohne TLS nur auf 127\.0\.0\.1/], [{ tlsCert: '/c.pem' }, /nur zusammen/],
      [{ kuboApi: 'http://u:p@ipfs:5001' }, /ohne Zugangsdaten/], [{ allowedOrigins: ['https://a.example/pfad'] }, /keine Herkunft/]
    ];
    for (const [patch, re] of bad) expect(() => validateConfig({ ...good, ...patch }), JSON.stringify(patch)).toThrow(re);
    expect(() => validateConfig({ ...good, host: '0.0.0.0', allowPlainHttp: true })).not.toThrow();
  });

  test('Portscan von der externen Adresse: RPC-API geschlossen, Proxy offen', async () => {
    const ip = externalIPv4();
    test.skip(!ip && !process.env.CI, 'keine externe IPv4-Adresse');
    expect(ip, 'externe IPv4-Adresse').toBeTruthy();
    // Kubo lauscht nur auf 127.0.0.1: von der externen Adresse nicht erreichbar; 5001 ist auf diesem Rechner ohnehin zu
    const scan = await checkPorts({ hosts: [ip], closed: [node.apiPort, node.gatewayPort, 5001], open: [proxy.port], timeoutMs: 2000 });
    expect(scan.results.map(r => `${r.port}:${r.state}`)).toEqual([`${node.apiPort}:geschlossen`, `${node.gatewayPort}:geschlossen`, '5001:geschlossen', `${proxy.port}:offen`]);
    expect(scan.ok).toBe(true);
    // Lokal ist die API offen (Gegenprobe: der Scan unterscheidet wirklich)
    expect((await checkPorts({ hosts: ['127.0.0.1'], open: [node.apiPort] })).ok).toBe(true);

    // Kommandozeile mit Exit-Code: bestanden, und Gegenprobe mit einem offenen Port unter --closed
    const cli = args => spawnSync(process.execPath, [CHECK_PORTS, ...args], { encoding: 'utf8' });
    const pass = cli(['--host', ip, '--closed', `5001,${node.apiPort}`, '--open', String(proxy.port)]);
    expect(pass.status, pass.stdout + pass.stderr).toBe(0);
    expect(pass.stdout).toMatch(new RegExp(`OK\\s+${ip.replace(/\./g, '\\.')}:5001\\s+geschlossen`));
    const fail = cli(['--host', ip, '--closed', String(proxy.port)]);
    expect(fail.status).toBe(1);
    expect(fail.stdout).toMatch(/FEHLER.*offen.*erwartet: nicht offen/);
    expect(cli(['--host', ip]).status).toBe(2);
  });
});
