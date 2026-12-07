// Phase 45: Datenschutz (DSGVO/revDSG), KI-Transparenz (EU AI Act Art. 50) und Barrierefreiheit.
// Abnahme: Datenexport und Loeschung vollstaendig nachweisbar; axe-core ohne kritische Befunde auf allen Panels.
const { test, expect } = require('../helpers');
const fs = require('fs');
const path = require('path');

const INDEX = path.join(__dirname, '..', '..', 'index.html');
const AXE = require.resolve('axe-core/axe.min.js');
const NOTICE = 'KI-generierter Inhalt — Transparenz gemäss EU AI Act Art. 50';
const NOTICE_ASCII = 'KI-generierter Inhalt - Transparenz gemaess EU AI Act Art. 50';
const FAKE_KEY = 'sk-ant-test-0123456789abcdef';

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
  if (!(await page.evaluate(() => typeof window.axe !== 'undefined'))) await page.addScriptTag({ path: AXE });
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

// Anthropic-API simulieren (keine echten Aufrufe in Tests)
async function mockAnthropic(page, text) {
  await page.route('https://api.anthropic.com/**', route => route.fulfill({
    status: 200,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    body: JSON.stringify({ content: [{ type: 'text', text }] })
  }));
}

const AI_GRID = {
  kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  clap: Array(16).fill(0), hihat: Array(16).fill(1), perc: Array(16).fill(0), bass: Array(16).fill(0),
  fx: Array(16).fill(0), shaker: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]
};

// Befuellt jeden registrierten Speicher ueber die App-Funktionen selbst (kein direktes Schreiben)
async function seedData(page) {
  await page.evaluate(async () => {
    anthropicApiKey = 'sk-ant-test-0123456789abcdef';
    localStorage.setItem('anthropicApiKey', anthropicApiKey);
    setAIMixBalanceProfile('neutral');
    createWorkspace('Datenschutz-Test', 'Phase 45');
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
    for (const k of ['anthropicApiKey', 'claudeApiKey', 'firebaseApiKey']) {
      expect(registry.localStorage.find(e => e.key === k).secret).toBe(true);
    }
    // indexedDB.open nur fuer die registrierte Datenbank
    const opens = [...src.matchAll(/indexedDB\.open\(\s*([^,)]+)/g)].map(m => m[1]);
    expect(opens).toEqual(['DB_NAME']);
    expect(registry.indexedDB.map(d => d.name)).toEqual(['iVDJBeatArchitekt']);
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

    await page.click('#privacyToggleBtn');
    await expect(page.locator('#privacyPanel')).toBeVisible();
    await expect(page.locator('#privacyInventory')).toContainText('anthropicApiKey');
    await expect(page.locator('#privacyInventory')).toContainText('IndexedDB: iVDJBeatArchitekt/patterns');

    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#privacyExportBtn')]);
    expect(dl.suggestedFilename()).toMatch(/^beat-architekt-datenexport-\d{4}-\d{2}-\d{2}\.json$/);
    const raw = (await readDownload(dl)).toString('utf8');
    const data = JSON.parse(raw);
    expect(data.schema).toBe('beat-architekt/datenexport@1');
    expect(data.secretsIncluded).toBe(false);
    expect(raw).not.toContain(FAKE_KEY);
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
      expect(entry).toMatchObject({ present: true, bytes: value.length, value: JSON.parse(value) });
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
    expect(data2.localStorage.find(e => e.key === 'anthropicApiKey').value).toBe(FAKE_KEY);
  });

  test('Loeschung: zweistufig, entfernt alle registrierten Daten, fremde Schluessel bleiben, Nachweis bleibt', async ({ app }) => {
    const { page } = app;
    await app.load();
    await seedData(page);
    await page.evaluate(() => localStorage.setItem('fremdeApp.einstellung', 'bleibt'));
    await page.click('#privacyToggleBtn');
    await page.click('#privacyDeleteBtn');
    // Erster Klick loescht nichts
    await expect(page.locator('#privacyDeleteBtn')).toHaveText(/Endgültig löschen/);
    expect(await page.evaluate(() => localStorage.getItem('anthropicApiKey'))).toBe(FAKE_KEY);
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
    expect(after.log.localStorageKeys).toEqual(expect.arrayContaining(['anthropicApiKey', 'beatArchitekt.aiMixBalanceProfile',
      'collaborationWorkspaces', 'phase34Setlist']));
    expect(after.log.localStorageKeys).not.toContain('fremdeApp.einstellung');
    // sessionStorage ueberlebt das Neuladen im selben Tab; die Loeschung muss ihn daher selbst leeren
    expect(after.log.sessionStorageKeys).toEqual(['baCollabIds']);
    expect(after.sessionKeys).toEqual([]);
    expect(JSON.stringify(after.log)).not.toContain(FAKE_KEY);
    // Neu angelegte Datenbank ist leer
    for (const store of after.export.indexedDB[0].stores) expect(store.count, store.name).toBe(0);
    expect(after.export.localStorage.filter(e => e.present).map(e => e.key)).toEqual(['beatArchitekt.privacyLog']);
    expect(after.export.foreignLocalStorageKeys).toEqual(['fremdeApp.einstellung']);
    await page.click('#privacyToggleBtn');
    await expect(page.locator('#privacyLastDeletion')).toContainText('IndexedDB geloescht');
  });

  test('KI-Kennzeichnung: Pattern und Remix sichtbar markiert und in JSON, MIDI und Rekordbox-XML enthalten', async ({ app }) => {
    const { page } = app;
    await app.load();
    await app.openBeatArchitekt();
    await mockAnthropic(page, JSON.stringify({ name: 'KI Test', genre: 'techno', grid: AI_GRID }));
    await page.evaluate(() => { anthropicApiKey = 'sk-ant-test-0123456789abcdef'; });
    await expect(page.locator('#aiPatternBadge')).toBeHidden();
    await page.fill('#aiPrompt', 'Techno mit Offbeat-Hats');
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiPatternBadge')).toBeVisible();
    await expect(page.locator('#aiPatternBadge')).toContainText('KI-Pattern-Generator');
    const prov = await page.evaluate(() => gridProvenance);
    expect(prov).toMatchObject({ aiGenerated: true, notice: NOTICE, system: 'pattern', editedByUser: false });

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
      await applyRemixToBatch();
      await new Promise(r => setTimeout(r, 300));
      const rec = (await privacyReadStore(STORE_NAME)).records.find(r => r.id === target);
      return { prov: rec.provenance, hats: rec.grid.hihat.filter(s => s.active).length };
    }, AI_GRID);
    expect(batch.prov).toMatchObject({ aiGenerated: true, system: 'remix', strategy: 'batch-test', notice: NOTICE });
    expect(batch.hats).toBe(16);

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
    expect(panels.length).toBeGreaterThanOrEqual(18);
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
