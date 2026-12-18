// Phase 45: Datenschutz (DSGVO/revDSG), KI-Transparenz (EU AI Act Art. 50) und Barrierefreiheit.
// Abnahme: Datenexport und Loeschung vollstaendig nachweisbar; axe-core ohne kritische Befunde auf allen Panels.
const { test, expect, hasFfmpeg, injectScript, openTool } = require('../helpers');
const { probe } = require('../media');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const INDEX = path.join(__dirname, '..', '..', 'index.html');
const AXE = require.resolve('axe-core/axe.min.js');
const NOTICE = 'KI-generierter Inhalt — Transparenz gemäss EU AI Act Art. 50';
const NOTICE_ASCII = 'KI-generierter Inhalt - Transparenz gemaess EU AI Act Art. 50';
// Phase 49: KI ueber den eigenen Proxy; Zugangsdaten sind Benutzer und Passwort des Proxys (sessionStorage)
const AI_PROXY = 'https://ki-proxy.test';
const AI_PROXY_USER = 'jj_nachtfahrt_49';
const AI_PROXY_PASSWORD = 'proxy-passwort-0123456789';
const FAKE_AUTH = 'Basic ' + Buffer.from(`${AI_PROXY_USER}:${AI_PROXY_PASSWORD}`).toString('base64');
const FFMPEG = hasFfmpeg();

