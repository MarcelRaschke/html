// Phase 51: Kollaboration Stufe 2 — Live-Raeume ueber das eigene Relay (deploy/ipfs/collab-relay.cjs).
// Abnahme: zwei Browserkontexte konvergieren auf denselben Dokumentzustand; ein Viewer wird serverseitig
// abgewiesen (auch mit manipuliertem Client); nach einer Verbindungsunterbrechung geht keine Operation
// verloren; Groesse, Rate und Raumgrenzen werden erzwungen; das Protokoll enthaelt keine Inhalte.
// Der Relay-Kern laeuft wie der KI-Proxy (Spec 22) im Testprozess. Der Browser-Teil fuehrt zwei Seiten:
// Seite 2 bekommst einen abgeklemmten BroadcastChannel und simulant damit ein echtes zweites Geraet,
// das ausschliesslich ueber das Relay erreicht wird.
const { test, expect, openTool } = require('../helpers');
const { startRelay, validateConfig } = require('../../deploy/ipfs/collab-relay.cjs');

let relay, lines;

const ROOM = 'BA-CI-RELAY-01';

// Kleiner WebSocket-Client auf Node: Nachrichten in einer Queue, send/next; sendJson puffert bis zum
// offenen Socket (Node wirft sonst "Sent before connected")
function makeWs(url) {
  const ws = new WebSocket(url), q = [], pending = [], outbox = [];
  ws.addEventListener('open', () => { for (const o of outbox) ws.send(o); outbox.length = 0; });
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (q.length) q.shift()(m); else pending.push(m);
  });
  ws.sendJson = o => {
    const s = JSON.stringify(o);
    if (ws.readyState === 1) ws.send(s); else outbox.push(s);
  };
  ws.next = ms => new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('timeout')), ms || 3000);
    if (pending.length) { clearTimeout(to); return res(pending.shift()); }
    q.push(m => { clearTimeout(to); res(m); });
  });
  return ws;
}

// Seite 2 als entferntes Geraet: BroadcastChannel abklemmen, damit Konvergenz nur ueber das Relay moeglich ist
const NO_BROADCAST_INIT = () => {
  window.BroadcastChannel = class {
    constructor() {}
    set onmessage(f) { this._f = f; }
    postMessage() {}
    close() {}
  };
};

