// Phase 48: Cloud Sync mit dem eigenen Firebase-Projekt.
// Abnahme laut Roadmap:
// - Ohne Konfiguration und Einwilligung geht kein Abruf an Google, das SDK wird nicht geladen, der Status sagt "nicht verbunden".
// - Gegen den Firebase Local Emulator (Auth und Firestore): Hochladen in einem Browserkontext, Laden in einem zweiten;
//   Konflikt bei gleichzeitiger Aenderung mit dokumentiertem Ergebnis; Loeschung lokal und in der Cloud.
// Die Emulator-Tests laufen nur unter "firebase emulators:exec" (setzt FIRESTORE_EMULATOR_HOST und FIREBASE_AUTH_EMULATOR_HOST),
// in der CI im Job "Cloud Sync (Firebase-Emulator)". Die Rules-Tests liegen in deploy/firebase/test.
const { test, expect, openTool } = require('../helpers');
const fs = require('fs');
const path = require('path');

const PROJECT = 'demo-beat-architekt';
const EMU = { auth: process.env.FIREBASE_AUTH_EMULATOR_HOST || '', firestore: process.env.FIRESTORE_EMULATOR_HOST || '' };
// Die App spricht den Emulator auf den festen Ports aus deploy/firebase/firebase.json an
const hasEmulator = EMU.auth === '127.0.0.1:9099' && EMU.firestore === '127.0.0.1:8080';
const GOOGLE = /googleapis\.com|gstatic\.com|firebaseio\.com|firebaseapp\.com|google\.com|googleusercontent\.com|firebase\.google/;
const SDK_URL = /assets\/vendor\/firebase-/;
const PASSWORD = 'Sync-Test-Passwort-2026';