// Alle Schluessel, die der Quelltext in localStorage bzw. sessionStorage schreibt (Literale und benannte Konstanten)
function writtenStorageKeys(src, storage = 'localStorage') {
  const keys = new Set();
  const re = new RegExp(`(?<![A-Za-z])${storage}\\.setItem\\(\\s*([^,]+?)\\s*,`, 'g');
  let m;
  while ((m = re.exec(src))) {
    const arg = m[1];
    const lit = arg.match(/^['"`]([^'"`]+)['"`]$/);
    if (lit) { keys.add(lit[1]); continue; }
    const c = src.match(new RegExp(`const\\s+${arg}\\s*=\\s*['"]([^'"]+)['"]`));
    if (!c) throw new Error(`Schluessel nicht statisch aufloesbar: ${arg}`);
    keys.add(c[1]);
  }
  return keys;
}

async function axeRun(page, include) {
  if (!(await page.evaluate(() => typeof window.axe !== 'undefined'))) await injectScript(page, AXE);
  return page.evaluate(async sel => {
    const res = await window.axe.run(sel ? { include: [sel] } : document, { resultTypes: ['violations'] });
    return res.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target.join(' ')) }));
  }, include || null);
}

function blocking(violations) {
  return violations.filter(v => v.impact === 'critical' || v.impact === 'serious');
}

async function readDownload(dl) {
  return fs.readFileSync(await dl.path());
}

// KI-Proxy simulieren (keine echten Aufrufe in Tests); Antwort wie die Messages-API mit Denkblock vor dem Text
async function mockAnthropic(page, text) {
  await page.route(`${AI_PROXY}/v1/messages`, route => route.fulfill({
    status: 200,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' },
    body: JSON.stringify({ type: 'message', model: 'claude-opus-5-5', stop_reason: 'end_turn',
      content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text }] })
  }));
}

// Proxy ueber den Einstellungsdialog der App eintragen (Adresse gespeichert, Anmeldung nur fuer die Sitzung)
async function configureAiProxy(page) {
  await page.evaluate(([url, user, password]) => {
    showCloudSyncSettings();
    document.getElementById('aiProxyUrlInput').value = url;
    document.getElementById('aiProxyUserInput').value = user;
    document.getElementById('aiProxyPasswordInput').value = password;
    closeCloudSyncModal();
  }, [AI_PROXY, AI_PROXY_USER, AI_PROXY_PASSWORD]);
}

const AI_GRID = {
  kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  clap: Array(16).fill(0), hihat: Array(16).fill(1), perc: Array(16).fill(0), bass: Array(16).fill(0),
  fx: Array(16).fill(0), shaker: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]
};

// Befuellt jeden registrierten Speicher ueber die App-Funktionen selbst (kein direktes Schreiben)
async function seedData(page) {
  await configureAiProxy(page);
  await page.evaluate(async () => {
    setAIMixBalanceProfile('neutral');
    // Phase 47: statt der entfernten Workspaces die Cloud-Sync-Einstellungen (Phase 48: ohne Anmeldung kein Abgleich)
    showCloudSyncSettings();
    document.getElementById('firebaseProjectId').value = 'demo-projekt';
    document.getElementById('firebaseRegion').value = 'europe-west6';
    closeCloudSyncModal();
    generateSetlist();
    if (typeof collabCreateRoom === 'function') collabCreateRoom('Datenschutz-Test');
    if (!db) await initDB();
    await savePattern('Phase45-Mensch', 'techno');
  });
}

test.describe('Datenschutz, KI-Transparenz, Barrierefreiheit (Phase 45)', () => {
  test('Verzeichnis: jeder geschriebene localStorage-Schluessel ist registriert, keine weiteren Speicherarten', async ({ app }) => {
    const src = fs.readFileSync(INDEX, 'utf8');
    const written = writtenStorageKeys(src);
    expect(written.size).toBeGreaterThan(8);
    expect(src).not.toMatch(/document\.cookie\s*=|caches\.open\(/);
    await app.load();
    const registry = await app.page.evaluate(() => DATA_REGISTRY);
    const registered = new Set(registry.localStorage.map(e => e.key));
    expect([...written].filter(k => !registered.has(k)), 'nicht registrierte Schluessel').toEqual([]);
    // sessionStorage: ebenso jeder geschriebene Schluessel registriert; kein Zugriff ohne setItem-Registrierung
    const writtenSession = writtenStorageKeys(src, 'sessionStorage');
    const registeredSession = new Set(registry.sessionStorage.map(e => e.key));
    expect([...writtenSession].filter(k => !registeredSession.has(k)), 'nicht registrierte sessionStorage-Schluessel').toEqual([]);
    expect(registry.notStored).not.toContain('sessionStorage');
    // Jeder geheime Eintrag ist als Zugangsdatum markiert
    expect(registry.localStorage.find(e => e.key === 'firebaseApiKey').secret).toBe(true);
    expect(registry.sessionStorage.find(e => e.key === 'aiProxyAuth').secret).toBe(true);
    // Phase 49: kein Anthropic-Schluessel mehr im Browser; die alten Schluessel stehen nur noch in der Loeschliste
    for (const k of ['anthropicApiKey', 'claudeApiKey']) expect(registry.localStorage.some(e => e.key === k), k).toBe(false);
    expect(src).not.toMatch(/x-api-key|api\.anthropic\.com\/v1/);
    // indexedDB.open nur fuer die registrierte Datenbank
    const opens = [...src.matchAll(/indexedDB\.open\(\s*([^,)]+)/g)].map(m => m[1]);
    expect(opens).toEqual(['DB_NAME']);
    expect(registry.indexedDB.map(d => d.name)).toEqual(['iVDJBeatArchitekt']);
    // Phase 48: Datenbanken und Sitzungsschluessel des Firebase-SDK sind registriert (das SDK oeffnet sie selbst)
    expect(registry.sdkIndexedDB.map(d => d.name)).toEqual(['firebase-heartbeat-database', 'firebaseLocalStorageDb']);
    expect(registry.sessionStorage.find(e => e.key === 'firebase:authUser:')).toMatchObject({ prefix: true, secret: true });
  });

  test('Datenexport: vollstaendig, Zugangsdaten standardmaessig geschwaerzt, opt-in im Klartext', async ({ app }) => {
    const { page } = app;
    await app.load();
    await seedData(page);
    // Laufzeit: nach Nutzung liegen nur registrierte Schluessel im Speicher
    const keysNow = await page.evaluate(() => Object.keys(localStorage));
    const registered = await page.evaluate(() => DATA_REGISTRY.localStorage.map(e => e.key));
    expect(keysNow.filter(k => !registered.includes(k))).toEqual([]);
    expect(keysNow.length).toBeGreaterThanOrEqual(5);
    const sessionNow = await page.evaluate(() => Object.keys(sessionStorage));
    const registeredSession = await page.evaluate(() => DATA_REGISTRY.sessionStorage.map(e => e.key));
    expect(sessionNow.filter(k => !registeredSession.includes(k))).toEqual([]);
    expect(sessionNow).toContain('baCollabIds');
    expect(sessionNow).toContain('aiProxyAuth');

    await openTool(page, '#privacyToggleBtn');
    await expect(page.locator('#privacyPanel')).toBeVisible();
    await expect(page.locator('#privacyInventory')).toContainText('aiProxyUrl');
    await expect(page.locator('#privacyInventory')).toContainText('sessionStorage: aiProxyAuth');
    await expect(page.locator('#privacyInventory')).toContainText('IndexedDB: iVDJBeatArchitekt/patterns');

    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#privacyExportBtn')]);
    expect(dl.suggestedFilename()).toMatch(/^beat-architekt-datenexport-\d{4}-\d{2}-\d{2}\.json$/);
    const raw = (await readDownload(dl)).toString('utf8');
    const data = JSON.parse(raw);
    expect(data.schema).toBe('beat-architekt/datenexport@1');
    expect(data.secretsIncluded).toBe(false);
    expect(raw).not.toContain(FAKE_AUTH);
    expect(raw).not.toContain(AI_PROXY_PASSWORD);
    const stored = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
    for (const [key, value] of Object.entries(stored)) {
      const entry = data.localStorage.find(e => e.key === key);
      expect(entry, key).toBeTruthy();
      expect(entry.present).toBe(true);
      if (entry.secret) expect(entry.value).toBe(`[geschwaerzt: ${value.length} Zeichen]`);
      else expect(JSON.stringify(entry.value)).toBe(JSON.stringify((() => { try { return JSON.parse(value); } catch { return value; } })()));
    }
    const storedSession = await page.evaluate(() => Object.fromEntries(Object.keys(sessionStorage).map(k => [k, sessionStorage.getItem(k)])));
    for (const [key, value] of Object.entries(storedSession)) {
      const entry = data.sessionStorage.find(e => e.key === key);
      expect(entry, key).toBeTruthy();
      expect(entry).toMatchObject({ present: true, bytes: value.length, value: entry.secret ? `[geschwaerzt: ${value.length} Zeichen]` : JSON.parse(value) });
    }
    const absent = data.localStorage.filter(e => !(e.key in stored));
    for (const e of absent) expect(e.present, e.key).toBe(false);
    // IndexedDB: jeder Datensatz ist im Export
    const dbRecords = await page.evaluate(async () => (await privacyReadStore(STORE_NAME)).records.map(r => r.id).sort());
    const patterns = data.indexedDB[0].stores.find(s => s.name === 'patterns');
    expect(patterns.available).toBe(true);
    expect(patterns.records.map(r => r.id).sort()).toEqual(dbRecords);
    expect(patterns.records.some(r => r.name === 'Phase45-Mensch')).toBe(true);
    expect(data.indexedDB[0].stores.map(s => s.name)).toEqual(['patterns', 'automation']);
    expect(data.transfers.map(t => t.recipient).join(' ')).toMatch(/Anthropic.*BroadcastChannel.*Firebase/);
    await expect(page.locator('#privacyInventory')).toContainText('sessionStorage: baCollabIds');
    await expect(page.locator('#privacyStatus')).toContainText('Zugangsdaten geschwaerzt');

    // Opt-in: Zugangsdaten im Klartext
    await page.check('#privacyIncludeSecrets');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#privacyExportBtn')]);
    const data2 = JSON.parse((await readDownload(dl2)).toString('utf8'));
    expect(data2.secretsIncluded).toBe(true);
    expect(data2.sessionStorage.find(e => e.key === 'aiProxyAuth').value).toBe(FAKE_AUTH);
  });

  test('Loeschung: zweistufig, entfernt alle registrierten Daten, fremde Schluessel bleiben, Nachweis bleibt', async ({ app }) => {
    const { page } = app;
    await app.load();
    await seedData(page);
    await page.evaluate(() => localStorage.setItem('fremdeApp.einstellung', 'bleibt'));
    await openTool(page, '#privacyToggleBtn');
    await page.click('#privacyDeleteBtn');
    // Erster Klick loescht nichts
    await expect(page.locator('#privacyDeleteBtn')).toHaveText(/Endgültig löschen/);
    expect(await page.evaluate(() => sessionStorage.getItem('aiProxyAuth'))).toBe(FAKE_AUTH);
    // Abbrechen setzt zurueck
    await page.click('#privacyDeleteCancelBtn');
    await expect(page.locator('#privacyDeleteBtn')).toHaveText('Alle lokalen Daten löschen');
    await page.click('#privacyDeleteBtn');
    await Promise.all([page.waitForEvent('load'), page.click('#privacyDeleteBtn')]);
    await page.waitForFunction(() => typeof privacyCollect === 'function' && typeof masteringState !== 'undefined');
    await page.waitForFunction(() => !!db, null, { timeout: 10_000 });

    const after = await page.evaluate(async () => ({
      keys: Object.keys(localStorage).sort(),
      sessionKeys: Object.keys(sessionStorage),
      log: JSON.parse(localStorage.getItem(PRIVACY_LOG_KEY)),
      export: await privacyCollect()
    }));
    // Nach dem Neuladen schreibt die App nichts ungefragt: nur Nachweis und fremder Schluessel
    expect(after.keys).toEqual(['beatArchitekt.privacyLog', 'fremdeApp.einstellung']);
    expect(after.log.complete).toBe(true);
    expect(after.log.indexedDB).toEqual([{ name: 'iVDJBeatArchitekt', deleted: true, blocked: false }]);
    expect(after.log.localStorageKeys).toEqual(expect.arrayContaining(['aiProxyUrl', 'beatArchitekt.aiMixBalanceProfile',
      'phase34Setlist']));
    expect(after.log.localStorageKeys).not.toContain('fremdeApp.einstellung');
    // sessionStorage ueberlebt das Neuladen im selben Tab; die Loeschung muss ihn daher selbst leeren
    expect(after.log.sessionStorageKeys).toEqual(['baCollabIds', 'aiProxyAuth']);
    expect(after.sessionKeys).toEqual([]);
    expect(JSON.stringify(after.log)).not.toContain(FAKE_AUTH);
    // Neu angelegte Datenbank ist leer
    for (const store of after.export.indexedDB[0].stores) expect(store.count, store.name).toBe(0);
    expect(after.export.localStorage.filter(e => e.present).map(e => e.key)).toEqual(['beatArchitekt.privacyLog']);
    expect(after.export.foreignLocalStorageKeys).toEqual(['fremdeApp.einstellung']);
    await openTool(page, '#privacyToggleBtn');
    await expect(page.locator('#privacyLastDeletion')).toContainText('IndexedDB geloescht');
  });

  test('KI-Kennzeichnung: Pattern und Remix sichtbar markiert und in JSON, MIDI und Rekordbox-XML enthalten', async ({ app }) => {
    const { page } = app;
    await app.load();
    await app.openBeatArchitekt();
    await mockAnthropic(page, JSON.stringify({ name: 'KI Test', genre: 'techno', grid: AI_GRID }));
    await configureAiProxy(page);
    await expect(page.locator('#aiPatternBadge')).toBeHidden();
    await page.fill('#aiPrompt', 'Techno mit Offbeat-Hats');
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiPatternBadge')).toBeVisible();
    await expect(page.locator('#aiPatternBadge')).toContainText('KI-Pattern-Generator');
    const prov = await page.evaluate(() => gridProvenance);
    expect(prov).toMatchObject({ aiGenerated: true, notice: NOTICE, system: 'pattern', editedByUser: false });

    // Bearbeitung ueber das Kontextmenue (Velocity, Pan, Clear) gilt als manuelle Aenderung
    for (const [sel, value] of [['input[aria-label="Velocity"]', '50'], ['input[aria-label="Pan"]', '-40'], ['button', null]]) {
      await page.evaluate(() => { setGridProvenance(aiProvenance('pattern')); showStepMenu(new MouseEvent('contextmenu', { clientX: 40, clientY: 40 }), 'kick', 0); });
      if (value === null) await page.click('#stepMenu button');
      else await page.locator(`#stepMenu ${sel}`).fill(value);
      expect(await page.evaluate(() => gridProvenance.editedByUser), sel).toBe(true);
      await page.evaluate(() => document.getElementById('stepMenu')?.remove());
    }
    await page.evaluate(() => setGridProvenance(aiProvenance('pattern')));

    // Speichern und alle drei Pattern-Exporte pruefen
    await page.fill('#patternNameInput', 'KI-Export');
    await page.click('button:has-text("💾 Save")');
    await expect(page.locator('#patternLibraryList')).toContainText('KI-Export');
    await expect(page.locator('#patternLibraryList .ai-badge')).toHaveCount(1);

    const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("↓ Export JSON")')]);
    const json = JSON.parse((await readDownload(jsonDl)).toString('utf8'));
    expect(json.provenance).toMatchObject({ aiGenerated: true, notice: NOTICE, generator: 'Beat Architekt KI-Pattern-Generator' });

    const [midDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("🎼 Export MIDI")')]);
    const mid = await readDownload(midDl);
    expect(mid.subarray(0, 4).toString('latin1')).toBe('MThd');
    const text = Buffer.from(NOTICE_ASCII, 'latin1');
    const at = mid.indexOf(text);
    expect(at).toBeGreaterThan(0);
    // FF 01 <Laenge> direkt davor, Delta 0 im ersten MTrk
    expect([...mid.subarray(at - 4, at)]).toEqual([0x00, 0xff, 0x01, text.length]);
    expect(at).toBeLessThan(mid.indexOf(Buffer.from('MTrk', 'latin1'), 14 + 8));

    const [rbxDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("🎛️ Export RBX")')]);
    const xml = (await readDownload(rbxDl)).toString('utf8');
    expect(xml).toContain(`<!-- ${NOTICE}`);
    expect(xml).toMatch(/<AI_PROVENANCE Generated="true" Generator="Beat Architekt KI-Pattern-Generator"/);
    expect(xml).toContain('Entries="8"');
    const wellFormed = await page.evaluate(x => !new DOMParser().parseFromString(x, 'application/xml').querySelector('parsererror'), xml);
    expect(wellFormed).toBe(true);

    // Manuelle Bearbeitung wird dokumentiert, Kennzeichnung bleibt
    await page.locator('.ba-cell').first().click();
    await expect(page.locator('#aiPatternBadge')).toContainText('manuell bearbeitet');

    // Menschliches Pattern: keine Kennzeichnung
    await page.evaluate(() => clearGrid());
    await expect(page.locator('#aiPatternBadge')).toBeHidden();
    await page.fill('#patternNameInput', 'Mensch-Export');
    await page.click('button:has-text("💾 Save")');
    const [humanMid] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("🎼 Export MIDI")')]);
    expect((await readDownload(humanMid)).indexOf(text)).toBe(-1);
    const [humanJson] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("↓ Export JSON")')]);
    expect(JSON.parse((await readDownload(humanJson)).toString('utf8')).provenance).toBeNull();

    // Undo stellt die Herkunft des vorherigen Zustands wieder her
    await page.evaluate(() => { undoStack.length = 0; });
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiPatternBadge')).toBeVisible();
    // Undo-Stapel haelt den Zustand nach jeder Aenderung: Herkunft und Grid muessen in jedem Schritt zusammenpassen
    const steps = await page.evaluate(() => {
      clearGrid();
      const out = [];
      while (undoStack.length) {
        undo();
        out.push({ ai: !!gridProvenance, hats: grid.hihat.filter(s => s.active).length });
      }
      return out;
    });
    expect(steps.some(s => s.ai)).toBe(true);
    for (const s of steps) expect(s.ai ? s.hats : 16).toBe(16);
    for (const s of steps.filter(x => x.hats === 0)) expect(s.ai).toBe(false);

    // Remix (ebenfalls simuliert)
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await mockAnthropic(page, JSON.stringify(AI_GRID));
    await page.evaluate(() => clearGrid());
    await page.evaluate(() => { document.getElementById('remixPanel').style.display = 'block'; });
    await page.fill('#remixPrompt', 'mehr Energie in den Hats');
    await page.click('#remixPanel button:has-text("Remix")');
    await expect(page.locator('#remixComparisonPanel')).toBeVisible();
    await expect(page.locator('#aiRemixBadge')).toBeVisible();
    await page.click('#remixApplyBtn');
    expect(await page.evaluate(() => gridProvenance && gridProvenance.system)).toBe('remix');
    await expect(page.locator('#aiPatternBadge')).toContainText('KI-Remix');

    // Batch-Remix schreibt das Remix-Grid (vorher undefiniertes Feld) samt Herkunft in die Bibliothek
    const batch = await page.evaluate(async grid => {
      const target = patternLibrary.find(p => p.name === 'Mensch-Export').id;
      currentRemixPair = { original: {}, remixed: Object.fromEntries(Object.entries(grid).map(([k, v]) => [k, v.map(a => ({ active: !!a, velocity: 1, pan: 0 }))])), strategy: 'batch-test' };
      batchSelectedPatterns = new Set([target]);
      // Ziel als 32-Step-Pattern ablegen: der 16-Step-Remix muss die Step-Anzahl mitnehmen
      const before = (await privacyReadStore(STORE_NAME)).records.find(r => r.id === target);
      before.steps = 32;
      for (const k of Object.keys(before.grid)) before.grid[k] = before.grid[k].concat(before.grid[k]);
      await new Promise(r => { const tx = db.transaction([STORE_NAME], 'readwrite'); tx.objectStore(STORE_NAME).put(before); tx.oncomplete = r; });
      await applyRemixToBatch();
      await new Promise(r => setTimeout(r, 300));
      const rec = (await privacyReadStore(STORE_NAME)).records.find(r => r.id === target);
      await loadPatternById(target);
      return { prov: rec.provenance, hats: rec.grid.hihat.filter(s => s.active).length, steps: rec.steps,
        loaded: { STEPS, lengths: [...new Set(Object.values(grid).map(t => t.length))] } };
    }, AI_GRID);
    expect(batch.prov).toMatchObject({ aiGenerated: true, system: 'remix', strategy: 'batch-test', notice: NOTICE });
    expect(batch.hats).toBe(16);
    expect(batch.steps).toBe(16);
    expect(batch.loaded).toEqual({ STEPS: 16, lengths: [16] });

  });

  test('KI-Kennzeichnung: Mix-Snapshot und Setlist-Export tragen den einheitlichen Hinweis', async ({ app }) => {
    const { page } = app;
    await app.load();
    await expect(page.locator('#aiMixBadge')).toHaveAttribute('title', new RegExp(NOTICE));
    await page.evaluate(() => {
      aiMixing.recommendations = [{ type: 'eq', band: 0, message: 'Bass absenken', priority: 'high', adjustment: -2 }];
      captureMixSnapshot('Phase45');
      aiMixing.currentSnapshotIndex = aiMixing.mixSnapshots.length - 1;
    });
    const [snapDl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exportMixSnapshot())]);
    const snap = JSON.parse((await readDownload(snapDl)).toString('utf8'));
    expect(snap.aiTransparency).toMatchObject({ aiGenerated: true, notice: NOTICE, system: 'mix', method: 'rule-based-spectral-v1', aiContent: ['recommendations'] });
    expect(snap.snapshot.provenance.notice).toBe(NOTICE);

    await page.evaluate(() => generateSetlist());
    const [m3u] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => exportSetlistM3U8())]);
    const lines = (await readDownload(m3u)).toString('utf8').split('\n');
    expect(lines[0]).toBe('#EXTM3U');
    expect(lines[1]).toBe(`# ${NOTICE}`);
    expect(lines[2]).toBe('# Generator: Beat Architekt KI-Setlist-Kurator (heuristic-camelot-v1)');
  });

  test('KI-Kennzeichnung: Audio-Exporte des Master-Takes in WAV, AIFF, MP3, Opus, M4A und Release-Datenblatt', async ({ app, page }, testInfo) => {
    test.skip(!FFMPEG && !process.env.CI, 'ffmpeg/ffprobe nicht installiert');
    await app.load();
    await app.initAudio();
    // Take mit KI-Pattern: Herkunft wird waehrend der Aufnahme erfasst und an den Take gebunden
    await page.evaluate(grid => applyAIPattern({ name: 'KI Take', genre: 'techno', grid }), AI_GRID);
    await app.play(); await page.waitForTimeout(1500); await app.stop();
    await page.waitForFunction(() => !masterRecorder.recording && !!playbackState.audioBuffer && !!currentTakeProvenance(), null, { timeout: 15_000 });

    // ffmpeg-AAC-Frames fuer den M4A-Muxer (der Browser-AAC-Encoder fehlt unter Linux)
    const src = testInfo.outputPath('src.wav'), adts = testInfo.outputPath('ref.aac');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1', '-ac', '2', src]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-c:a', 'aac', '-b:a', '128k', '-f', 'adts', adts]);
    const a = fs.readFileSync(adts), frames = [];
    for (let o = 0; o < a.length;) {
      const len = ((a[o + 3] & 3) << 11) | (a[o + 4] << 3) | (a[o + 5] >> 5), hdr = (a[o + 1] & 1) ? 7 : 9;
      frames.push(Array.from(a.subarray(o + hdr, o + len))); o += len;
    }

    const res = await page.evaluate(async frames => {
      const b64 = async blob => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
      const md = deliveryMetadata('KI Take');
      const out = { ai: md.ai };
      for (const [name, fmt, extra] of [['wav', 'wav', { bitDepth: 24 }], ['aiff', 'aiff', {}], ['opus', 'opus', {}], ['mp3', 'mp3', {}]]) {
        const r = await encodeToFormat(playbackState.audioBuffer, fmt, null, md, extra);
        out[name] = await b64(r.blob);
      }
      const m4a = buildM4A({ frames: frames.map(f => Uint8Array.from(f)), asc: Uint8Array.from([0x11, 0x90]), sampleRate: 48000, channels: 2,
        bitrate: 128000, metadata: md, cover: null, totalSamples: 48000 });
      out.m4a = btoa(String.fromCharCode(...m4a));
      // Release-Datenblatt mit der Take-Herkunft
      out.sheet = releaseDatasheet({ title: 'KI Take', artist: 'DJ Jesse Jay', isrc: 'CHJJY2600045', upc: '036000291452', year: 2026, pLine: 'x', cLine: 'x' },
        { audio: { bitDepth: 24, sampleRate: 48000, channels: 2, duration: 1 }, cover: { format: 'png', width: 3000, height: 3000, colorModel: 'RGB' }, list: [] },
        { lufs: -14, targetLUFS: -14, truePeak: -1, limitedDb: 0 }, false, [], currentTakeProvenance());
      return out;
    }, frames);

    expect(res.ai).toMatchObject({ aiGenerated: true, notice: NOTICE, scope: 'Master-Take', systems: ['pattern'], editedByUser: false });
    const files = {};
    for (const [name, ext] of [['wav', 'wav'], ['aiff', 'aiff'], ['opus', 'opus'], ['mp3', 'mp3'], ['m4a', 'm4a']]) {
      files[name] = testInfo.outputPath(`ki-take.${ext}`);
      fs.writeFileSync(files[name], Buffer.from(res[name], 'base64'));
    }
    const checkJson = s => { const j = JSON.parse(s); expect(j).toMatchObject({ aiGenerated: true, notice: NOTICE, systems: ['pattern'], generator: 'Beat Architekt KI-Pattern-Generator' }); };

    // WAV: Klartext in INFO/ICMT, JSON im Chunk "aipv"
    const wav = fs.readFileSync(files.wav);
    const at = wav.indexOf(Buffer.from('aipv'));
    expect(at).toBeGreaterThan(12);
    checkJson(wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4)).toString('utf8'));
    expect(probe(files.wav).tags.comment).toContain(NOTICE);
    // AIFF: JSON-ANNO und Klartext-ANNO
    const aiff = fs.readFileSync(files.aiff).toString('utf8');
    checkJson(aiff.match(/AI-PROVENANCE (\{[^\0]*?\})/)[1]);
    expect(probe(files.aiff).tags.comment).toContain(NOTICE);
    // MP3 (ID3v2.4), Opus (Vorbis-Kommentare), M4A (ilst)
    for (const f of ['mp3', 'opus', 'm4a']) {
      const tags = probe(files[f]).tags;
      expect(tags.ai_generated, f).toBe('true');
      checkJson(tags.ai_provenance);
      expect(tags.comment, f).toContain(NOTICE);
    }
    expect(res.sheet).toMatch(/KI-HERKUNFT \(EU AI Act Art\. 50\)\n-+\nKennzeichnung: +KI-generierter Inhalt/);
    expect(res.sheet).toContain('Beat Architekt KI-Pattern-Generator');

    // Ein anders erzeugter AudioBuffer (z. B. Import) erbt die Herkunft des KI-Takes nicht
    expect(await page.evaluate(() => {
      const keep = playbackState.audioBuffer;
      playbackState.audioBuffer = new AudioBuffer({ length: 4800, numberOfChannels: 2, sampleRate: 48000 });
      const swapped = currentTakeProvenance();
      playbackState.audioBuffer = keep;
      return { swapped, restored: !!currentTakeProvenance() };
    })).toEqual({ swapped: null, restored: true });

    // Menschlicher Take: keine Kennzeichnung
    await page.evaluate(() => { clearGrid(); window.__kiTake = playbackState.audioBuffer; });
    await app.fillPattern();
    await app.play(); await page.waitForTimeout(1200); await app.stop();
    // Stop schneidet 1 s Effektausklang mit; erst danach liegt der neue Take vor
    await page.waitForFunction(() => !masterRecorder.recording && playbackState.audioBuffer && playbackState.audioBuffer !== window.__kiTake, null, { timeout: 15_000 });
    const human = await page.evaluate(async () => {
      const md = deliveryMetadata('Mensch');
      const wav = new Uint8Array(await encodeToFormat(playbackState.audioBuffer, 'wav', null, md, {}).then(r => r.blob.arrayBuffer()));
      const text = new TextDecoder('latin1').decode(wav);
      const sheet = releaseDatasheet({ title: 'x', artist: 'x', isrc: 'CHJJY2600045', upc: '036000291452', year: 2026, pLine: 'x', cLine: 'x' },
        { audio: { bitDepth: 24, sampleRate: 48000, channels: 2, duration: 1 }, cover: { format: 'png', width: 3000, height: 3000, colorModel: 'RGB' }, list: [] },
        { lufs: -14, targetLUFS: -14, truePeak: -1, limitedDb: 0 }, false, [], currentTakeProvenance());
      return { ai: md.ai, aipv: text.includes('aipv'), notice: text.includes('EU AI Act'), sheet };
    });
    expect(human).toMatchObject({ ai: null, aipv: false, notice: false });
    expect(human.sheet).toContain('keine KI-generierten Inhalte im Master-Take erfasst');
  });

  test('KI-Kennzeichnung: Herkunft gehoert zum exportierten Take und endet mit der Aufnahmegrenze und mit Stop', async ({ app, page }) => {
    test.setTimeout(90_000);
    await app.load();
    await app.initAudio();
    // 1) Export: ein waehrend des Masterings fertig gewordener Take aendert die Kennzeichnung des laufenden Exports nicht
    const race = await page.evaluate(async () => {
      const mk = () => { const b = new AudioBuffer({ length: 48000, numberOfChannels: 2, sampleRate: 48000 });
        for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = 0.3 * Math.sin(2 * Math.PI * 220 * i / 48000); } return b; };
      const ki = mk(), human = mk();
      const prov = { aiGenerated: true, notice: AI_NOTICE, scope: 'Master-Take', systems: ['pattern'], generator: 'Test-Generator', method: 'Test', model: null, editedByUser: false };
      const setTake = b => { playbackState.audioBuffer = b; takeProvenanceRecord = { buffer: b, provenance: b === ki ? prov : null }; };
      const orig = { enc: encodeToFormat, master: masterForDeliveryAsync, sheet: releaseDatasheet, pre: renderReleasePreflight };
      const seen = [];
      encodeToFormat = (buf, fmt, br, meta, o) => { seen.push(!!(meta && meta.ai)); return orig.enc(buf, fmt, br, meta, o); };
      releaseDatasheet = (...a) => { seen.push(!!a[5]); return orig.sheet(...a); };
      let next = null;
      masterForDeliveryAsync = (...a) => { if (next) { setTake(next); next = null; } return orig.master(...a); };
      const task = () => ({ format: 'wav', sampleRate: 48000, loudness: -14, truePeak: -1, bitDepth: 24, filename: 'race', title: 'race' });
      const out = {};
      try {
        setTake(ki); next = human; const t1 = task(); await performExport(t1);
        out.kiExport = { meta: seen.splice(0), tagged: t1.result.info.includes('KI-gekennzeichnet') };
        setTake(human); next = ki; const t2 = task(); await performExport(t2);
        out.humanExport = { meta: seen.splice(0), tagged: t2.result.info.includes('KI-gekennzeichnet') };
        // Release-Paket: WAV-Metadaten und Datenblatt aus derselben Momentaufnahme
        renderReleasePreflight = () => ({ errors: [], warnings: [], ern: false, value: { title: 'Race', artist: 'DJ Jesse Jay', isrc: 'CHJJY2600045',
          upc: '036000291452', year: 2026, pLine: 'x', cLine: 'x', label: 'x', genre: 'Techno', releaseDate: '2026-12-18' } });
        distributionState.releaseMetadata.coverInfo = { ext: 'png', format: 'png', width: 3000, height: 3000, colorModel: 'RGB' };
        distributionState.releaseMetadata.coverBytes = new Uint8Array(64);
        setTake(ki); next = human; const pkg = await createReleasePackage({ targetLUFS: -14, download: false });
        out.pkg = { meta: seen.splice(0), ai: !!pkg.ai };
      } finally {
        encodeToFormat = orig.enc; masterForDeliveryAsync = orig.master; releaseDatasheet = orig.sheet; renderReleasePreflight = orig.pre;
      }
      return out;
    });
    expect(race).toEqual({ kiExport: { meta: [true], tagged: true }, humanExport: { meta: [false], tagged: false }, pkg: { meta: [true, true], ai: true } });

    // 2) Aufnahmegrenze: eine KI-Quelle nach der Grenze kennzeichnet den Take nicht, davor schon
    const take = async (limitSeconds, aiAfterMs) => {
      await page.evaluate(s => { clearGrid(); masterRecorder.maxSeconds = s; window.__prevTake = playbackState.audioBuffer; }, limitSeconds);
      await app.fillPattern();
      await app.play(); await page.waitForTimeout(aiAfterMs);
      await page.evaluate(grid => applyAIPattern({ name: 'KI spaet', genre: 'techno', grid }), AI_GRID);
      await page.waitForTimeout(300); await app.stop();
      await page.waitForFunction(() => !masterRecorder.recording && playbackState.audioBuffer && playbackState.audioBuffer !== window.__prevTake, null, { timeout: 15_000 });
      return page.evaluate(() => ({ seconds: Math.round(playbackState.audioBuffer.duration * 10) / 10, truncated: masterRecorder.truncated, ai: !!currentTakeProvenance() }));
    };
    try {
      expect(await take(300, 600)).toMatchObject({ truncated: false, ai: true });
      expect(await take(0.5, 1200)).toEqual({ seconds: 0.5, truncated: true, ai: false });
      // 3) Ausklingphase nach Stop: der Take laeuft noch, ein jetzt geladenes KI-Pattern wird aber nicht gespielt
      const tail = async aiBeforeStop => {
        await page.evaluate(() => { clearGrid(); masterRecorder.maxSeconds = 300; window.__prevTake = playbackState.audioBuffer; });
        await app.fillPattern();
        await app.play(); await page.waitForTimeout(400);
        if (aiBeforeStop) { await page.evaluate(grid => applyAIPattern({ name: 'KI vor Stop', genre: 'techno', grid }), AI_GRID); await page.waitForTimeout(300); }
        await app.stop();
        const recording = await page.evaluate(grid => { const r = masterRecorder.recording && !isPlaying;
          clearGrid(); applyAIPattern({ name: 'KI nach Stop', genre: 'techno', grid }); return r; }, AI_GRID);
        await page.waitForFunction(() => !masterRecorder.recording && playbackState.audioBuffer && playbackState.audioBuffer !== window.__prevTake, null, { timeout: 15_000 });
        return { recording, ai: await page.evaluate(() => !!currentTakeProvenance()) };
      };
      expect(await tail(false)).toEqual({ recording: true, ai: false });
      expect(await tail(true)).toEqual({ recording: true, ai: true });
    } finally {
      await page.evaluate(() => { masterRecorder.maxSeconds = 300; });
    }
  });

  test('axe-core: Seite ohne kritische und ernste Befunde', async ({ app }) => {
    const { page } = app;
    await app.load();
    expect(blocking(await axeRun(page))).toEqual([]);
    await app.openBeatArchitekt();
    // Einblendanimation (fadeInUp) abwarten, sonst misst axe Zwischenfarben
    await page.waitForFunction(() => document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity || a.playState === 'finished'));
    expect(blocking(await axeRun(page))).toEqual([]);
    // Bewegungsreduktion wird respektiert (WCAG 2.3.3)
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const duration = await page.evaluate(() => getComputedStyle(document.querySelector('.panel.active')).animationDuration);
    expect(parseFloat(duration)).toBeLessThan(0.01);
  });

  test('Panels: per Tastatur oeffnen, axe ohne kritische und ernste Befunde, Escape schliesst mit Fokus-Rueckgabe', async ({ app }) => {
    const { page } = app;
    await app.load();
    await page.waitForFunction(() => window.__a11yReady === true);
    const panels = await page.evaluate(() => [...a11yState.panels.values()].map(e => ({
      id: e.panel.id,
      toggle: [...e.toggles].map(t => t.id).find(Boolean) || null,
      role: e.panel.getAttribute('role'),
      name: e.panel.getAttribute('aria-label') || (document.getElementById(e.panel.getAttribute('aria-labelledby')) || {}).textContent
    })));
    // Phase 47: Stem-, Cross-Stem- und Release-Planungs-Panel entfernt (20 -> 17)
    expect(panels.length).toBeGreaterThanOrEqual(16);
    const findings = {};
    for (const p of panels) {
      expect(p.role, p.id).toBe('dialog');
      expect((p.name || '').trim().length, `Name fuer ${p.id}`).toBeGreaterThan(2);
      if (p.toggle && await page.locator('#' + p.toggle).isVisible()) {
        // Pointer-Erreichbarkeit: der Toggle liegt nicht unter einem anderen Element
        const reachable = await page.evaluate(id => {
          const t = document.getElementById(id); const r = t.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return top === t || t.contains(top);
        }, p.toggle);
        expect(reachable, `Toggle ${p.toggle} ist verdeckt`).toBe(true);
        const toggle = page.locator('#' + p.toggle);
        await expect(toggle).toHaveAttribute('aria-controls', p.id);
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await toggle.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#' + p.id)).toBeVisible();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(await page.evaluate(id => document.getElementById(id).contains(document.activeElement), p.id), `Fokus in ${p.id}`).toBe(true);
        findings[p.id] = blocking(await axeRun(page, '#' + p.id));
        await page.keyboard.press('Escape');
        await expect(page.locator('#' + p.id)).toBeHidden();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe(p.toggle);
      } else {
        // Panels ohne sichtbaren Toggle (Modals, Unterpanels) direkt einblenden
        await page.evaluate(id => { document.getElementById(id).style.display = 'block'; }, p.id);
        findings[p.id] = blocking(await axeRun(page, '#' + p.id));
        await page.evaluate(id => { document.getElementById(id).style.display = 'none'; }, p.id);
      }
    }
    const failed = Object.fromEntries(Object.entries(findings).filter(([, v]) => v.length));
    expect(failed).toEqual({});
  });
});
