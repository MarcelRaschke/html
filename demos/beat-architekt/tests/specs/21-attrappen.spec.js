// Phase 47: keine Attrappen. Keine Funktion meldet einen Erfolg, den es nicht gab, und kein Panel oder Text verspricht
// eine Faehigkeit, die der Code nicht hat. Statisch: keine doppelte Funktionsdeklaration, keine entfernten Attrappen
// und keine unbelegten Kennzahlen im Quelltext. Laufzeit: Erfolgsmeldungen nur nach einem echten Netz- oder
// Rechenvorgang, Hero-Zahlen aus den Daten, Cloud Sync ohne Verbindung nicht "synced", Effekt-Parameter und
// Automation aus der wirksamen Fassung, Altdaten der entfernten Workspaces geloescht.
const { test, expect, openTool } = require('../helpers');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const { inlineScripts } = require('../../tools/csp-hash.cjs');

const INDEX = path.join(__dirname, '..', '..', 'index.html');
const HTML = () => fs.readFileSync(INDEX, 'utf8');

// Alle Funktionsdeklarationen auf oberster Ebene beider Inline-Skripte. Eine spaetere Deklaration desselben Namens
// ersetzt die fruehere still (Hoisting im selben Skript, globale Bindung ueber Skripte hinweg).
function topLevelFunctions(html) {
  const found = new Map();
  inlineScripts(html).forEach((src, i) => {
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
    for (const n of ast.body) {
      if (n.type !== 'FunctionDeclaration') continue;
      if (!found.has(n.id.name)) found.set(n.id.name, []);
      found.get(n.id.name).push(`Skript ${i + 1}, Zeile ${n.loc.start.line}`);
    }
  });
  return found;
}

// Die Erkennung selbst pruefen: ein Duplikat ueber zwei Skripte und eines im selben Skript werden gefunden
function duplicates(found) {
  return [...found].filter(([, at]) => at.length > 1).map(([name, at]) => `${name}: ${at.join(' / ')}`);
}

test.describe('Phase 47: statische Pruefungen', () => {
  test('keine doppelte Funktionsdeklaration auf oberster Ebene (mit Selbsttest)', () => {
    const probe = '<script>function a(){}\nfunction b(){}\nfunction a(){}</script><script>function b(){}</script>';
    expect(duplicates(topLevelFunctions(probe)).sort()).toEqual([
      'a: Skript 1, Zeile 1 / Skript 1, Zeile 3',
      'b: Skript 1, Zeile 2 / Skript 2, Zeile 1'
    ]);
    const found = topLevelFunctions(HTML());
    expect(found.size).toBeGreaterThan(500);
    expect(duplicates(found)).toEqual([]);
  });

  test('entfernte Attrappen und unbelegte Kennzahlen stehen nicht mehr im Quelltext', () => {
    const html = HTML();
    // Stem-Attrappe (Rauschen statt Trennung), Release-Planung (meldete nach 2 s "delivered"), Phase-33-Workspaces
    for (const gone of ['createStemBuffer', 'computeFFTMagnitude', 'separateSampleToStems', 'stemSeparationPanel',
      'crossStemRoutingPanel', 'monitorScheduledReleases', 'phase30SchedulingPanel', 'initPhase33Collaboration',
      'collaborationState', 'permissionsModal', 'Separation complete', 'spleeter']) {
      expect(html, gone).not.toContain(gone);
    }
    // Landing-Seite und Architektur: keine Technik, die nicht verwendet wird, keine Zahlen ohne Messung
    for (const claim of ['Voice Commands', 'Speech API', 'Haptic Feedback', 'Vibration API', 'Mobile Companion', 'WebRTC Collaboration', '>WebRTC<',
      'Neural Style', 'Predictive Mix', 'Neural Visualizer', '6.5K', 'Zero Dependencies', 'AI Core Engine', 'AI Patterns:']) {
      expect(html, claim).not.toContain(claim);
    }
    expect(html).not.toMatch(/SpeechRecognition|navigator\.vibrate|RTCPeerConnection/);
    // Feature-Karten ohne Prozentangaben und Latenzen
    const cards = html.slice(html.indexOf('const features = ['), html.indexOf('// === RENDER FEATURES ==='));
    expect(cards.length).toBeGreaterThan(500);
    expect(cards).not.toMatch(/\d+(\.\d+)?\s*%/);
    expect(cards).not.toMatch(/Latenz|Accuracy|Confidence/i);
  });
});

