// Phase 41: Kollaboration ueber Tabs (BroadcastChannel). Zwei echte Tabs im selben Browser-Kontext.
const { test, expect } = require('../helpers');

// Zweiter Tab mit eigener Fehlerpruefung
async function openSecondTab(page) {
  const p2 = await page.context().newPage();
  const errors = [];
  p2.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p2.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await p2.goto('/index.html', { waitUntil: 'load' });
  await p2.waitForFunction(() => typeof collabCreateRoom === 'function' && !!document.getElementById('beatGrid'));
  await p2.waitForTimeout(800);
  await p2.click('.nav-btn:has-text("Beat Architekt")');
  return { p2, errors };
}

const gridOf = p => p.evaluate(() => JSON.parse(JSON.stringify(grid)));
const docOf = p => p.evaluate(() => JSON.stringify([...collabRoom.doc.regs.entries()].sort(([a], [b]) => a.localeCompare(b))));

async function settle(pages, ms = 600) { await pages[0].waitForTimeout(ms); }

async function roomWithEditor(app, page) {
  await app.load();
  await app.openBeatArchitekt();
  const { p2, errors } = await openSecondTab(page);
  const room = await page.evaluate(() => collabCreateRoom('Anna'));
  await p2.evaluate(r => collabJoinRoom(r, 'Ben'), room);
  await p2.waitForFunction(() => collabRoom.synced);
  await page.waitForFunction(() => collabRoom.peers.size === 1);
  const benId = await p2.evaluate(() => collabRoom.clientId);
  await page.evaluate(id => collabSetRole(id, 'editor'), benId);
  await p2.waitForFunction(() => collabMyRole() === 'editor');
  return { p2, errors, room, benId };
}

