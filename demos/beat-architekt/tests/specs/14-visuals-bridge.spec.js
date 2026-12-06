// Phase 43: Live-Visuals-Bridge. Bridge (Node) und ein OSC-Empfaenger im Test ersetzen TouchDesigner.
const { test, expect } = require('../helpers');
const dgram = require('dgram');
const http = require('http');
const path = require('path');
const { startBridge, encodeOscMessage, encodeOscBundle, originAllowed } = require(path.join(__dirname, '..', '..', 'bridge', 'visuals-bridge.cjs'));

// Unabhaengiger OSC-1.0-Decoder (Nachrichten und Bundles)
function readStr(buf, off) { let end = off; while (buf[end] !== 0) end++; const s = buf.toString('utf8', off, end); return { s, next: off + Math.ceil((end - off + 1) / 4) * 4 }; }
function decodeOsc(buf, out = []) {
  if (buf.toString('ascii', 0, 8) === '#bundle\0') {
    let off = 16;
    while (off < buf.length) { const len = buf.readInt32BE(off); decodeOsc(buf.subarray(off + 4, off + 4 + len), out); off += 4 + len; }
    return out;
  }
  const a = readStr(buf, 0), t = readStr(buf, a.next);
  let off = t.next; const args = [];
  for (const c of t.s.slice(1)) {
    if (c === 'i') { args.push(buf.readInt32BE(off)); off += 4; }
    else if (c === 'f') { args.push(buf.readFloatBE(off)); off += 4; }
    else if (c === 's') { const r = readStr(buf, off); args.push(r.s); off = r.next; }
    else throw new Error('Typ ' + c);
  }
  out.push({ address: a.s, args });
  return out;
}

async function oscReceiver() {
  const sock = dgram.createSocket('udp4'), msgs = [];
  sock.on('message', b => { const at = Date.now(); for (const m of decodeOsc(b)) msgs.push({ ...m, at }); });
  await new Promise(r => sock.bind(0, '127.0.0.1', r));
  return { port: sock.address().port, msgs, close: () => new Promise(r => sock.close(r)) };
}

function upgrade(port, headers) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: headers.path || '/', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers.h } });
    req.on('upgrade', (res, sock) => { sock.destroy(); resolve(res.statusCode); });
    req.on('response', res => resolve(res.statusCode));
    req.on('error', () => resolve('error'));
    req.end();
  });
}

const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