test.describe('Phase 47: Laufzeit', () => {
  test('frischer Start: keine Erfolgsmeldung ohne Netz- oder Rechenvorgang', async ({ app, page }) => {
    // Netzvorgaenge der Seite zaehlen (fetch, WebSocket, XHR); Seiten-Ressourcen beim Laden sind keine Vorgaenge
    await page.addInitScript(() => {
      window.__net = 0;
      const f = window.fetch; window.fetch = function (...a) { window.__net++; return f.apply(this, a); };
      const W = window.WebSocket; window.WebSocket = function (...a) { window.__net++; return new W(...a); };
      const o = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (...a) { window.__net++; return o.apply(this, a); };
    });
    await app.load();
    await page.waitForFunction(() => window.__a11yReady === true);
    const toggles = await page.evaluate(() => [...a11yState.panels.values()]
      .map(e => ({ panel: e.panel.id, toggle: [...e.toggles].map(t => t.id).find(Boolean) })).filter(x => x.toggle));
    let opened = 0;
    for (const t of toggles) {
      const btn = page.locator('#' + t.toggle);
      if (await btn.evaluate(b => b.classList.contains('tool-docked'))) await openTool(page, '#' + t.toggle);
      else if (await btn.isVisible()) await btn.click();
      else continue;
      if (await page.locator('#' + t.panel).isVisible()) { opened++; await page.keyboard.press('Escape'); }
    }
    expect(opened).toBeGreaterThan(10);
    // Die alte Release-Planung meldete 2 s nach dem Start der Ueberwachung "delivered": laenger warten
    await page.evaluate(() => document.querySelectorAll('[id$="Panel"]').forEach(p => { p.style.display = 'block'; }));
    await page.waitForTimeout(2500);
    const r = await page.evaluate(() => ({ net: window.__net, text: document.body.innerText }));
    expect(r.net).toBe(0);
    for (const claim of [/\bdelivered\b/i, /\bsynced\b/i, /\bseparated\b/i, /Separation complete/i, /Model loaded/i, /Collaboration Ready/i]) {
      expect(r.text, String(claim)).not.toMatch(claim);
    }
  });

  test('Hero-Zahlen kommen aus den Daten, Karten und Architektur stimmen ueberein', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(() => ({
      modules: document.getElementById('heroModuleCount').textContent,
      ai: document.getElementById('heroAiCount').textContent,
      features: features.length,
      aiSystems: Object.keys(AI_SYSTEMS).length,
      overview: document.querySelectorAll('#overview-grid .feature-card').length,
      details: document.querySelectorAll('#features-grid .feature-card').length,
      arch: document.querySelectorAll('#archModules .arch-node').length,
      subtitle: document.querySelector('#panel-overview .subtitle').textContent
    }));
    expect(r.modules).toBe(String(r.features));
    expect(r.ai).toBe(String(r.aiSystems));
    expect([r.overview, r.details, r.arch]).toEqual([r.features, r.features, r.features]);
    expect(r.subtitle).not.toMatch(/\d/);
  });

  test('Cloud Sync ohne Verbindung meldet nicht "synced"', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(async () => {
      const result = await cloudSyncNow();
      const badge = document.getElementById('syncStatusBadge');
      return { result, cls: badge.className, text: document.getElementById('syncStatusText').textContent,
        stored: localStorage.getItem('cloudSyncEnabled'), signedIn: !!cloud.user };
    });
    // Phase 48: ohne Anmeldung kein Abgleich; der Status sagt ehrlich "nicht verbunden"
    expect(r).toEqual({ result: { ok: false, error: 'nicht angemeldet' }, cls: 'sync-badge offline', text: '✗ Nicht verbunden: API-Schlüssel und Projekt-ID eintragen', stored: null, signedIn: false });
  });

  test('Effekte: wirksame Fassung haelt effectsParams aktuell und nimmt Reverb-Automation auf', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    const r = await page.evaluate(() => {
      updateCompressor('-30', '6');
      updateEQ('2', '-1', '3');
      updateDelay('0.3', '0.5', '0.2');
      updateReverb('0.4');
      const params = JSON.parse(JSON.stringify(effectsParams));
      effectsAutomationState.recordingMode.active = true;
      try { updateReverb('0.6'); } finally { effectsAutomationState.recordingMode.active = false; }
      return { params, reverbTrack: effectsAutomationState.automationTracks.has('reverbWet_mix') };
    });
    expect(r.params).toEqual({
      compressor: { threshold: -30, ratio: 6 }, eq: { bass: 2, mid: -1, treble: 3 },
      delay: { time: 0.3, feedback: 0.5, mix: 0.2 }, reverb: { mix: 0.4 }
    });
    expect(r.reverbTrack).toBe(true);
  });

  test('Altdaten der entfernten Workspaces werden beim Start geloescht, fremde Schluessel bleiben', async ({ app, page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('p47Seeded')) return;
      sessionStorage.setItem('p47Seeded', '1');
      localStorage.setItem('collaborationWorkspaces', JSON.stringify([{ name: 'Alt', members: ['Person A'] }]));
      localStorage.setItem('collaborationVersions', '[]');
      localStorage.setItem('collaborationActivityLog', JSON.stringify([{ user: 'Person A', action: 'x' }]));
      localStorage.setItem('fremdeApp.einstellung', 'bleibt');
    });
    await app.load();
    const r = await page.evaluate(() => ({
      left: RETIRED_STORAGE_KEYS.filter(k => localStorage.getItem(k) !== null),
      retired: [...RETIRED_STORAGE_KEYS],
      registered: DATA_REGISTRY.localStorage.map(e => e.key),
      foreign: localStorage.getItem('fremdeApp.einstellung')
    }));
    // Phase 49: dazu die frueher im Browser gespeicherten Anthropic-Schluessel (Hinweis und Laufzeit in Spec 22)
    expect(r.retired).toEqual(['collaborationWorkspaces', 'collaborationVersions', 'collaborationActivityLog', 'anthropicApiKey', 'claudeApiKey']);
    expect(r.left).toEqual([]);
    expect(r.registered.filter(k => r.retired.includes(k))).toEqual([]);
    expect(r.foreign).toBe('bleibt');
  });

  test('Kommentar ohne Live-Raum: nichts wird lokal abgelegt, Hinweis statt stiller Erfolg, Entwurf bleibt', async ({ app, page }) => {
    await app.load();
    const before = await page.evaluate(() => Object.keys(localStorage).sort());
    expect(await page.evaluate(() => collabAddComment('Kick lauter?'))).toBeNull();
    // ueber die Oberflaeche: der Entwurf bleibt im Feld, damit er nach dem Beitritt gesendet werden kann (Copilot, #331)
    await openTool(page, '#phase33CollaborationToggleBtn');
    await page.fill('#commentInput', 'Bass in Takt 2 ok?');
    await page.click('#collabCommentBtn');
    await expect(page.locator('#collabNotice')).toHaveText('Erst einen Raum erstellen oder beitreten');
    await expect(page.locator('#commentInput')).toHaveValue('Bass in Takt 2 ok?');
    expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(before);
  });
});