test.describe('Kollaboration (Phase 41)', () => {
  test('Dokument: Zusammenfuehren ist unabhaengig von Reihenfolge und Wiederholung, Rollen gelten je Operation', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(() => {
      let seed = 41; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      const owner = 'o-1', ed = 'e-2', vw = 'v-3';
      const base = [{ k: 'room:owner', v: owner, l: 1, c: owner }, { k: 'member:' + ed, v: { role: 'editor', name: 'E' }, l: 2, c: owner }];
      const ops = [];
      const clocks = { [owner]: 2, [ed]: 2, [vw]: 2 };
      for (let i = 0; i < 400; i++) {
        const c = [owner, ed, vw][Math.floor(rnd() * 3)];
        clocks[c] += 1 + Math.floor(rnd() * 2);
        const key = `s:kick:${Math.floor(rnd() * 4)}:${['a', 'v', 'p'][Math.floor(rnd() * 3)]}`;
        ops.push({ k: key, v: Math.round(rnd() * 100) / 100, l: clocks[c], c });
      }
      // gleiche Lamport-Uhr auf demselben Schluessel von zwei Schreibern: Gleichstand muss die Client-ID entscheiden
      for (let i = 0; i < 50; i++) { const l = 1000 + i, k = `s:clap:${i % 8}:v`; ops.push({ k, v: i / 100, l, c: owner }, { k, v: 1 - i / 100, l, c: ed }); }
      const shuffle = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
      const state = doc => JSON.stringify([...doc.regs.entries()].sort(([a], [b]) => a.localeCompare(b)));
      const runs = [];
      for (let n = 0; n < 5; n++) {
        const d = collabCreateDoc();
        // Reihenfolge zufaellig, auch Rollenvergabe nach den Bearbeitungen; einige Operationen doppelt
        const all = shuffle([...base, ...ops, ...ops.slice(0, 50)]);
        for (let i = 0; i < all.length; i += 7) { collabMerge(d, all.slice(i, i + 7)); collabRetryPending(d); }
        runs.push(state(d));
      }
      const viewerWon = runs.map(s => JSON.parse(s).filter(([, r]) => r.c === vw).length);
      // Bearbeitung trifft vor der Rollenvergabe ein: vorgemerkt, danach angewendet
      const d2 = collabCreateDoc();
      const early = collabMerge(d2, [{ k: 's:snare:0:a', v: true, l: 5, c: ed }]);
      const pendingBefore = d2.pending.length;
      collabMerge(d2, base); collabRetryPending(d2);
      // Viewer darf keine Rollen vergeben und keinen zweiten Besitzer eintragen
      const forged = collabMerge(d2, [{ k: 'member:' + vw, v: { role: 'owner' }, l: 99, c: vw }, { k: 'room:owner', v: vw, l: 100, c: vw }]);
      const tieWinner = JSON.parse(runs[0]).find(([k]) => k === 's:clap:0:v')[1].c;
      return { tieWinner, same: new Set(runs).size, viewerWon, early: early.changed.size, pendingBefore, applied: d2.regs.get('s:snare:0:a')?.v,
        forged: forged.rejected.length, owner: d2.regs.get('room:owner').v, role: collabRoleOf(d2, vw) };
    });
    expect(r.same).toBe(1);
    expect(r.tieWinner).toBe('o-1'); // 'o-1' > 'e-2' im Zeichenvergleich
    expect(r.viewerWon).toEqual([0, 0, 0, 0, 0]);
    expect(r.early).toBe(0);
    expect(r.pendingBefore).toBe(1);
    expect(r.applied).toBe(true);
    expect(r.forged).toBe(2);
    expect(r.owner).toBe('o-1');
    expect(r.role).toBe('viewer');
  });

  test('zwei Tabs: Beitritt uebernimmt den Raum, Aenderungen und Praesenz kommen an, Viewer kann nichts schreiben', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    const { p2, errors } = await openSecondTab(page);
    // Ben hat vorher ein anderes lokales Pattern
    await p2.evaluate(() => { grid.kick[1].active = true; grid.snare[2].active = true; renderGrid(true); });
    await page.evaluate(() => { grid.kick[0].active = true; grid.hihat[4].velocity = 0.6; bpm = 128; renderGrid(true); });
    const room = await page.evaluate(() => collabCreateRoom('Anna'));
    expect(room).toMatch(/^BA-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    await p2.evaluate(r => collabJoinRoom(r, 'Ben'), room);
    await p2.waitForFunction(() => collabRoom.synced);
    expect(await gridOf(p2)).toEqual(await gridOf(page));
    expect(await p2.evaluate(() => bpm)).toBe(128);

    // Praesenz mit Cursor
    await p2.hover('.ba-cell[data-track="clap"][data-step="5"]');
    await expect(page.locator('#presenceList')).toContainText('Ben');
    await expect(page.locator('#presenceList')).toContainText('clap 6', { timeout: 3000 });
    await expect(page.locator('.ba-cell[data-track="clap"][data-step="5"]')).toHaveClass(/collab-remote/);
    await page.click('#phase33CollaborationToggleBtn');
    await expect(page.locator('#collabStatus')).toContainText('Rolle Besitzer · 2 im Raum · synchron');

    // Anna (Besitzerin) aendert, Ben sieht es
    await page.click('.ba-cell[data-track="perc"][data-step="7"]');
    await p2.waitForFunction(() => grid.perc[7].active === true);

    // Ben ist Viewer: Klick wird zurueckgesetzt, Anna bleibt unveraendert
    await p2.click('.ba-cell[data-track="bass"][data-step="2"]');
    await settle([p2], 400);
    expect(await p2.evaluate(() => grid.bass[2].active)).toBe(false);
    expect(await page.evaluate(() => grid.bass[2].active)).toBe(false);
    expect(await p2.evaluate(() => collabRoom.notice)).toMatch(/Nur Lesen: Rolle Viewer/);
    await expect(p2.locator('#beatGrid')).toHaveClass(/collab-readonly/);
    // auch Tempo und Rollen nicht
    await p2.evaluate(() => { bpm = 90; });
    await settle([p2], 400);
    expect(await p2.evaluate(() => bpm)).toBe(128);
    expect(await p2.evaluate(() => collabSetRole(collabRoom.clientId, 'admin'))).toBe(false);
    // auch an der Oberflaeche vorbei gesendete Operationen lehnt Anna ab
    await p2.evaluate(() => collabSend({ t: 'ops', ops: [{ k: 's:bass:3:a', v: true, l: 9999, c: collabRoom.clientId }, { k: 'member:' + collabRoom.clientId, v: { role: 'admin', name: 'Ben' }, l: 9999, c: collabRoom.clientId }] }));
    await settle([page], 300);
    expect(await page.evaluate(() => grid.bass[3].active)).toBe(false);
    expect(await page.evaluate(id => collabRoleOf(collabRoom.doc, id), await p2.evaluate(() => collabRoom.clientId))).toBe('viewer');
    // Kommentieren darf ein Viewer laut Rollentabelle aus Phase 33
    await p2.evaluate(() => collabAddComment('Kick in Takt 2 lauter?'));
    await expect(page.locator('#commentsList')).toContainText('Ben: Kick in Takt 2 lauter?');

    // Anna macht Ben zum Bearbeiter ueber die Oberflaeche
    await page.selectOption('#presenceList select', 'editor');
    await p2.waitForFunction(() => collabMyRole() === 'editor');
    await p2.click('.ba-cell[data-track="bass"][data-step="2"]');
    await page.waitForFunction(() => grid.bass[2].active === true);
    await p2.evaluate(() => setBPM(132));
    await page.waitForFunction(() => bpm === 132);
    await settle([page]);
    expect(await gridOf(p2)).toEqual(await gridOf(page));
    expect(await docOf(p2)).toBe(await docOf(page));

    // Verlassen: Anna sieht Ben nicht mehr
    await p2.evaluate(() => collabLeaveRoom());
    await expect(page.locator('#presenceList')).not.toContainText('Ben', { timeout: 3000 });
    expect(errors).toEqual([]);
    await p2.close();
  });

  test('gleichzeitige Bearbeitung desselben Steps in zwei Tabs konvergiert ohne Datenverlust', async ({ app, page }) => {
    const { p2, errors } = await roomWithEditor(app, page);
    // Beide aendern denselben Step im selben Moment: Anna Aktiv + Velocity, Ben Aktiv + Pan
    await Promise.all([
      page.evaluate(() => { grid.kick[3].active = true; grid.kick[3].velocity = 0.4; }),
      p2.evaluate(() => { grid.kick[3].active = false; grid.kick[3].pan = -0.5; })
    ]);
    await settle([page], 800);
    const [a, b] = [await gridOf(page), await gridOf(p2)];
    expect(a).toEqual(b);
    expect(a.kick[3].velocity).toBe(0.4); // Annas Feld bleibt
    expect(a.kick[3].pan).toBe(-0.5);     // Bens Feld bleibt
    expect(typeof a.kick[3].active).toBe('boolean');

    // Last: 25 Runden, in jeder aendern beide gleichzeitig zufaellige Felder derselben vier Steps
    await Promise.all([page, p2].map((p, n) => p.evaluate(async seed => {
      let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 25; i++) {
        const st = grid.snare[Math.floor(rnd() * 4)], f = Math.floor(rnd() * 3);
        if (f === 0) st.active = rnd() > 0.5; else if (f === 1) st.velocity = Math.round(rnd() * 100) / 100; else st.pan = Math.round((rnd() * 2 - 1) * 100) / 100;
        await new Promise(r => setTimeout(r, 20 + rnd() * 60));
      }
    }, 1234 + n * 777)));
    await settle([page], 1000);
    expect(await gridOf(p2)).toEqual(await gridOf(page));
    expect(await docOf(p2)).toBe(await docOf(page));
    // dritter Tab tritt spaeter bei und erhaelt denselben Stand
    const { p2: p3, errors: e3 } = await openSecondTab(page);
    await p3.evaluate(r => collabJoinRoom(r, 'Cleo'), await page.evaluate(() => collabRoom.roomId));
    await p3.waitForFunction(() => collabRoom.synced);
    await settle([p3], 400);
    expect(await gridOf(p3)).toEqual(await gridOf(page));
    expect(await docOf(p3)).toBe(await docOf(page));
    expect([...errors, ...e3]).toEqual([]);
    await p2.close(); await p3.close();
  });
});