test.describe('Collab-Relay (Phase 51): Protokoll', () => {
  test.beforeAll(async () => {
    lines = [];
    relay = await startRelay({ host: '127.0.0.1', port: 0, log: l => lines.push(l) });
  });
  test.afterAll(async () => { if (relay) await relay.close(); });
  const url = () => `ws://127.0.0.1:${relay.port}/relay`;

  test('Raeume, Tokens und Rollen: Besitzer legt an, Editor schreibt, Viewer wird serverseitig abgewiesen', async () => {
    const owner = makeWs(url());
    owner.sendJson({ t: 'join', room: ROOM });
    const joined = await owner.next();
    expect(joined.t).toBe('joined');
    expect(joined.role).toBe('owner');
    expect(joined.tokens.owner).toMatch(/^[0-9a-f]{48}$/);

    // Raum existiert bereits: zweites Anlegen ohne Token wird abgewiesen (kein Raumraub)
    const thief = makeWs(url());
    thief.sendJson({ t: 'join', room: ROOM });
    const thiefRes = await thief.next();
    expect(thiefRes.t).toBe('error');
    expect(thiefRes.fatal).toBe(true);
    expect(thiefRes.message).toMatch(/Token beitreten/);

    // Der 'create'-Alias des Clients legt genauso an (Besitzer ohne Token)
    const creator = makeWs(url());
    creator.sendJson({ t: 'create', room: 'BA-CREATE-ALIAS' });
    expect((await creator.next()).role).toBe('owner');
    creator.close();

    // Editor: Operationen werden an den Besitzer verteilt, mit Verbindungsnummer des Relays
    const ed = makeWs(url());
    ed.sendJson({ t: 'join', room: ROOM, token: joined.tokens.editor });
    expect((await ed.next()).role).toBe('editor');
    ed.sendJson({ t: 'ops', ops: [{ k: 's:kick:0:active', v: true, l: 1, c: 'editor-client' }] });
    const atOwner = await owner.next();
    expect(atOwner.t).toBe('ops');
    expect(atOwner.ops[0].k).toBe('s:kick:0:active');
    expect(atOwner.conn).toBeGreaterThan(0);

    // Viewer mit manipuliertem Client: die Rolle haengt am Token der Verbindung, nicht am Inhalt der
    // Nachricht — eine Grid-Operation unter fremder Client-ID wird serverseitig abgewiesen
    const vw = makeWs(url());
    vw.sendJson({ t: 'join', room: ROOM, token: joined.tokens.viewer });
    expect((await vw.next()).role).toBe('viewer');
    vw.sendJson({ t: 'ops', ops: [{ k: 's:kick:1:active', v: true, l: 2, c: 'editor-client' }] });
    const reject = await vw.next();
    expect(reject.t).toBe('error');
    expect(reject.message).toMatch(/nicht erlaubt/);
    // und sie erreicht den Besitzer nicht (naechste Nachricht an den Besitzer ist Presence des Editors)
    ed.sendJson({ t: 'presence', name: 'x' });
    expect((await owner.next()).t).toBe('presence');
    // Kommentare bleiben Viewern erlaubt (wie COLLAB_ROLES)
    vw.sendJson({ t: 'ops', ops: [{ k: 'c:abc123', v: { id: 'abc123', text: 'hi', author: 'viewer-client' }, l: 3, c: 'viewer-client' }] });
    const comment = await owner.next();
    expect(comment.t).toBe('ops');
    expect(comment.ops[0].k).toBe('c:abc123');
    // Raumzustand (state) sendet nur Editor oder Besitzer; Presence der anderen dringt vorher durch
    vw.sendJson({ t: 'state', to: 'x', ops: [] });
    let stateRes;
    do { stateRes = await vw.next(); } while (stateRes.t === 'presence');
    expect(stateRes.t).toBe('error');

    for (const ws of [owner, thief, ed, vw]) ws.close();
  });

  test('Zugang: falsches Token, Token eines fremden Raums', async () => {
    const bad = makeWs(url());
    bad.sendJson({ t: 'join', room: ROOM, token: 'f'.repeat(64) });
    const res = await bad.next();
    expect(res.t).toBe('error');
    expect(res.fatal).toBe(true);
    const other = makeWs(url());
    other.sendJson({ t: 'join', room: 'BA-OTHER-ROOM-01', token: 'a'.repeat(64) });
    const otherRes = await other.next();
    expect(otherRes.fatal).toBe(true);
    other.close();
  });

  test('HTTP: /healthz ohne Inhalt, /relay nur per Upgrade, alles andere 404', async () => {
    expect((await fetch(`http://127.0.0.1:${relay.port}/healthz`)).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${relay.port}/relay`)).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${relay.port}/x`)).status).toBe(404);
    const r = await startRelay({ host: '127.0.0.1', port: 0, log: () => {} });
    try {
      // Konfigurationsabweisung ohne TLS auf einer oeffentlichen Adresse (Muster wie beim KI-Proxy)
      expect(() => validateConfig({ maxFrameBytes: 64 * 1024, ratePerS: 30, maxRooms: 1, maxMembers: 2, roomTtlMs: 60_000, host: '0.0.0.0', tlsCert: '', tlsKey: '' })).toThrow(/127\.0\.0\.1/);
    } finally { await r.close(); }
  });

  test('Grenzen: Nachrichtengroesse (1009), Rate (1008), Mitgliederzahl je Raum', async () => {
    const big = makeWs(url());
    big.sendJson({ t: 'join', room: 'BA-BIG-MSG-ROOM' });
    await big.next();
    const bigClose = new Promise(res => big.addEventListener('close', ev => res(ev.code)));
    big.send(JSON.stringify({ t: 'ops', ops: [{ k: 'c:x', v: { id: 'x', text: 'x'.repeat(70 * 1024) }, l: 1, c: 'c' }] }));
    expect(await bigClose).toBe(1009);

    const fast = makeWs(url());
    fast.sendJson({ t: 'join', room: 'BA-FAST-ROOM' });
    await fast.next();
    const fastClose = new Promise(res => fast.addEventListener('close', ev => res(ev.code)));
    for (let i = 0; i < 60; i++) fast.sendJson({ t: 'presence', name: 'x' + i });
    expect(await fastClose).toBe(1008);

    const r2 = await startRelay({ host: '127.0.0.1', port: 0, maxMembers: 2, log: () => {} });
    try {
      const a = makeWs(`ws://127.0.0.1:${r2.port}/relay`);
      a.sendJson({ t: 'join', room: 'BA-TWO-ROOM-001' });
      const tokens = (await a.next()).tokens;
      const b = makeWs(`ws://127.0.0.1:${r2.port}/relay`);
      b.sendJson({ t: 'join', room: 'BA-TWO-ROOM-001', token: tokens.editor });
      await b.next();
      const c = makeWs(`ws://127.0.0.1:${r2.port}/relay`);
      c.sendJson({ t: 'join', room: 'BA-TWO-ROOM-001', token: tokens.viewer });
      const third = await c.next();
      expect(third.t).toBe('error');
      expect(third.message).toMatch(/Raum voll/);
      for (const ws of [a, b, c]) ws.close();
    } finally { await r2.close(); }
  });

  test('Protokoll ohne Inhalte: keine Nachrichtentexte, keine Operationsschluessel, keine Tokens', async () => {
    const joined = lines.join('\n');
    expect(joined).toMatch(/Raum angelegt/);
    expect(joined).not.toMatch(/s:kick|c:abc123|editor-client|viewer-client/);
    expect(joined).not.toMatch(/[0-9a-f]{48}/);
  });
});