async function emulator(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const FS = `http://${EMU.firestore}/v1/projects/${PROJECT}/databases/(default)/documents`;

// Alle Dokumente unter users/{uid}/patterns, an den Rules vorbei (Emulator-Admin)
async function cloudDocs(uid) {
  const r = await emulator('GET', `${FS}/users/${uid}/patterns?pageSize=100`);
  return (r.json.documents || []).map(d => {
    const f = d.fields;
    return { id: d.name.split('/').pop(), name: f.name.stringValue, rev: Number(f.rev.integerValue), deleted: f.deleted.booleanValue, data: f.data.stringValue };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

async function signInWorks(email, password) {
  const r = await fetch(`http://${EMU.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  return r.status === 200;
}

async function loadApp(page) {
  await page.goto('/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof cloudSyncNow === 'function' && !!document.getElementById('playBtn'));
  await page.waitForTimeout(500);
}

// Einrichten ueber den Dialog der App: Konfiguration, Einwilligung, Anmeldung; wartet auf den ersten Abgleich
async function connect(page, email, { create = false } = {}) {
  await page.click('#cloudSyncToggle');
  await page.fill('#firebaseApiKey', 'demo-api-key-0123');
  await page.fill('#firebaseProjectId', PROJECT);
  await page.selectOption('#firebaseRegion', 'europe-west6');
  await page.fill('#firebaseEmulatorHost', '127.0.0.1');
  await page.fill('#cloudEmail', email);
  await page.fill('#cloudPassword', PASSWORD);
  await page.check('#cloudSyncConsent');
  await page.getByRole('button', { name: create ? 'Konto anlegen' : 'Anmelden', exact: true }).click();
  await expect(page.locator('#cloudSyncStatus')).toContainText('Synchronisiert', { timeout: 20_000 });
  await expect(page.locator('#cloudAccount')).toHaveText(`Angemeldet für diese Sitzung: ${email}`);
  await expect(page.locator('#cloudPassword')).toHaveValue('');
  await page.click('#cloudSyncModal button:has-text("Cancel")');
  return page.evaluate(() => cloud.user.uid);
}

// Pattern mit gesetzten Steps speichern (ueber die App) und abgleichen
async function savePatternWith(page, name, steps) {
  return page.evaluate(async ([n, s]) => {
    clearGrid();
    for (const [track, i] of s) grid[track][i].active = true;
    const id = await savePattern(n, 'techno');
    await cloudSyncNow();
    return id;
  }, [name, steps]);
}

// Lokale Aenderung an einem gespeicherten Pattern, ohne abzugleichen (so wie ein Batch-Remix auf einem Geraet ohne Verbindung)
async function editLocally(page, id, track, step) {
  await page.evaluate(async ([pid, t, s]) => {
    const p = (await cloudReadLocal()).find(x => x.id === pid);
    p.grid[t][s].active = true;
    p.lastModified = new Date().toISOString();
    await cloudPutLocal(p);
  }, [id, track, step]);
}

const library = page => page.evaluate(async () => (await cloudReadLocal())
  .map(p => ({ id: p.id, name: p.name, rev: p.cloud ? p.cloud.rev : 0, active: Object.entries(p.grid).flatMap(([t, steps]) => steps.map((s, i) => (s.active ? `${t}${i}` : null)).filter(Boolean)) }))
  .sort((a, b) => a.name.localeCompare(b.name)));

// Zweites Geraet: eigener Browserkontext (eigener Speicher), Fehler werden wie in der Fixture gesammelt
async function secondDevice(browser, baseURL) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss().catch(() => {}); });
  await loadApp(page);
  await page.click('.nav-btn:has-text("Beat Architekt")');
  return { context, page, errors };
}

test.describe('Cloud Sync (Phase 48)', () => {
  test('ohne Konfiguration und Einwilligung: kein Abruf zu Google, kein SDK, Status "nicht verbunden"', async ({ app, page }) => {
    const urls = [];
    page.on('request', r => urls.push(r.url()));
    await app.load();
    await app.openBeatArchitekt();
    await expect(page.locator('#syncStatusBadge')).toBeHidden();

    // Konfiguration eingetragen, Einwilligung fehlt: keine Anmeldung, kein SDK
    await page.click('#cloudSyncToggle');
    await expect(page.locator('#cloudSyncStatus')).toHaveText('Cloud Sync aus');
    await page.fill('#firebaseApiKey', 'AIzaDemoKey0123456789');
    await page.fill('#firebaseProjectId', 'beat-architekt-sync');
    await page.fill('#cloudEmail', 'dj@example.test');
    await page.fill('#cloudPassword', PASSWORD);
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
    await expect(page.locator('#cloudSyncStatus')).toHaveText('✗ bitte zuerst die Einwilligung zur Übermittlung an Google bestätigen');
    await page.click('#cloudSyncModal button:has-text("Cancel")');

    // Speichern und Abgleich ohne Anmeldung: lokal gespeichert, ehrlicher Status statt "Synced"
    await page.evaluate(() => savePattern('Nur lokal', 'techno'));
    const r = await page.evaluate(() => cloudSyncNow());
    expect(r).toEqual({ ok: false, error: 'nicht angemeldet' });
    expect(await page.evaluate(() => [document.getElementById('syncStatusBadge').className, document.getElementById('syncStatusText').textContent]))
      .toEqual(['sync-badge offline', '✗ Nicht verbunden: nicht angemeldet']);

    // Eingeschaltet, aber ohne Sitzung in diesem Tab: nach dem Neuladen "nicht verbunden", weiterhin kein Abruf
    await page.evaluate(() => localStorage.setItem('cloudSyncEnabled', 'true'));
    await app.load();
    await expect(page.locator('#syncStatusText')).toHaveText('✗ Nicht verbunden: nicht angemeldet');
    expect(await page.evaluate(() => [typeof firebase, cloudSyncExport().sdk.loaded, cloudSyncExport().signedIn])).toEqual(['undefined', false, false]);

    expect(urls.filter(u => GOOGLE.test(u)), 'Abrufe zu Google').toEqual([]);
    expect(urls.filter(u => SDK_URL.test(u)), 'Firebase-SDK geladen').toEqual([]);
    expect(urls.every(u => u.startsWith('http://127.0.0.1:') || u.startsWith('data:') || u.startsWith('blob:')), urls.join('\n')).toBe(true);
  });

  test('SDK: drei Dateien aus assets/vendor mit SRI; eine veraenderte Datei wird nicht ausgefuehrt', async ({ app, page }) => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
    const crypto = require('crypto');
    const files = [...src.matchAll(/\{ src: '(assets\/vendor\/firebase-13\.5\.1\/[^']+)', integrity: '(sha384-[^']+)' \}/g)];
    expect(files.map(m => path.basename(m[1]))).toEqual(['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js']);
    for (const [, file, integrity] of files) {
      const buf = fs.readFileSync(path.join(__dirname, '..', '..', file));
      expect('sha384-' + crypto.createHash('sha384').update(buf).digest('base64'), file).toBe(integrity);
    }
    // Manipulierte Auslieferung: der Browser verweigert die Ausfuehrung, die App meldet es
    app.allowErrors(/Failed to find a valid digest in the 'integrity' attribute/);
    await page.route('**/assets/vendor/firebase-13.5.1/firebase-app-compat.js', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.firebase = { manipuliert: true };' }));
    await app.load();
    const err = await page.evaluate(() => loadFirebaseSdk().then(() => 'geladen', e => e.message));
    expect(err).toBe('Firebase-SDK nicht ladbar oder verändert (assets/vendor/firebase-13.5.1/firebase-app-compat.js)');
    expect(await page.evaluate(() => typeof firebase)).toBe('undefined');
  });

  test.describe('gegen den Firebase Local Emulator', () => {
    test.skip(!hasEmulator, 'nur mit Firebase-Emulator: cd deploy/firebase && npx firebase emulators:exec --only auth,firestore "cd ../../tests && npx playwright test specs/24-cloud-sync.spec.js"');

    test.beforeEach(async () => {
      expect((await emulator('DELETE', `http://${EMU.firestore}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`)).status).toBe(200);
      expect((await emulator('DELETE', `http://${EMU.auth}/emulator/v1/projects/${PROJECT}/accounts`)).status).toBe(200);
    });

    test('Hochladen in einem Browserkontext, Laden in einem zweiten; Sitzung nur fuer den Tab', async ({ app, page, browser, baseURL }) => {
      const email = 'geraet-a@example.test';
      await app.load();
      await app.openBeatArchitekt();
      const uid = await connect(page, email, { create: true });
      const id = await savePatternWith(page, 'Cloud-Techno', [['kick', 0], ['kick', 8], ['hihat', 2]]);
      await expect(page.locator('#syncStatusText')).toContainText('✓ Synchronisiert');

      // In der Cloud: unter der eigenen uid, Revision 1, Inhalt als JSON ohne die lokale Cloud-Basis
      const docs = await cloudDocs(uid);
      expect(docs.map(d => [d.id, d.name, d.rev, d.deleted])).toEqual([[id, 'Cloud-Techno', 1, false]]);
      const stored = JSON.parse(docs[0].data);
      expect(stored.cloud).toBeUndefined();
      expect(stored.grid.kick[8].active).toBe(true);

      // Zweites Geraet: Anmeldung mit derselben E-Mail ergibt dieselbe uid und laedt das Pattern
      const b = await secondDevice(browser, baseURL);
      try {
        expect(await connect(b.page, email)).toBe(uid);
        expect(await library(b.page)).toEqual([{ id, name: 'Cloud-Techno', rev: 1, active: ['kick0', 'kick8', 'hihat2'] }]);
        await b.page.evaluate(i => loadPatternById(i), id);
        expect(await b.page.evaluate(() => [grid.kick[0].active, grid.kick[8].active, grid.snare[4].active])).toEqual([true, true, false]);

        // Neu laden im selben Tab: Sitzung aus dem sessionStorage, Abgleich ohne erneute Anmeldung
        await loadApp(b.page);
        await expect(b.page.locator('#syncStatusText')).toContainText('✓ Synchronisiert', { timeout: 20_000 });
        // Neuer Tab: keine Sitzung, kein SDK, ehrlicher Status
        const tab = await b.context.newPage();
        const tabUrls = [];
        tab.on('request', r => tabUrls.push(r.url()));
        await loadApp(tab);
        await expect(tab.locator('#syncStatusText')).toHaveText('✗ Nicht verbunden: nicht angemeldet');
        expect(tabUrls.filter(u => SDK_URL.test(u) || /:9099|:8080/.test(u))).toEqual([]);
        // Kein Passwort im Speicher; die Anmeldung liegt nur im sessionStorage des ersten Tabs
        const storage = await b.page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
        expect(storage).not.toContain(PASSWORD);
        expect(await b.page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('firebase:authUser:')))).toEqual(['firebase:authUser:demo-api-key-0123:beat-architekt']);
        expect(await b.page.evaluate(() => Object.keys(localStorage).filter(k => /firebase:/.test(k)))).toEqual([]);
        expect(b.errors).toEqual([]);
      } finally {
        await b.context.close();
      }

      // Datenexport: Sync-Status mit Ablageort, Region und Drittland
      const exp = await page.evaluate(() => privacyCollect());
      expect(exp.cloudSync).toMatchObject({ enabled: true, configured: true, projectId: PROJECT, region: 'europe-west6', emulator: '127.0.0.1', signedIn: true, email, uid, cloudPath: `users/${uid}/patterns`, status: 'synced', pendingDeletions: 0, conflicts: [] });
      expect(exp.cloudSync.thirdCountry).toMatch(/^keine \(lokaler Firebase-Emulator\)/);
      const session = exp.sessionStorage.find(e => e.key === 'firebase:authUser:*');
      expect(session).toMatchObject({ present: true, secret: true });
      expect(String(session.value)).toMatch(/^\[geschwaerzt: \d+ Zeichen\]$/);
      expect(exp.sdkIndexedDB.map(d => [d.name, d.present])).toEqual([['firebase-heartbeat-database', true], ['firebaseLocalStorageDb', true]]);
    });

    test('Konflikt bei gleichzeitiger Aenderung: Cloud-Fassung bleibt, lokale Fassung als Kopie', async ({ app, page, browser, baseURL }) => {
      const email = 'konflikt@example.test';
      await app.load();
      await app.openBeatArchitekt();
      const uid = await connect(page, email, { create: true });
      const id = await savePatternWith(page, 'Groove', [['kick', 0]]);
      const b = await secondDevice(browser, baseURL);
      try {
        await connect(b.page, email);
        expect((await library(b.page)).map(p => [p.name, p.rev])).toEqual([['Groove', 1]]);

        // Beide aendern dasselbe Pattern auf Revision 1. A gleicht zuerst ab und schreibt Revision 2.
        await editLocally(page, id, 'snare', 4);
        await editLocally(b.page, id, 'clap', 12);
        expect(await page.evaluate(() => cloudSyncNow())).toMatchObject({ ok: true, uploaded: 1, conflicts: 0 });

        // B findet Revision 2 statt 1: Konflikt. Die Cloud-Fassung (von A) bleibt unter der ID, Bs Fassung wird Kopie.
        const rb = await b.page.evaluate(() => cloudSyncNow());
        expect(rb).toMatchObject({ ok: true, conflicts: 1, uploaded: 1 });
        await expect(b.page.locator('#syncStatusText')).toContainText('1 Konflikt: beide Fassungen behalten');
        const libB = await library(b.page);
        expect(libB.map(p => [p.name.replace(/ \(Konflikt .*\)$/, ' (Konflikt …)'), p.rev, p.active.join()])).toEqual([
          ['Groove', 2, 'kick0,snare4'],
          ['Groove (Konflikt …)', 1, 'kick0,clap12']
        ]);
        const copy = libB[1];
        expect(copy.id).not.toBe(id);

        // Dokumentiertes Ergebnis im Konfliktprotokoll und im Datenexport
        const conflicts = await b.page.evaluate(() => privacyCollect().then(d => d.cloudSync.conflicts));
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({ patternId: id, name: 'Groove', remoteRev: 2, copyId: copy.id, copyName: copy.name, result: 'Cloud-Fassung unter der ID behalten, lokale Fassung als Kopie gespeichert' });

        // Cloud: beide Fassungen; A erhaelt die Kopie beim naechsten Abgleich
        expect((await cloudDocs(uid)).map(d => [d.id, d.rev, d.deleted])).toEqual([[id, 2, false], [copy.id, 1, false]]);
        expect(await page.evaluate(() => cloudSyncNow())).toMatchObject({ ok: true, downloaded: 1, conflicts: 0 });
        expect((await library(page)).map(p => [p.id, p.rev, p.active.join()])).toEqual([[id, 2, 'kick0,snare4'], [copy.id, 1, 'kick0,clap12']]);
        expect(b.errors).toEqual([]);
      } finally {
        await b.context.close();
      }
    });

    test('Loeschung: Pattern auf dem zweiten Geraet entfernt; Datenschutz-Panel loescht Cloud-Daten und Konto', async ({ app, page, browser, baseURL }) => {
      const email = 'loeschen@example.test';
      await app.load();
      await app.openBeatArchitekt();
      const uid = await connect(page, email, { create: true });
      const keep = await savePatternWith(page, 'Bleibt', [['kick', 0]]);
      const gone = await savePatternWith(page, 'Weg', [['snare', 4]]);
      const b = await secondDevice(browser, baseURL);
      try {
        await connect(b.page, email);
        expect((await library(b.page)).map(p => p.name)).toEqual(['Bleibt', 'Weg']);

        // A loescht: Grabstein ohne Inhalt in der Cloud, B zieht nach
        await page.evaluate(async i => { await deletePattern(i); await cloudSyncNow(); }, gone);
        const docs = await cloudDocs(uid);
        expect(docs.map(d => [d.id, d.name, d.rev, d.deleted])).toEqual([[gone, '', 2, true], [keep, 'Bleibt', 1, false]]);
        expect(docs[0].data).toBe('');
        expect(await b.page.evaluate(() => cloudSyncNow())).toMatchObject({ ok: true, deleted: 1 });
        expect((await library(b.page)).map(p => p.name)).toEqual(['Bleibt']);
        expect(b.errors).toEqual([]);
      } finally {
        await b.context.close();
      }

      // Datenschutz-Panel auf A: falsches Passwort bricht ab, lokal bleibt alles
      app.allowErrors(/Failed to load resource: the server responded with a status of 400/);
      await openTool(page, '#privacyToggleBtn');
      await page.check('#privacyDeleteCloud');
      await page.fill('#privacyCloudPassword', 'falsches-passwort-123');
      await page.click('#privacyDeleteBtn');
      await page.click('#privacyDeleteBtn');
      await expect(page.locator('#privacyStatus')).toHaveText('Cloud-Löschung fehlgeschlagen: E-Mail oder Passwort falsch. Lokal wurde nichts gelöscht.');
      expect((await library(page)).map(p => p.name)).toEqual(['Bleibt']);
      expect((await cloudDocs(uid)).length).toBe(2);

      // Richtiges Passwort: alle Cloud-Patterns der uid und das Konto werden geloescht, danach die lokalen Daten
      await page.fill('#privacyCloudPassword', PASSWORD);
      await page.click('#privacyDeleteBtn');
      await expect(page.locator('#privacyStatus')).toContainText('dazu alle Cloud-Patterns und das Firebase-Konto loeschen@example.test');
      await Promise.all([page.waitForEvent('load'), page.click('#privacyDeleteBtn')]);
      await page.waitForFunction(() => typeof cloudSyncNow === 'function');
      expect(await cloudDocs(uid)).toEqual([]);
      expect(await signInWorks(email, PASSWORD)).toBe(false);
      // Die SDK-Datenbanken haelt das geladene SDK offen; ihre Loeschung schliesst der Start nach dem Neuladen ab
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem(PRIVACY_LOG_KEY)).complete)).toBe(true);
      const after = await page.evaluate(async () => ({
        log: JSON.parse(localStorage.getItem(PRIVACY_LOG_KEY)),
        session: Object.keys(sessionStorage),
        local: Object.keys(localStorage),
        dbs: (await indexedDB.databases()).map(d => d.name)
      }));
      expect(after.log).toMatchObject({ cloud: { patternsDeleted: 2, accountDeleted: true }, complete: true, note: 'Cloud: 2 Patterns und das Firebase-Konto geloescht.' });
      expect(after.log.sdkCleanupPending).toBeUndefined();
      expect(after.log.sdkIndexedDB.map(d => [d.name, d.deleted])).toEqual([['firebase-heartbeat-database', true], ['firebaseLocalStorageDb', true]]);
      expect(after.log.localStorageKeys).toEqual(expect.arrayContaining(['firebaseApiKey', 'firebaseProjectId', 'cloudSyncEnabled']));
      expect(after.session.filter(k => k.startsWith('firebase:'))).toEqual([]);
      expect(after.local.filter(k => /firebase|cloudSync/.test(k))).toEqual([]);
      expect(after.dbs.filter(n => /firebase/.test(n))).toEqual([]);
    });
  });
});
