// Phase 53: Bildschirmleser-Aufgaben, soweit sie sich automatisch pruefen lassen.
// Jede Aufgabe aus docs/BILDSCHIRMLESER-PROTOKOLL.md laeuft hier allein ueber Tastatur und Accessibility-Tree
// (Rollen, Namen, Zustaende, Ansagen der Status-Region). Das ersetzt keinen Lauf mit NVDA oder VoiceOver, sichert aber
// jeden dort gefundenen und behobenen Befund gegen Rueckfall.
const { test, expect, openTool, injectScript } = require('../helpers');

const AXE = require.resolve('axe-core/axe.min.js');

async function axeBlocking(page, include) {
  if (!(await page.evaluate(() => typeof window.axe !== 'undefined'))) await injectScript(page, AXE);
  return page.evaluate(async sel => {
    const res = await window.axe.run(sel ? { include: [sel] } : document, { resultTypes: ['violations'] });
    return res.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target.join(' ')) }));
  }, include || null);
}

const announced = page => page.locator('#a11yAnnouncer');
const cell = (page, track, step) => page.getByRole('gridcell', { name: `${track}, Step ${step}`, exact: true });

async function openBeat(app) {
  await app.load();
  await app.openBeatArchitekt();
  await app.page.waitForFunction(() => window.__a11yReady === true);
}