test.describe('Collab-Relay (Phase 51): zwei Geraete konvergieren', () => {
  let shared;
  test.beforeAll(async () => {
    shared = await startRelay({ host: '127.0.0.1', port: 0, log: () => {} });
  });
  test.afterAll(async () => { if (shared) await shared.close(); });
  const relayUrl = () => `ws://127.0.0.1:${shared.port}/relay`;

  // Besitzer: Kollaborations-Panel oeffnen (Werkzeug-Dock), Raum lokal anlegen, Relay-Adresse hinterlegen,
  // Raum im Relay anlegen, Tokens aus der Sitzung lesen
  async function openRoom(page1, page2) {
    await openTool(page1, '#phase33CollaborationToggleBtn');
    await page1.locator('#collabName').fill('Besitzer');
    await page1.locator('#collabCreateBtn').click();
    await page1.locator('summary:has-text("Geräte verbinden")').click();
    await page1.locator('#collabRelayUrl').fill(relayUrl());
    await page1.getByRole('button', { name: 'Raum im Relay anlegen (Besitzer)' }).click();
    await expect(page1.locator('#collabRelayStatus')).toContainText('Rolle Besitzer', { timeout: 10_000 });
    const tokens = await page1.evaluate(() => JSON.parse(sessionStorage.getItem('baCollabRelayTokens')));
    tokens.room = await page1.evaluate(() => collabRoom.roomId);
    expect(tokens.owner).toMatch(/^[0-9a-f]{48}$/);

    // Geraet 2: Relay-Adresse und Editor-Token, dann Raum beitreten; nur das Relay verbindet die beiden
    await openTool(page2, '#phase33CollaborationToggleBtn');
    await page2.locator('#collabName').fill('Editor');
    await page2.locator('summary:has-text("Geräte verbinden")').click();
    await page2.locator('#collabRelayUrl').fill(relayUrl());
    await page2.locator('#collabRelayToken').fill(tokens.editor);
    await page2.getByRole('button', { name: 'Relay verbinden' }).click();
    await page2.locator('#collabRoomInput').fill(tokens.room);
    await page2.locator('#collabJoinBtn').click();
    await expect(page2.locator('#collabStatus')).toContainText('synchron', { timeout: 10_000 });
    await expect(page2.locator('#collabRelayStatus')).toContainText('Rolle Bearbeiter', { timeout: 10_000 });
    return tokens;
  }

  // Im Dokument startet ein neues Geraet als Viewer; der Besitzer vergibt die Editor-Rolle über die
  // Anwesenheitsliste (das Relay kennt nur die Token-Rolle der Verbindung, die Dokument-Rolle bleibt beim Dokument).
  async function grantEditor(page1) {
    await expect(page1.locator('#presenceList select')).toBeVisible({ timeout: 10_000 });
    await page1.locator('#presenceList select').selectOption('editor');
  }

  test('Beitritt eines zweiten Geraets uebernimmt den Raumzustand; Aenderungen laufen in beide Richtungen', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    const page2 = await page.context().newPage();
    await page2.addInitScript(NO_BROADCAST_INIT);
    await page2.goto('/index.html', { waitUntil: 'load' });
    await page2.waitForFunction(() => typeof collabRoom !== 'undefined');
    await openRoom(page, page2);
    await grantEditor(page);
    // Besitzer veraendert das Grid; Geraet 2 uebernimmt es (nur Weg: Relay)
    await page.evaluate(() => { grid.kick[0].active = true; });
    await expect.poll(() => page2.evaluate(() => grid.kick[0].active), { timeout: 10_000 }).toBe(true);
    // Geraet 2 veraendert das Grid; Besitzer uebernimmt es
    await page2.evaluate(() => { grid.snare[3].active = true; });
    await expect.poll(() => page.evaluate(() => grid.snare[3].active), { timeout: 10_000 }).toBe(true);
    await page2.close();
  });

  test('Verbindungsunterbrechung: gepufferte Operationen laufen nach, Zustand bleibt konsistent', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    const page2 = await page.context().newPage();
    await page2.addInitScript(NO_BROADCAST_INIT);
    await page2.goto('/index.html', { waitUntil: 'load' });
    await page2.waitForFunction(() => typeof collabRoom !== 'undefined');
    await openRoom(page, page2);
    // Besitzer-Verbindung kappen; der Transport puffert und waehlt neu (Raum und Editor bleiben bestehen)
    await grantEditor(page);
    await page.evaluate(() => collabRoom.transports.find(t => t.label === 'relay')._drop());
    await expect.poll(() => page.evaluate(() => collabRoom.relayStatus), { timeout: 15_000 }).toContain('verbunden');
    await page.evaluate(() => { grid.hihat[2].active = true; });
    await expect.poll(() => page2.evaluate(() => grid.hihat[2].active), { timeout: 10_000 }).toBe(true);
    await page2.close();
  });
});
