// Gemeinsame Fixtures und Helfer fuer die Beat-Architekt-Tests.
const { test: base, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Fixture "app": laedt die Demo, sammelt Seiten- und Konsolenfehler und schlaegt am Testende fehl,
// wenn unerwartete Fehler aufgetreten sind. Erwartete Fehler meldet ein Test ueber app.allowErrors(/muster/).
const test = base.extend({
  app: async ({ page }, use, testInfo) => {
    const errors = [];
    const allowed = [];
    // Phase 46: jede CSP-Verletzung ist ein Fehler, auch wenn der Browser sie nur protokolliert. Erfasst werden
    // alle Seiten des Kontexts (auch zweite Tabs, etwa in 12-collab und im Live-Raum-Test) und deren Worker:
    // das Init-Skript meldet securitypolicyviolation als Konsolenfehler.
    const context = page.context();
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', e => {
        console.error(`CSP-Verletzung: ${e.violatedDirective} blockiert ${e.blockedURI || '(inline)'} in ${e.sourceFile || '?'}:${e.lineNumber}`);
      });
      // Worker und Worklets entstehen in der Demo aus JavaScript-Blobs. Vor deren Quelltext wird derselbe Listener
      // gesetzt; Konsolenmeldungen aus Workern erreichen die Seite und damit die Fixture.
      const create = URL.createObjectURL;
      const prefix = "if (typeof self !== 'undefined' && self.addEventListener) self.addEventListener('securitypolicyviolation', e => console.error('CSP-Verletzung (Worker): ' + e.violatedDirective + ' blockiert ' + (e.blockedURI || '(inline)')));\n";
      URL.createObjectURL = function (obj) {
        if (obj instanceof Blob && /javascript/.test(obj.type)) obj = new Blob([prefix, obj], { type: obj.type });
        return create.call(URL, obj);
      };
    });
    context.on('page', p => {
      if (p === page) return;
      p.on('pageerror', e => errors.push('pageerror (weiterer Tab): ' + e.message));
      p.on('console', m => { if (m.type() === 'error' && /CSP-Verletzung|Content Security Policy/.test(m.text())) errors.push('console (weiterer Tab): ' + m.text()); });
    });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss().catch(() => {}); });
    const app = {
      page,
      errors,
      allowErrors: re => allowed.push(re),
      async load(initScript) {
        if (initScript) await page.addInitScript(initScript);
        await page.goto('/index.html', { waitUntil: 'load' });
        await page.waitForFunction(() => typeof masteringState !== 'undefined' && typeof togglePlay === 'function'
          && !!document.getElementById('playBtn'));
        await page.waitForTimeout(800); // verzoegerte Panel-Initialisierungen (setTimeout im Init-Code)
      },
      async openBeatArchitekt() {
        await page.click('.nav-btn:has-text("Beat Architekt")');
        await page.waitForTimeout(200);
      },
      // Einmal Play/Stop: legt AudioContext, Effektkette, Meter, Limiter und KI-Abgriff an
      async initAudio() {
        await this.openBeatArchitekt();
        await page.click('#playBtn'); await page.waitForTimeout(400);
        await page.click('#playBtn'); await page.waitForTimeout(300);
        await page.waitForFunction(() => !!audioCtx && !!masteringState.meterBus);
      },
      // Jeder vierte Step aktiv: hoerbares Signal fuer Meter-, Limiter- und KI-Tests
      async fillPattern() {
        await page.evaluate(() => {
          const cells = document.querySelectorAll('.step, .cell, [data-step]');
          let n = 0;
          for (const c of cells) { if (n % 4 === 0) c.click(); n++; if (n > 64) break; }
        });
      },
      async play() { if (!(await page.evaluate(() => isPlaying))) await page.click('#playBtn'); },
      async stop() { if (await page.evaluate(() => isPlaying)) await page.click('#playBtn'); }
    };
    await use(app);
    await app.stop().catch(() => {});
    const unexpected = errors.filter(e => !allowed.some(re => re.test(e)));
    if (unexpected.length) await testInfo.attach('fehler.txt', { body: unexpected.join('\n'), contentType: 'text/plain' });
    expect(unexpected, 'unerwartete Seiten- oder Konsolenfehler').toEqual([]);
  }
});

// ffmpeg/ffprobe fuer die Format-Pruefung (Phase 35). Lokal optional, in CI Pflicht.
function hasFfmpeg() {
  try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

// Phase 46: Test-Skripte (axe, Generatoren) unter der strengen CSP einspielen. addScriptTag({ path }) setzt den Inhalt
// inline ein und wird von script-src blockiert. Stattdessen liefert eine Route die Datei unter einer eigenen
// Adresse der Origin aus ('self'), und addScriptTag laedt sie per URL.
async function injectScript(page, file) {
  const url = '/__test__/' + path.basename(file);
  await page.route('**' + url, r => r.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(file) }));
  await page.addScriptTag({ url });
}

// Werkzeug-Dock: die runden Rand-Buttons sind ausgeblendet und nur ueber das Menue "Werkzeuge" erreichbar.
// openTool(page, '#privacyToggleBtn') oeffnet das Menue und waehlt den Eintrag fuer diesen Button.
async function openTool(page, selector) {
  const id = selector.replace(/^#/, '');
  const item = page.locator(`#toolDockMenu [data-tool-for="${id}"]`);
  if (!(await item.isVisible())) await page.click('#toolDockBtn');
  await item.click();
}

module.exports = { test, expect, hasFfmpeg, injectScript, openTool };
