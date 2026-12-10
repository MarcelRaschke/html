// Phase 41: Kollaboration ueber Tabs (BroadcastChannel). Zwei echte Tabs im selben Browser-Kontext.
const { test, expect, openTool } = require('../helpers');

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
        // der Bearbeiter stuetzt sich auf seine Vergabe (l 2 vom Besitzer); Besitzer und Viewer ohne Vergabe
        ops.push({ k: key, v: Math.round(rnd() * 100) / 100, l: clocks[c], c, ...(c === ed ? { g: [2, owner] } : {}) });
      }
      // gleiche Lamport-Uhr auf demselben Schluessel von zwei Schreibern: Gleichstand muss die Client-ID entscheiden
      for (let i = 0; i < 50; i++) { const l = 1000 + i, k = `s:clap:${i % 8}:v`; ops.push({ k, v: i / 100, l, c: owner }, { k, v: 1 - i / 100, l, c: ed, g: [2, owner] }); }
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
      const early = collabMerge(d2, [{ k: 's:snare:0:a', v: true, l: 5, c: ed, g: [2, owner] }]);
      const pendingBefore = d2.pending.length;
      collabMerge(d2, base); collabRetryPending(d2);
      // Viewer darf keine Rollen vergeben und keinen zweiten Besitzer eintragen
      const forged = collabMerge(d2, [{ k: 'member:' + vw, v: { role: 'owner' }, l: 99, c: vw }, { k: 'room:owner', v: vw, l: 100, c: vw }]);
      const forgedRole = collabRoleOf(d2, vw);
      // Viewer ohne Vergabe: endgueltig abgelehnt, auch eine spaetere Befoerderung gibt die Operation nicht frei.
      // Eine Operation mit Verweis auf eine noch unbekannte Vergabe bleibt dagegen vorgemerkt.
      const noGrant = collabMerge(d2, [{ k: 's:hihat:1:a', v: true, l: 20, c: vw }]);
      const unknownGrant = collabMerge(d2, [{ k: 's:hihat:2:a', v: true, l: 21, c: vw, g: [500, owner] }]);
      collabMerge(d2, [{ k: 'member:' + vw, v: { role: 'editor', name: 'V' }, l: 30, c: owner }]);
      const afterPromotion = { h1: d2.regs.get('s:hihat:1:a')?.v ?? null, h2: d2.regs.get('s:hihat:2:a')?.v ?? null, pending: d2.pending.length };
      // dieselbe Vergabe trifft spaeter ein: jetzt gilt die vorgemerkte Operation
      collabMerge(d2, [{ k: 'member:' + vw, v: { role: 'editor', name: 'V' }, l: 500, c: owner }]);
      const lateGrant = d2.regs.get('s:hihat:2:a')?.v ?? null;
      const tieWinner = JSON.parse(runs[0]).find(([k]) => k === 's:clap:0:v')[1].c;
      // Besitzer stuft Admin ad herab, waehrend ad gleichzeitig x zum Bearbeiter macht: beide Zustellreihenfolgen
      // ergeben dieselbe Rolle fuer x (die Vergabe stuetzt sich auf ads Admin-Vergabe l 3)
      const ad = 'a-4', x = 'x-5';
      const adminGrant = { k: 'member:' + ad, v: { role: 'admin', name: 'A' }, l: 3, c: owner };
      const demote = { k: 'member:' + ad, v: { role: 'viewer', name: 'A' }, l: 10, c: owner };
      const grantX = { k: 'member:' + x, v: { role: 'editor', name: 'X' }, l: 10, c: ad, g: [3, owner] };
      const concurrent = [[demote, grantX], [grantX, demote]].map(seq => {
        const d = collabCreateDoc(); collabMerge(d, [base[0], adminGrant]);
        for (const op of seq) collabMerge(d, [op]);
        return { x: collabRoleOf(d, x), ad: collabRoleOf(d, ad), state: state(d) };
      });
      // nach der Herabstufung stuetzt sich ad auf die neue Vergabe und kann niemanden mehr befoerdern
      const dAfter = collabCreateDoc(); collabMerge(dAfter, [base[0], adminGrant, demote]);
      const lateGrant2 = collabMerge(dAfter, [{ k: 'member:' + vw, v: { role: 'editor' }, l: 11, c: ad, g: collabGrantRef(dAfter, ad) }]);
      return { concurrent: concurrent.map(c => [c.x, c.ad]), concurrentSame: concurrent[0].state === concurrent[1].state, demotedGrant: lateGrant2.rejected.length, noGrant: noGrant.rejected.length, unknownGrant: unknownGrant.pending, afterPromotion, lateGrant, tieWinner, same: new Set(runs).size, viewerWon, early: early.changed.size, pendingBefore, applied: d2.regs.get('s:snare:0:a')?.v,
        forged: forged.rejected.length, owner: d2.regs.get('room:owner').v, roleBefore: forgedRole };
    });
    expect(r.same).toBe(1);
    expect(r.tieWinner).toBe('o-1'); // 'o-1' > 'e-2' im Zeichenvergleich
    expect(r.viewerWon).toEqual([0, 0, 0, 0, 0]);
    expect(r.early).toBe(0);
    expect(r.pendingBefore).toBe(1);
    expect(r.applied).toBe(true);
    expect(r.forged).toBe(2);
    expect(r.owner).toBe('o-1');
    expect(r.roleBefore).toBe('viewer');
    expect(r.noGrant).toBe(1);
    expect(r.unknownGrant).toBe(1);
    expect(r.afterPromotion).toEqual({ h1: null, h2: null, pending: 1 });
    expect(r.lateGrant).toBe(true);
    expect(r.concurrent).toEqual([['editor', 'viewer'], ['editor', 'viewer']]);
    expect(r.concurrentSame).toBe(true);
    expect(r.demotedGrant).toBe(1);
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
    await openTool(page, '#phase33CollaborationToggleBtn');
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
    // die vorher ohne Berechtigung gesendete Operation wird durch die Befoerderung nicht nachtraeglich gueltig
    await settle([page], 300);
    expect(await page.evaluate(() => grid.bass[3].active)).toBe(false);
    expect(await p2.evaluate(() => grid.bass[3].active)).toBe(false);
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

  test('spaeter Beitretende erhalten Bearbeitungen inzwischen herabgestufter Bearbeiter und erledigte Kommentare', async ({ app, page }) => {
    const { p2, errors, room, benId } = await roomWithEditor(app, page);
    await p2.click('.ba-cell[data-track="bass"][data-step="5"]');
    await page.waitForFunction(() => grid.bass[5].active === true);
    const cid = await p2.evaluate(() => collabAddComment('Bass in Takt 2 ok?'));
    await page.waitForFunction(id => !!collabRoom.doc.regs.get('c:' + id), cid);
    expect(await page.evaluate(id => collabResolveComment(id), cid)).toBe(true);
    // Ben wird Viewer; seine fruehere Bearbeitung bleibt gueltig
    await page.evaluate(id => collabSetRole(id, 'viewer'), benId);
    await p2.waitForFunction(() => collabMyRole() === 'viewer');
    await settle([page], 300);

    const { p2: p3, errors: e3 } = await openSecondTab(page);
    await p3.evaluate(r => collabJoinRoom(r, 'Cleo'), room);
    await p3.waitForFunction(() => collabRoom.synced);
    await settle([p3], 400);
    expect(await p3.evaluate(() => grid.bass[5].active)).toBe(true);
    expect(await gridOf(p3)).toEqual(await gridOf(page));
    expect(await docOf(p3)).toBe(await docOf(page));
    expect(await p3.evaluate(() => collabRoom.doc.pending.length)).toBe(0);
    expect(await p3.evaluate(id => { const c = collabComments().find(x => x.id === id); return c && { text: c.text, resolved: c.resolved }; }, cid))
      .toEqual({ text: 'Bass in Takt 2 ok?', resolved: true });
    expect([...errors, ...e3]).toEqual([]);
    await p2.close(); await p3.close();
  });

  test('Tempo und Swing aus dem Raum erreichen den laufenden Sequencer des Empfaengers', async ({ app, page }) => {
    const { p2, errors } = await roomWithEditor(app, page);
    // Empfaenger im Vordergrund: im Hintergrund drosselt der Browser requestAnimationFrame
    await p2.bringToFront();
    await p2.click('#playBtn');
    await p2.waitForFunction(() => isPlaying && !!audioCtx && audioCtx.state === 'running');
    await p2.waitForTimeout(500);
    await page.evaluate(() => setBPM(90));
    await p2.waitForFunction(() => bpm === 90);
    const t0 = await p2.evaluate(() => audioCtx.currentTime);
    await p2.waitForTimeout(1500);
    // Abstand der danach geplanten Schritte: genau eine Schleife mit der neuen Schrittdauer
    const diffs = await p2.evaluate(t0 => {
      const times = [...schedulingState.scheduledEvents].map(k => k / 10000).filter(t => t > t0 + 0.3).sort((a, b) => a - b);
      return times.slice(1).map((t, i) => t - times[i]);
    }, t0);
    expect(diffs.length).toBeGreaterThan(4);
    for (const d of diffs) expect(d).toBeCloseTo(60 / 90 / 4, 2);
    await page.evaluate(() => setSwing(30));
    await p2.waitForFunction(() => swingAmount === 30);
    expect(await p2.evaluate(() => ({ swing: schedulerCache.cachedSwing, off: schedulerCache.swingOffsets[1], dur: schedulerCache.stepDuration })))
      .toEqual({ swing: 30, off: (60 / 90 / 4) * 0.3 * 0.25, dur: 60 / 90 / 4 });
    await p2.click('#playBtn');
    expect(errors).toEqual([]);
    await p2.close();
  });

  test('KI-Herkunft des Patterns gilt im ganzen Raum: Beitritt, Bearbeitung, menschliches Pattern', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    const { p2, errors } = await openSecondTab(page);
    // Anna hat ein KI-Pattern, Ben vorher ein anderes KI-Pattern (Remix)
    await page.evaluate(() => { grid.kick[0].active = true; renderGrid(true); setGridProvenance(aiProvenance('pattern', { title: 'Raum-Test' })); });
    await p2.evaluate(() => setGridProvenance(aiProvenance('remix', { strategy: 'alt' })));
    const room = await page.evaluate(() => collabCreateRoom('Anna'));
    await p2.evaluate(r => collabJoinRoom(r, 'Ben'), room);
    await p2.waitForFunction(() => collabRoom.synced);
    await p2.waitForFunction(() => gridProvenance && gridProvenance.system === 'pattern');
    const annaProv = await page.evaluate(() => JSON.stringify(gridProvenance));
    expect(await p2.evaluate(() => JSON.stringify(gridProvenance))).toBe(annaProv);
    expect(await p2.evaluate(() => ({ hidden: document.getElementById('aiPatternBadge').hidden, text: document.getElementById('aiPatternBadge').textContent })))
      .toEqual({ hidden: false, text: await page.evaluate(() => document.getElementById('aiPatternBadge').textContent) });
    // gespeichertes Pattern im Beitretenden-Tab traegt die Kennzeichnung
    const saved = await p2.evaluate(async () => {
      await savePattern('Ben-Raum');
      return new Promise((res, rej) => { const q = db.transaction([STORE_NAME]).objectStore(STORE_NAME).get(currentPatternId); q.onsuccess = () => res(q.result.provenance); q.onerror = () => rej(q.error); });
    });
    expect(saved && { system: saved.system, title: saved.title }).toEqual({ system: 'pattern', title: 'Raum-Test' });

    // Ben ist Bearbeiter und aendert einen Step: "manuell bearbeitet" erreicht Anna
    const benId = await p2.evaluate(() => collabRoom.clientId);
    await page.evaluate(id => collabSetRole(id, 'editor'), benId);
    await p2.waitForFunction(() => collabMyRole() === 'editor');
    await p2.click('.ba-cell[data-track="snare"][data-step="4"]');
    await page.waitForFunction(() => grid.snare[4].active === true && gridProvenance && gridProvenance.editedByUser === true);
    expect(await page.evaluate(() => document.getElementById('aiPatternBadge').textContent)).toContain('manuell bearbeitet');

    // Anna laedt ein menschliches Pattern (Herkunft null): Bens Kennzeichnung verschwindet
    await page.evaluate(() => setGridProvenance(null));
    await p2.waitForFunction(() => gridProvenance === null);
    expect(await p2.evaluate(() => document.getElementById('aiPatternBadge').hidden)).toBe(true);

    // gefaelschte Herkunft wird abgelehnt
    const forged = await page.evaluate(() => collabMerge(collabRoom.doc, [{ k: 'm:prov', v: { aiGenerated: false }, l: 99999, c: collabRoom.clientId }]).rejected.length);
    expect(forged).toBe(1);
    expect(await docOf(p2)).toBe(await docOf(page));
    expect(errors).toEqual([]);
    await p2.close();
  });

  test('Rueckkehr aus dem Back-Forward-Cache verbindet den Raum wieder, ohne Verlassen bleibt die Abmeldung', async ({ app, page }) => {
    // Playwright startet Chromium mit --disable-back-forward-cache; die Seitenereignisse werden deshalb wie beim
    // Einfrieren und Wiederherstellen ausgeloest (persisted = true)
    const { p2, errors, benId } = await roomWithEditor(app, page);
    const pageEvent = (p, type, persisted) => p.evaluate(([type, persisted]) => window.dispatchEvent(new PageTransitionEvent(type, { persisted })), [type, persisted]);
    await pageEvent(p2, 'pagehide', true);
    await page.waitForFunction(() => collabRoom.peers.size === 0);
    expect(await p2.evaluate(() => ({ active: collabRoom.active, hash: location.hash.startsWith('#raum=') }))).toEqual({ active: false, hash: true });
    // waehrend Ben weg ist, aendert Anna das Pattern
    await page.click('.ba-cell[data-track="clap"][data-step="6"]');
    await settle([page], 300);
    expect(await p2.evaluate(() => grid.clap[6].active)).toBe(false);

    await pageEvent(p2, 'pageshow', true);
    await p2.waitForFunction(() => collabRoom.active && grid.clap[6].active === true);
    expect(await p2.evaluate(() => [collabRoom.clientId, collabMyRole()])).toEqual([benId, 'editor']);
    await page.waitForFunction(id => collabRoom.peers.has(id), benId);
    // Ben schreibt weiter
    await p2.click('.ba-cell[data-track="bass"][data-step="7"]');
    await page.waitForFunction(() => grid.bass[7].active === true);
    expect(await docOf(p2)).toBe(await docOf(page));

    // Besitzerin allein im Raum: Dokument und Rolle ueberstehen die Rueckkehr
    await pageEvent(p2, 'pagehide', false);
    await page.waitForFunction(() => collabRoom.peers.size === 0);
    await pageEvent(p2, 'pageshow', false);
    expect(await p2.evaluate(() => collabRoom.active)).toBe(false);
    const before = await docOf(page);
    await pageEvent(page, 'pagehide', true);
    await pageEvent(page, 'pageshow', true);
    expect(await page.evaluate(() => [collabRoom.active, collabMyRole(), collabRoom.synced])).toEqual([true, 'owner', true]);
    expect(await docOf(page)).toBe(before);
    expect(errors).toEqual([]);
    await p2.close();
  });

  test('Undo im Raum nimmt nur eigene Aenderungen zurueck; Verlauf vor dem Beitritt wird verworfen', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    const { p2, errors } = await openSecondTab(page);
    // Ben hat vor dem Beitritt einen eigenen Verlauf
    await p2.click('.ba-cell[data-track="hihat"][data-step="9"]');
    expect(await p2.evaluate(() => undoStack.length)).toBeGreaterThan(0);
    const room = await page.evaluate(() => collabCreateRoom('Anna'));
    await p2.evaluate(r => collabJoinRoom(r, 'Ben'), room);
    await p2.waitForFunction(() => collabRoom.synced);
    expect(await p2.evaluate(() => [undoStack.map(s => s.label), redoStack.length, grid.hihat[9].active])).toEqual([['Raumzustand'], 0, false]);
    // Undo direkt nach dem Beitritt aendert nichts am Raum
    const before = await docOf(page);
    await p2.evaluate(() => undo());
    await settle([page], 300);
    expect(await docOf(page)).toBe(before);

    const benId = await p2.evaluate(() => collabRoom.clientId);
    await page.evaluate(id => collabSetRole(id, 'editor'), benId);
    await p2.waitForFunction(() => collabMyRole() === 'editor');
    // Ben: Kick 1 an; danach Anna: Snare 2 an und Bens Velocity-Feld auf Kick 1 unberuehrt
    await p2.click('.ba-cell[data-track="kick"][data-step="1"]');
    await page.waitForFunction(() => grid.kick[1].active === true);
    await page.click('.ba-cell[data-track="snare"][data-step="2"]');
    await page.evaluate(() => setBPM(131));
    await p2.waitForFunction(() => grid.snare[2].active === true && bpm === 131);
    // Ben macht ein Undo: nur sein Kick geht zurueck, Annas Snare und Tempo bleiben in beiden Tabs
    await p2.evaluate(() => undo());
    await page.waitForFunction(() => grid.kick[1].active === false);
    await settle([page], 300);
    for (const p of [page, p2]) expect(await p.evaluate(() => [grid.kick[1].active, grid.snare[2].active, bpm])).toEqual([false, true, 131]);
    // Redo stellt nur Bens Aenderung wieder her
    await p2.evaluate(() => redo());
    await page.waitForFunction(() => grid.kick[1].active === true);
    await settle([page], 300);
    for (const p of [page, p2]) expect(await p.evaluate(() => [grid.kick[1].active, grid.snare[2].active, bpm])).toEqual([true, true, 131]);
    expect(await docOf(p2)).toBe(await docOf(page));
    expect(errors).toEqual([]);
    await p2.close();
  });

  test('Beitretender bekommt den Zustand, auch wenn der einzige synchrone Tab beim Beitritt im Back-Forward-Cache war', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    await page.evaluate(() => { grid.perc[3].active = true; renderGrid(true); });
    const room = await page.evaluate(() => collabCreateRoom('Anna'));
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    const { p2, errors } = await openSecondTab(page);
    await p2.evaluate(r => collabJoinRoom(r, 'Cleo'), room);
    await p2.waitForTimeout(1500);
    expect(await p2.evaluate(() => collabRoom.synced)).toBe(false);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    // die wiederholte Anfrage des Wartenden erreicht die Zurueckgekehrte
    await p2.waitForFunction(() => collabRoom.synced && grid.perc[3].active === true, null, { timeout: 5000 });
    expect(await docOf(p2)).toBe(await docOf(page));
    expect(await p2.evaluate(() => collabRoom.notice)).toBe('');
    expect(errors).toEqual([]);
    await p2.close();
  });

  test('dupliziertes Tab mit derselben Client-ID erhaelt eine eigene ID und den Raumzustand', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    const room = await page.evaluate(() => { grid.kick[0].active = true; renderGrid(true); return collabCreateRoom('Anna'); });
    const annaId = await page.evaluate(() => collabRoom.clientId);
    const { p2: dup, errors } = await openSecondTab(page);
    // wie ein dupliziertes Tab: kopierter sessionStorage mit Annas Client-ID
    await dup.evaluate(([r, id]) => { sessionStorage.setItem('baCollabIds', JSON.stringify({ [r]: id })); collabJoinRoom(r, 'Anna (Kopie)'); }, [room, annaId]);
    await dup.waitForFunction(() => collabRoom.synced, null, { timeout: 5000 });
    const dupId = await dup.evaluate(() => collabRoom.clientId);
    expect(dupId).not.toBe(annaId);
    expect(await dup.evaluate(r => JSON.parse(sessionStorage.getItem('baCollabIds'))[r], room)).toBe(dupId);
    expect(await page.evaluate(() => collabRoom.clientId)).toBe(annaId);
    await page.waitForFunction(id => collabRoom.peers.has(id), dupId);
    expect(await gridOf(dup)).toEqual(await gridOf(page));
    expect(errors).toEqual([]);
    await dup.close();
  });
});