test.describe('Live-Visuals-Bridge (Phase 43)', () => {
  test('OSC-Kodierung, Bundle und Zugangspruefung der Bridge', async () => {
    // Nachricht /ba/bpm 125.0: Adresse 8 Bytes, Typen ",f" 4 Bytes, Float big-endian
    expect(encodeOscMessage('/ba/bpm', [{ type: 'f', value: 125 }]).toString('hex')).toBe('2f62612f62706d00' + '2c660000' + '42fa0000');
    const b = encodeOscBundle([encodeOscMessage('/ba/beat', [{ type: 'i', value: 3 }, { type: 'i', value: 1 }, { type: 'f', value: 0.25 }]), encodeOscMessage('/ba/ts', [{ type: 's', value: '1796' }])]);
    expect(decodeOsc(b)).toEqual([{ address: '/ba/beat', args: [3, 1, 0.25] }, { address: '/ba/ts', args: ['1796'] }]);
    expect(originAllowed('http://localhost:8090', ['http://localhost:*'], false)).toBe(true);
    expect(originAllowed('http://localhost.evil.example', ['http://localhost:*'], false)).toBe(false);
    expect(originAllowed('null', ['http://localhost:*'], false)).toBe(false);
    // Muster sind verankert: kein Anhang nach dem Port, keine Fundstelle mitten in einer fremden Adresse
    expect(originAllowed('http://localhost:8090.evil.example', ['http://localhost:*'], false)).toBe(false);
    expect(originAllowed('https://evil.example/http://localhost:8090', ['http://localhost:*'], false)).toBe(false);
    expect(originAllowed('null', ['http://localhost:*'], true)).toBe(true);

    const rx = await oscReceiver();
    const br = await startBridge({ wsPort: 0, oscPort: rx.port, token: 'a'.repeat(32) });
    try {
      expect(br.config.host).toBe('127.0.0.1');
      expect(await upgrade(br.port, { path: '/?token=' + 'a'.repeat(32), h: { Origin: 'http://localhost:8090' } })).toBe(101);
      expect(await upgrade(br.port, { path: '/?token=' + 'b'.repeat(32), h: { Origin: 'http://localhost:8090' } })).toBe(401);
      expect(await upgrade(br.port, { path: '/', h: { Origin: 'http://localhost:8090' } })).toBe(401);
      expect(await upgrade(br.port, { path: '/?token=' + 'a'.repeat(32), h: { Origin: 'https://evil.example' } })).toBe(403);
      expect(await upgrade(br.port, { path: '/?token=' + 'a'.repeat(32), h: {} })).toBe(403);
      // gueltige Verbindung: Nachrichten werden zu OSC, Muell wird ignoriert
      const ws = new WebSocket(`ws://127.0.0.1:${br.port}/?token=${'a'.repeat(32)}`, { headers: { origin: 'http://127.0.0.1:8090' } });
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      ws.send('kein json'); ws.send(JSON.stringify({ t: 'unbekannt' }));
      ws.send(JSON.stringify({ t: 'o', k: 'kick', s: 3.5, ts: Date.now() }));
      ws.send(JSON.stringify({ t: 'f', ts: Date.now(), b: [0.9, 0.5, 0.25, 0.1], lufs: -9.5, bpm: 125, bar: 2, beat: 1, phase: 0.5 }));
      await new Promise(r => setTimeout(r, 300));
      ws.close();
      const addr = rx.msgs.map(m => m.address);
      expect(addr).toEqual(['/ba/onset/kick', '/ba/ts', '/ba/latency', '/ba/bands', '/ba/loudness', '/ba/beat', '/ba/bpm', '/ba/ts', '/ba/latency']); // ohne ol keine /ba/audio-latency
      expect(rx.msgs[0].args[0]).toBeCloseTo(3.5, 5);
      expect(rx.msgs[3].args.map(v => Math.round(v * 100) / 100)).toEqual([0.9, 0.5, 0.25, 0.1]);
      expect(rx.msgs[5].args[0]).toBe(2); expect(rx.msgs[5].args[1]).toBe(1);
    } finally { await br.close(); await rx.close(); }
  });

  // blockUi: Haupt-Thread waehrend der Messung blockieren. Der Sequencer der App plant im Haupt-Thread und klingt dann
  // selbst verspaetet; geprueft wird dort nur, dass der Weg Worklet -> Worker -> Bridge keine Latenz dazugewinnt.
  for (const [name, steps, expectKick, blockUi] of [['Kick auf jedem Schlag', [0, 4, 8, 12], true, false], ['nur Hi-Hats', null, false, false], ['Kick, Haupt-Thread blockiert', [0, 4, 8, 12], true, true]]) {
    test(`Browser bis OSC: ${name}`, async ({ app, page }) => {
      test.setTimeout(90_000);
      const rx = await oscReceiver();
      const br = await startBridge({ wsPort: 0, oscPort: rx.port });
      try {
        await app.load();
        await app.openBeatArchitekt();
        await page.evaluate(({ steps }) => {
          for (const t of TRACKS) grid[t.key] = grid[t.key].map(() => ({ active: false, velocity: 1.0, pan: 0 }));
          if (steps) for (const s of steps) grid.kick[s].active = true;
          else for (let s = 0; s < STEPS; s += 2) grid.hihat[s].active = true;
          renderGrid(true);
        }, { steps });
        await page.click('#phase43VisualsToggleBtn');
        await page.fill('#visualsUrl', `ws://127.0.0.1:${br.port}/`);
        await page.fill('#visualsToken', br.token);
        await page.click('#visualsConnectBtn');
        await expect(page.locator('#visualsStatus')).toContainText('verbunden', { timeout: 5000 });
        await expect(page.locator('#visualsStatus')).toContainText('Merkmale starten mit dem ersten Play');
        await app.play();
        await page.waitForFunction(() => !!visualsState.node);
        await page.waitForTimeout(1500); // Einschwingen
        const from = Date.now();
        if (blockUi) await page.evaluate(async () => { for (let i = 0; i < 6; i++) { const t = performance.now(); while (performance.now() - t < 250); await new Promise(r => setTimeout(r, 400)); } });
        else await page.waitForTimeout(4000);
        const until = Date.now();
        await app.stop();
        await page.waitForTimeout(500);
        const bpm = await page.evaluate(() => bpm);
        const inWin = m => m.at >= from && m.at <= until;
        const kicks = rx.msgs.filter(m => m.address === '/ba/onset/kick' && inWin(m));
        const ticks = rx.msgs.filter(m => m.address === '/ba/beat/tick' && inWin(m));
        const beatPeriod = 60000 / bpm, expected = (until - from) / beatPeriod;
        console.log(`${name}: ${kicks.length} Kick-Onsets, ${ticks.length} Beat-Ticks in ${(until - from)} ms (erwartet ${expected.toFixed(1)} Schlaege)`);
        // Beat-Ticks: jeder Schlag genau einmal, Schlag im Takt zaehlt 0..3
        if (!blockUi) {
          expect(Math.abs(ticks.length - expected)).toBeLessThanOrEqual(1.5);
          for (let i = 1; i < ticks.length; i++) expect(ticks[i].args[1]).toBe((ticks[i - 1].args[1] + 1) % 4);
        }
        if (expectKick && blockUi) {
          expect(kicks.length).toBeGreaterThanOrEqual(Math.floor(expected) - 2);
        } else if (expectKick) {
          expect(Math.abs(kicks.length - expected)).toBeLessThanOrEqual(1.5);
          // Abstaende der Kick-Onsets in der Erfassungszeit (ts aus dem Bundle) entsprechen dem Tempo
          const tsOf = rx.msgs.reduce((acc, m, i) => { if (m.address === '/ba/onset/kick' && inWin(m)) acc.push(Number(rx.msgs[i + 1].args[0])); return acc; }, []);
          const iois = tsOf.slice(1).map((t, i) => t - tsOf[i]);
          expect(Math.max(...iois.map(d => Math.abs(d - beatPeriod)))).toBeLessThan(25);
        } else {
          expect(kicks.length).toBeLessThanOrEqual(1);
        }
        // Latenz Erfassung -> Ankunft beim OSC-Empfaenger (gleiche Uhr, lokal)
        const lat = rx.msgs.reduce((acc, m, i) => { if ((m.address === '/ba/onset/kick' || m.address === '/ba/beat/tick') && inWin(m)) acc.push(m.at - Number(rx.msgs[i + 1].args[0])); return acc; }, []);
        console.log(`  Latenz Erfassung bis OSC-Ankunft: Median ${pct(lat, 0.5)} ms, 95 % ${pct(lat, 0.95)} ms, max ${Math.max(...lat)} ms (${lat.length} Ereignisse)`);
        expect(lat.length).toBeGreaterThan(5);
        expect(pct(lat, 0.95)).toBeLessThan(20);
        // Baender, Lautheit, Phase liegen im gueltigen Bereich
        const bands = rx.msgs.filter(m => m.address === '/ba/bands' && inWin(m));
        expect(bands.length).toBeGreaterThan(200); // ca. 100 je Sekunde
        expect(bands.every(m => m.args.length === 4 && m.args.every(v => v >= 0 && v <= 1))).toBe(true);
        const phases = rx.msgs.filter(m => m.address === '/ba/beat' && inWin(m)).map(m => m.args[2]);
        expect(phases.every(p => p >= 0 && p < 1)).toBe(true);
        const lufs = rx.msgs.filter(m => m.address === '/ba/loudness' && inWin(m)).map(m => m.args[0]);
        const ol = rx.msgs.filter(m => m.address === '/ba/audio-latency' && inWin(m)).map(m => m.args[0]);
        expect(ol.length).toBeGreaterThan(0);
        expect(ol.every(v => v > 0 && v < 500)).toBe(true);
        expect(Math.max(...lufs)).toBeGreaterThan(-40);
        // Anzeige der Bridge-Statistik im Panel
        await expect(page.locator('#visualsLatency')).toContainText('Median', { timeout: 3000 });
        expect(await page.evaluate(() => visualsState.info.bridge.p95)).toBeLessThan(20);
      } finally { await br.close(); await rx.close(); }
    });
  }

  test('falsches Token: klare Meldung, keine Daten', async ({ app, page }) => {
    const rx = await oscReceiver();
    const br = await startBridge({ wsPort: 0, oscPort: rx.port });
    try {
      await app.load();
      await page.click('#phase43VisualsToggleBtn');
      await page.fill('#visualsUrl', `ws://127.0.0.1:${br.port}/`);
      await page.fill('#visualsToken', 'falsch');
      app.allowErrors(/WebSocket connection to .* failed/);
      await page.click('#visualsConnectBtn');
      await expect(page.locator('#visualsError')).toContainText('abgewiesen', { timeout: 5000 });
      expect(br.stats.rejected).toBeGreaterThanOrEqual(1);
      await page.fill('#visualsToken', '');
      await page.click('#visualsConnectBtn');
      await expect(page.locator('#visualsError')).toContainText('Token fehlt');
      expect(rx.msgs.length).toBe(0);
    } finally { await br.close(); await rx.close(); }
  });
});