test.describe('Bildschirmleser-Aufgaben (Phase 53)', () => {
  test('Aufgabe 1 Pattern bauen: Raster mit Rollen und Namen, Pfeiltasten, Leertaste, genau ein Tabstopp', async ({ app }) => {
    const { page } = app;
    await openBeat(app);

    const gridEl = page.getByRole('grid', { name: /Schrittraster/ });
    await expect(gridEl).toBeVisible();
    await expect(gridEl.getByRole('row')).toHaveCount(8);
    await expect(gridEl.getByRole('rowheader')).toHaveText(['KICK', 'SNARE', 'HI-HAT', 'CLAP', 'PERC', 'BASS', 'FX', 'SHAKER']);
    await expect(gridEl.getByRole('gridcell')).toHaveCount(8 * 16);
    // jede Zelle nennt Spur und Step, keine doppelten Namen
    const names = await page.evaluate(() => [...document.querySelectorAll('#beatGrid [role=gridcell]')].map(c => c.getAttribute('aria-label')));
    expect(new Set(names).size).toBe(128);
    // die Kopfzeile mit den Step-Nummern ist dekorativ (die Nummer steht im Namen jeder Zelle)
    await expect(page.locator('#stepNumbers')).toHaveAttribute('aria-hidden', 'true');
    // Roving Tabindex: genau eine Zelle in der Tabulatorfolge
    expect(await page.locator('#beatGrid [role=gridcell][tabindex="0"]').count()).toBe(1);

    // Mit Tab in das Raster, mit Tab wieder heraus (kein Tabulator-Gefaengnis aus 128 Zellen)
    await page.locator('button[data-click="clearGrid"]').focus();
    await page.keyboard.press('Tab');
    await expect(cell(page, 'KICK', 1)).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !document.getElementById('beatGrid').contains(document.activeElement))).toBe(true);
    await cell(page, 'KICK', 1).focus();

    // Kick auf Step 1 und 5, Snare auf Step 5, jeweils nur mit der Tastatur
    await page.keyboard.press('Space');
    await expect(cell(page, 'KICK', 1)).toHaveAttribute('aria-selected', 'true');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'KICK', 5)).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'SNARE', 5)).toBeFocused();
    await page.keyboard.press('Space');
    // Home und Ende der Zeile, Strg+Home in die Ecke
    await page.keyboard.press('End');
    await expect(cell(page, 'SNARE', 16)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(cell(page, 'SNARE', 1)).toBeFocused();
    await page.keyboard.press('Control+End');
    await expect(cell(page, 'SHAKER', 16)).toBeFocused();
    await page.keyboard.press('Control+Home');
    await expect(cell(page, 'KICK', 1)).toBeFocused();
    // an den Raendern bleibt der Fokus stehen
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await expect(cell(page, 'KICK', 1)).toBeFocused();

    // Zustand im Modell und im Accessibility-Tree stimmen ueberein
    const model = await page.evaluate(() => ({ k1: grid.kick[0].active, k5: grid.kick[4].active, s5: grid.snare[4].active, k2: grid.kick[1].active }));
    expect(model).toEqual({ k1: true, k5: true, s5: true, k2: false });
    await expect(gridEl.getByRole('gridcell', { selected: true })).toHaveCount(3);
    const snapshot = await gridEl.ariaSnapshot();
    expect(snapshot).toContain('gridcell "KICK, Step 1" [selected]');
    expect(snapshot).toContain('gridcell "KICK, Step 2"');
    expect(snapshot).not.toContain('gridcell "KICK, Step 2" [selected]');

    // Die Zelle hinter dem Rovingfokus ist die zuletzt benutzte (Rueckkehr mit Tab landet dort)
    await page.keyboard.press('ArrowRight');
    await page.locator('button[data-click="clearGrid"]').focus();
    await page.keyboard.press('Tab');
    await expect(cell(page, 'KICK', 2)).toBeFocused();

    // Ein Preset aendert aria-selected fuer alle Zellen passend zum Modell; der Fokus bleibt im Raster
    await cell(page, 'KICK', 2).focus();
    await page.getByRole('button', { name: 'Four-on-Floor' }).click();
    await expect(announced(page)).toHaveText('Pattern four_floor geladen');
    const mismatch = await page.evaluate(() => [...document.querySelectorAll('#beatGrid .ba-cell')].filter(c => (c.getAttribute('aria-selected') === 'true') !== grid[c.dataset.track][Number(c.dataset.step)].active).length);
    expect(mismatch).toBe(0);
    expect(await page.locator('#beatGrid [role=gridcell][aria-selected=true]').count()).toBeGreaterThan(8);

    // Die Pattern-Laenge aendert die Zahl der Zellen; der Fokus wird nicht verloren
    await cell(page, 'KICK', 1).focus();
    await page.getByRole('combobox', { name: 'Pattern-Laenge (Steps)' }).selectOption('8');
    await expect(gridEl.getByRole('gridcell')).toHaveCount(8 * 8);
    await page.getByRole('combobox', { name: 'Pattern-Laenge (Steps)' }).selectOption('16');
    await expect(gridEl.getByRole('gridcell')).toHaveCount(128);

    expect(await axeBlocking(page, '#beatGrid')).toEqual([]);
  });

  test('Aufgabe 1 Pattern bauen: Schritt-Menue per Menue-Taste, Fokus hinein, Escape und Loeschen geben den Fokus zurueck', async ({ app }) => {
    const { page } = app;
    await openBeat(app);
    await cell(page, 'SNARE', 3).focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Shift+F10');

    const menu = page.getByRole('dialog', { name: 'Step 3 SNARE: Velocity und Pan' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('slider', { name: 'Velocity' })).toBeFocused();
    // das Menue liegt im Bild, nicht ausserhalb des Fensters
    const box = await menu.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1600);
    expect(box.y + box.height).toBeLessThanOrEqual(1000);
    expect(await axeBlocking(page, '#stepMenu')).toEqual([]);

    // Velocity mit der Pfeiltaste, Pan per Tab
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => grid.snare[2].velocity)).toBeLessThan(1);
    await page.keyboard.press('Tab');
    await expect(menu.getByRole('slider', { name: 'Pan' })).toBeFocused();

    // Escape schliesst genau das Menue und gibt den Fokus an die Zelle zurueck
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(cell(page, 'SNARE', 3)).toBeFocused();

    // Loeschen: Step aus, Fokus bleibt in der Zelle, Ansage
    await page.keyboard.press('ContextMenu');
    await expect(menu).toBeVisible();
    await menu.getByRole('button', { name: 'Clear' }).click();
    await expect(menu).toBeHidden();
    await expect(cell(page, 'SNARE', 3)).toBeFocused();
    await expect(cell(page, 'SNARE', 3)).toHaveAttribute('aria-selected', 'false');
    await expect(announced(page)).toHaveText('Step gelöscht');
  });

  test('Aufgabe 2 Abspielen und Stoppen: Name ohne Symbol, Ansage bei Start und Stopp, Leertaste im Raster stoert nicht', async ({ app }) => {
    const { page } = app;
    await openBeat(app);
    const play = page.locator('#playBtn');
    // das Symbol wird nicht vorgelesen: der Name ist nur das Wort
    await expect(page.getByRole('button', { name: 'PLAY', exact: true })).toBeVisible();
    await play.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'STOP', exact: true })).toBeVisible();
    await expect(announced(page)).toHaveText('Wiedergabe gestartet');
    // laeuft die Wiedergabe, schaltet die Leertaste im Raster den Step und nicht die Wiedergabe
    await cell(page, 'HI-HAT', 2).focus();
    await page.keyboard.press('Space');
    await expect(cell(page, 'HI-HAT', 2)).toHaveAttribute('aria-selected', 'true');
    expect(await page.evaluate(() => isPlaying)).toBe(true);
    await play.focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'PLAY', exact: true })).toBeVisible();
    await expect(announced(page)).toHaveText('Wiedergabe gestoppt');
    // die laufende Wiedergabe sagt keine Steps an (kein Dauerrauschen in der Status-Region)
    await page.keyboard.press('Enter');
    const texts = [];
    for (let i = 0; i < 8; i++) { texts.push(await announced(page).textContent()); await page.waitForTimeout(150); }
    // zwischen Leeren und Setzen der Region liegen 60 ms; sonst darf nur die Startansage stehen
    expect(new Set(texts.filter(t => t !== ''))).toEqual(new Set(['Wiedergabe gestartet']));
    await page.keyboard.press('Enter');
  });

  test('Aufgabe 3 Exportieren: Pattern speichern und als JSON, MIDI und Rekordbox ausgeben, jeweils mit Ansage', async ({ app }) => {
    const { page } = app;
    await openBeat(app);
    await cell(page, 'KICK', 1).focus();
    await page.keyboard.press('Space');
    await page.getByRole('textbox', { name: /Pattern name/ }).fill('Nachtfahrt');
    await page.getByRole('button', { name: 'Save', exact: false }).filter({ hasText: 'Save' }).first().click();
    await expect(announced(page)).toHaveText('Pattern Nachtfahrt gespeichert');
    for (const [button, ext, text] of [['Export JSON', '.json', 'als JSON exportiert'], ['Export MIDI', '.mid', 'als MIDI exportiert'], ['Export RBX', '.rbx', 'als Rekordbox-Datei exportiert']]) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
      expect(dl.suggestedFilename().endsWith(ext)).toBe(true);
      await expect(announced(page)).toHaveText(`Pattern Nachtfahrt ${text}`);
    }
  });

  test('Aufgabe 4 Datenschutz-Panel: per Tastatur, Ueberschriften in Reihenfolge, Export mit Statusansage, Sprache gesetzt', async ({ app }) => {
    const { page } = app;
    await openBeat(app);
    await openTool(page, '#privacyToggleBtn');
    const dialog = page.getByRole('dialog', { name: 'Datenschutz & KI-Transparenz' });
    await expect(dialog).toBeVisible();
    // Die Panels sind deutsch, die Seite ist es auch; nur die englisch beschrifteten Bereiche tragen lang="en"
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('de');
    expect(await dialog.evaluate(e => e.closest('[lang]').lang)).toBe('de');
    // Ueberschriften: eine Ebene 2, danach nur Ebene 3 (keine Spruenge)
    const levels = await dialog.getByRole('heading').evaluateAll(hs => hs.map(h => Number(h.tagName.slice(1))));
    expect(levels[0]).toBe(2);
    expect(levels.slice(1).every(l => l === 3)).toBe(true);
    // Tabelle mit Kopfzellen, Statusregion vorhanden
    await expect(dialog.getByRole('table', { name: 'Gespeicherte Daten' }).getByRole('columnheader')).toHaveText(['Speicher', 'Zweck', 'Kategorie', 'Status']);
    await expect(dialog.locator('#privacyStatus')).toHaveAttribute('role', 'status');
    const [dl] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Alle Daten als JSON exportieren' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/\.json$/);
    await expect(dialog.locator('#privacyStatus')).not.toHaveText('');
    // Loeschen ist zweistufig im Panel: die erste Stufe loescht nichts, benennt die Folgen im Status (Live-Region) und bietet Abbrechen an
    await page.evaluate(() => localStorage.setItem('beatArchitekt.aiMixBalanceProfile', '{"x":1}'));
    await dialog.getByRole('button', { name: 'Alle lokalen Daten löschen' }).click();
    await expect(dialog.getByRole('button', { name: 'Endgültig löschen (erneut klicken)' })).toBeVisible();
    await expect(dialog.locator('#privacyStatus')).toContainText('unwiderruflich');
    expect(await page.evaluate(() => localStorage.getItem('beatArchitekt.aiMixBalanceProfile'))).toBe('{"x":1}');
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog.locator('#privacyStatus')).toHaveText('Löschung abgebrochen.');
    await expect(dialog.getByRole('button', { name: 'Alle lokalen Daten löschen' })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('beatArchitekt.aiMixBalanceProfile'))).toBe('{"x":1}');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('Aufgabe 5 Live-Raum: Raum erstellen, Beitritt und Austritt eines zweiten Tabs werden angesagt', async ({ app }) => {
    const { page } = app;
    await openBeat(app);
    await openTool(page, '#phase33CollaborationToggleBtn');
    const dialog = page.getByRole('dialog', { name: /Kollaboration/ });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(e => e.closest('[lang]').lang)).toBe('de');
    await dialog.getByRole('textbox', { name: 'Dein Name' }).or(dialog.locator('#collabName')).fill('Anna');
    await dialog.locator('#collabCreateBtn').focus();
    await page.keyboard.press('Enter');
    await expect(announced(page)).toHaveText(/^Raum BA-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4} aktiv, du bist Anna$/);
    const room = await page.locator('#collabRoomCode').textContent();
    expect(room).toMatch(/^BA-/);
    // der Raumcode steht im Text der Seite und nicht nur in einer Grafik
    await expect(dialog.getByText(room, { exact: false }).first()).toBeVisible();

    // zweiter Tab tritt bei und wieder aus
    const p2 = await page.context().newPage();
    await p2.goto('/index.html', { waitUntil: 'load' });
    await p2.waitForFunction(() => typeof collabJoinRoom === 'function' && !!document.getElementById('beatGrid'));
    await p2.waitForTimeout(800);
    await p2.evaluate(r => collabJoinRoom(r, 'Ben'), room);
    await expect(announced(page)).toHaveText('Ben ist dem Raum beigetreten');
    await p2.evaluate(() => collabLeaveRoom());
    await expect(announced(page)).toHaveText('Ben hat den Raum verlassen');
    await p2.close();

    await page.evaluate(() => collabLeaveRoom());
    await expect(announced(page)).toHaveText('Raum verlassen');
  });

  test('Features-Ansicht: Karten per Tastatur auf- und zuklappen, Zustand ausgezeichnet, Symbol nicht vorgelesen', async ({ app }) => {
    const { page } = app;
    await app.load();
    await page.locator('nav .nav-btn', { hasText: 'Features' }).click();
    const heads = page.locator('#panel-features .feature-card .card-header');
    const count = await heads.count();
    expect(count).toBeGreaterThan(5);
    // jede Karte hat genau einen Kopf als Schaltflaeche im Tabulatorweg
    for (let i = 0; i < count; i++) {
      await expect(heads.nth(i)).toHaveAttribute('role', 'button');
      await expect(heads.nth(i)).toHaveAttribute('aria-expanded', 'false');
      await expect(heads.nth(i)).toHaveAttribute('tabindex', '0');
    }
    await expect(heads.first().locator('.card-icon')).toHaveAttribute('aria-hidden', 'true');
    await heads.first().focus();
    await page.keyboard.press('Enter');
    await expect(heads.first()).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#panel-features .feature-card').first().locator('.card-detail')).toBeVisible();
    // eine zweite Karte klappt die erste zu
    await heads.nth(1).focus();
    await page.keyboard.press('Space');
    await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'true');
    await expect(heads.first()).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Enter');
    await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'false');
    // Einblendanimation abwarten, sonst misst axe Zwischenfarben (wie in Spec 16)
    await page.waitForFunction(() => document.getAnimations().every(a => a.effect.getTiming().iterations === Infinity || a.playState === 'finished'));
    expect(await axeBlocking(page, '#panel-features')).toEqual([]);
  });

  test('Navigation und Sprache: aktuelle Ansicht ist ausgezeichnet, Mischsprache ist markiert', async ({ app }) => {
    const { page } = app;
    await app.load();
    const nav = page.locator('nav .nav-btn');
    await expect(nav.filter({ hasText: 'Overview' })).toHaveAttribute('aria-current', 'page');
    await nav.filter({ hasText: 'Beat Architekt' }).click();
    await expect(nav.filter({ hasText: 'Beat Architekt' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.filter({ hasText: 'Overview' })).not.toHaveAttribute('aria-current', 'page');
    expect(await page.locator('.nav-btn[aria-current]').count()).toBe(1);
    // englisch beschriftete Bereiche tragen lang="en", alle lang-Werte sind gueltig
    await expect(page.locator('#panel-beat')).toHaveAttribute('lang', 'en');
    const langs = await page.evaluate(() => [...new Set([...document.querySelectorAll('[lang]')].map(e => e.getAttribute('lang')))].sort());
    expect(langs).toEqual(['de', 'en']);
    // Die Status-Region fuer Ansagen ist unsichtbar, aber im Accessibility-Tree vorhanden
    const region = page.locator('#a11yAnnouncer');
    await expect(region).toHaveAttribute('role', 'status');
    await expect(region).toHaveAttribute('aria-live', 'polite');
    const rect = await region.evaluate(e => { const r = e.getBoundingClientRect(); return [r.width, r.height]; });
    expect(rect[0]).toBeLessThanOrEqual(1);
    expect(rect[1]).toBeLessThanOrEqual(1);
  });
});
