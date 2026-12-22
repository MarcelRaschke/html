// Phase 46: Sicherheitsbasis im Browser.
// Zwei Schichten, getrennt geprueft:
//   1. Escaping: Nutzer-, Datei-, Import-, Netz- und KI-Daten erscheinen nur als Text (Kontext mit bypassCSP,
//      damit allein das Escaping schuetzt).
//   2. Content-Security-Policy: Inline-Handler, eingeschleuste Skripte, eval und Abrufe an fremde Klartext-Adressen
//      werden blockiert, auch wenn eine Vorlage doch einmal unmaskiert waere.
// Dazu: keine Fremdabrufe beim Start, lamejs aus assets/vendor, Semantik des delegierten Event-Dispatchers.
const { test, expect, openTool } = require('../helpers');
const fs = require('fs');
const path = require('path');
const { analyse } = require('../../tools/csp-hash.cjs');
const { unsafeInterpolations, unsafeInScripts, inlineHandlers } = require('../security-scan');

const INDEX = path.join(__dirname, '..', '..', 'index.html');
const HTML = () => fs.readFileSync(INDEX, 'utf8');
const UI_EVENTS = ['click', 'input', 'change', 'submit', 'contextmenu'];

// Nutzlasten: wuerden sie als HTML gerendert, setzten sie window.__xss oder hinterliessen ein Element mit on*-Attribut
const P_IMG = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
const P_SVG = '"><svg onload="window.__xss=(window.__xss||0)+1">';

// Beobachter vor dem Laden der Seite: meldet jedes eingefuegte Element mit on*-Attribut sowie script/iframe/object
const SENTINEL = () => {
  window.__xssHits = [];
  const check = el => {
    if (!(el instanceof Element)) return;
    for (const n of [el, ...el.querySelectorAll('*')]) {
      const bad = [...n.attributes].some(a => /^on/i.test(a.name)) || /^(script|iframe|object|embed)$/i.test(n.localName) && !n.closest('head');
      if (bad) window.__xssHits.push(n.outerHTML.slice(0, 160));
    }
  };
  // erst nach dem Parsen: die eigenen Inline-Skripte der Seite sind kein Befund
  document.addEventListener('DOMContentLoaded', () => new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(check)))
    .observe(document, { childList: true, subtree: true }));
};

async function expectNoXss(page) {
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  expect(await page.evaluate(() => window.__xssHits)).toEqual([]);
}

function wav16(samples, sr) {
  const n = samples.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 20) * (i % 11025 < 400 ? 20000 : 500)), 44 + i * 2);
  return b;
}

test.describe('Sicherheitsbasis (Phase 46): statische Pruefungen', () => {
  test('CSP im Meta-Tag: strenge Direktiven, Hashes passen zu beiden Inline-Skripten', () => {
    const html = HTML();
    const r = analyse(html);
    expect(r.meta, 'Content-Security-Policy-Meta fehlt').toBeTruthy();
    expect(r.want).toHaveLength(2);
    expect(r.have, 'Hashes veraltet: node demos/beat-architekt/tools/csp-hash.cjs --write').toEqual(r.want);
    // Das Lade-Skript, das die Policy als Meta einfuegt, steht vor allen anderen Ressourcen im head und ist das einzige Skript ohne Hash
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head.indexOf('<script data-csp-loader>')).toBeLessThan(head.search(/<link|<style|<script(?! data-csp-loader)/));
    expect(html.match(/<script data-csp-loader>/g)).toHaveLength(1);
    // Kein statischer Meta-Tag daneben: er wuerde vom Validator geprueft und koennte der Policy im Skript widersprechen
    expect(html).not.toMatch(/<meta[^>]+http-equiv=["']?Content-Security-Policy/i);

    const dir = Object.fromEntries(r.meta.policy.split(';').map(s => s.trim()).filter(Boolean)
      .map(s => { const [k, ...v] = s.split(/\s+/); return [k, v]; }));
    expect(dir['default-src']).toEqual(["'none'"]);
    // Ausser den Hashes genau 'self', blob: und 'wasm-unsafe-eval'; damit faellt auch eine neue Hostquelle ohne Schema auf.
    // 'wasm-unsafe-eval' (Phase 52) erlaubt nur die Kompilierung von WebAssembly fuer die ONNX Runtime, kein eval von JavaScript.
    expect(dir['script-src'].filter(t => !t.startsWith("'sha256-"))).toEqual(["'self'", 'blob:', "'wasm-unsafe-eval'"]);
    expect(dir['script-src']).not.toContain("'unsafe-eval'");
    // keine Direktive, die script-src fuer Elemente oder Attribute uebersteuert (Review #328)
    expect(dir['script-src-elem']).toBeUndefined();
    expect(dir['script-src-attr']).toBeUndefined();
    expect(dir['object-src']).toEqual(["'none'"]);
    expect(dir['base-uri']).toEqual(["'none'"]);
    expect(dir['form-action']).toEqual(["'none'"]);
    expect(dir['font-src']).toEqual(["'self'"]);
    expect(dir['worker-src']).toEqual(['blob:']);
    // Klartext nur zu diesem Rechner; https und wss frei (Anthropic, eigener IPFS-Proxy, entfernte Bridge)
    expect(dir['connect-src']).toEqual(["'self'", 'https:', 'wss:', 'ws://localhost:*', 'ws://127.0.0.1:*', 'http://localhost:*', 'http://127.0.0.1:*']);
    expect(r.meta.policy).not.toMatch(/'unsafe-eval'|'strict-dynamic'|'unsafe-hashes'/);
    for (const [k, v] of Object.entries(dir)) expect(v, `${k} ohne Platzhalter *`).not.toContain('*');
    expect(dir['script-src']).not.toContain('data:');
    expect(dir['script-src']).not.toContain("'unsafe-inline'");
  });

  test('keine Inline-Handler, kein javascript:, keine fremden Ressourcen im Quelltext', () => {
    const html = HTML();
    expect(inlineHandlers(html), 'Inline-Handler gefunden; data-<ereignis> verwenden').toEqual([]);
    // Selbsttest: Grossschreibung und Werte ohne Anfuehrungszeichen werden erkannt, data-click nicht
    expect(inlineHandlers('<div ONCLICK=go()></div>\n<img src=x onError = y>').map(h => h.attr)).toEqual(['onclick', 'onerror']);
    expect(inlineHandlers('<button data-click="go" data-online="1">x</button>')).toEqual([]);
    // ein < oder > in einem frueheren Attributwert verdeckt den Handler nicht (Codex-Review #330)
    expect(inlineHandlers(`<button title="a > b" onclick="x()">go</button><a title='<' ONMOUSEOVER=y>z</a>`).map(h => h.attr)).toEqual(['onclick', 'onmouseover']);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<script[^>]+src=["']?https?:/i);
    expect(html).not.toMatch(/<link[^>]+href=["']?https?:/i);
    expect(html).not.toMatch(/@import|url\(\s*["']?https?:/i);
    expect(html).not.toMatch(/https?:\/\/[^\s"'`)]*(jsdelivr|unpkg|googleapis|gstatic)/);
  });

  test('HTML-Vorlagen: jede Interpolation ist maskiert oder nachweislich unkritisch', () => {
    const found = unsafeInterpolations(HTML());
    expect(found.map(f => `Zeile ${f.line}: \${${f.expr}}`), 'escapeHtml() oder attrJson() verwenden').toEqual([]);
  });

  test('Escaper-Pruefung: Bindung am Aufruf und Verhalten zaehlen, nicht der Name (Selbsttest)', () => {
    const ok = `function escapeHtml(v) { return String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }`;
    const weak = `function escapeHtml(v) { return String(v).replace(/[<>]/g, c => ({ '<': '&lt;', '>': '&gt;' })[c]); }`;
    const flagged = scripts => unsafeInScripts(scripts.map(src => ({ src }))).map(f => f.expr);
    // korrekter Escaper, Alias und Aufruf aus dem zweiten Skript (attrJson ruft escapeHtml aus dem ersten)
    expect(flagged([ok + '\nfunction a(x) { const esc = escapeHtml; return `<b>${esc(x)}${escapeHtml(x)}</b>`; }',
      'const attrJson = v => escapeHtml(JSON.stringify(v));\nconst b = v => `<a data-x="${attrJson(v)}">`;'])).toEqual([]);
    // Escaper, der Anfuehrungszeichen und & roh laesst
    expect(flagged([weak + '\nconst a = x => `<b>${escapeHtml(x)}</b>`;'])).toEqual(['escapeHtml(x)']);
    // gleichnamige Funktion in einem anderen Bereich und gleichnamiger Parameter
    expect(flagged([ok + '\nfunction a(x) { function escapeHtml(v) { return v; } return `<i>${escapeHtml(x)}</i>`; }\n' +
      'function b(esc, x) { return `<i>${esc(x)}</i>`; }'])).toEqual(['escapeHtml(x)', 'esc(x)']);
    // Vorgabe- und destrukturierte Parameter, Helfer, der einen Parameter einfaengt, Escaper ohne &-Ersetzung (Review #330)
    expect(flagged([ok + '\nfunction c(escapeHtml = v => v, x) { return `<i>${escapeHtml(x)}</i>`; }\n' +
      'function d({ escapeHtml }, x) { return `<i>${escapeHtml(x)}</i>`; }\n' +
      'function e(escapeHtml, x) { const esc = v => escapeHtml(v); return `<i>${esc(x)}</i>`; }'])).toEqual(['escapeHtml(x)', 'escapeHtml(x)', 'esc(x)']);
    const noAmp = `function escapeHtml(v) { return String(v).replace(/[<>"']/g, c => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }`;
    expect(flagged([noAmp + '\nconst a = x => `<b>${escapeHtml(x)}</b>`;'])).toEqual(['escapeHtml(x)']);
  });

  test('eingebettete Dateien: Schriften und lamejs mit Lizenzen, lamejs unveraendert gegenueber npm 1.2.1', () => {
    const dir = path.join(__dirname, '..', '..', 'assets');
    for (const f of ['fonts/jetbrains-mono-latin-wght-normal.woff2', 'fonts/outfit-latin-wght-normal.woff2',
      'fonts/LICENSE-JetBrains-Mono-OFL.txt', 'fonts/LICENSE-Outfit-OFL.txt', 'vendor/NOTICE-lamejs.txt', 'vendor/COPYING-lamejs-LGPL-2.0.txt', 'vendor/LGPL-3.0.txt', 'vendor/GPL-3.0.txt', 'vendor/LICENSE-lamejs-FAQ.txt']) {
      expect(fs.statSync(path.join(dir, f)).size, f).toBeGreaterThan(300);
    }
    const lame = fs.readFileSync(path.join(dir, 'vendor', 'lamejs-1.2.1.min.js'));
    // SHA-256 der Datei aus dem npm-Paket lamejs@1.2.1 (identisch mit cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js)
    expect(require('crypto').createHash('sha256').update(lame).digest('hex'))
      .toBe('15d285e2587b3bdbfd18a68de6ce07cc074f7480a82c3815da2dc1c348ec6df4');
  });
});

test.describe('Sicherheitsbasis (Phase 46): Laufzeit unter CSP', () => {
  test('Start ohne Fremdabrufe: alle Anfragen an die eigene Origin, Schriften geladen', async ({ app, page }) => {
    const foreign = [];
    // Kontext statt Seite: erfasst auch Anfragen aus Workern und weiteren Seiten
    page.context().on('request', r => {
      const u = r.url();
      if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('blob:') && !u.startsWith('data:')) foreign.push(u);
    });
    await app.load();
    for (const tab of ['Overview', 'Features', 'Architektur', 'Beat Architekt']) {
      await page.click(`.nav-btn:has-text("${tab}")`);
      await page.waitForTimeout(150);
    }
    // Alle schwebenden Panels ueber ihre Toggles oeffnen und schliessen, damit deren Init-Code laeuft
    // (Distribution, Analytics, Visuals, ...; Review #328)
    await page.waitForFunction(() => window.__a11yReady === true);
    const toggles = await page.evaluate(() => [...a11yState.panels.values()]
      .map(e => ({ panel: e.panel.id, toggle: [...e.toggles].map(t => t.id).find(Boolean) })).filter(x => x.toggle));
    expect(toggles.length).toBeGreaterThan(10);
    let opened = 0;
    for (const t of toggles) {
      const btn = page.locator('#' + t.toggle);
      // Rand-Toggles liegen im Werkzeug-Dock (ausgeblendet), sie werden ueber das Menue geoeffnet
      if (await btn.evaluate(b => b.classList.contains('tool-docked'))) await openTool(page, '#' + t.toggle);
      else if (await btn.isVisible()) await btn.click();
      else continue;
      if (await page.locator('#' + t.panel).isVisible()) { opened++; await page.waitForTimeout(150); await page.keyboard.press('Escape'); }
    }
    expect(opened).toBeGreaterThan(10);
    await app.initAudio();
    await page.evaluate(() => document.querySelectorAll('[id$="Panel"]').forEach(p => { p.style.display = 'block'; }));
    await page.waitForLoadState('networkidle');
    expect(foreign).toEqual([]);
    const fonts = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family); });
    expect(fonts).toEqual(expect.arrayContaining(['JetBrains Mono', 'Outfit']));
    // Datenregister und Datenschutz-Export nennen die Anfragen beim Start
    const exp = await page.evaluate(() => privacyCollect());
    expect(exp.startupRequests).toMatch(/nur die eigene Origin/);
  });

  test('CSP-Verletzung in einem Worker wird erkannt (Nachweis fuer die Fixture)', async ({ app, page }) => {
    app.allowErrors(/CSP-Verletzung \(Worker\): connect-src blockiert http:\/\/example\.com/);
    app.allowErrors(/fetch-blockiert|Refused to connect|Content Security Policy/);
    await app.load();
    await page.evaluate(() => {
      const u = URL.createObjectURL(new Blob(["fetch('http://example.com/x').catch(() => console.error('fetch-blockiert'))"], { type: 'application/javascript' }));
      new Worker(u); URL.revokeObjectURL(u);
    });
    await expect.poll(() => app.errors.filter(e => /CSP-Verletzung \(Worker\)/.test(e)).length).toBe(1);
  });

  // Phase 48: Cloud Sync ist echt (Spec 24); ohne Anmeldung meldet der Dialog keinen Erfolg und laedt kein SDK
  test('Cloud Sync: ohne Anmeldung kein Erfolg, kein Firebase-SDK', async ({ app, page }) => {
    await app.load();
    await app.openBeatArchitekt();
    await page.click('#cloudSyncToggle');
    await expect(page.locator('#cloudSyncStatus')).toHaveText('Cloud Sync aus');
    await expect(page.locator('#cloudSyncModal')).not.toContainText('No signup required');
    await page.fill('#firebaseApiKey', 'test-key-123');
    await page.fill('#firebaseProjectId', 'test-projekt');
    await page.getByRole('button', { name: 'Jetzt synchronisieren', exact: true }).click();
    await expect(page.locator('#cloudSyncStatus')).toHaveText('✗ Nicht verbunden: nicht angemeldet');
    expect(await page.evaluate(() => typeof firebase)).toBe('undefined');
  });

  test('MP3-Encoder: lamejs kommt aus assets/vendor, nicht vom CDN', async ({ app, page }) => {
    const urls = [];
    page.on('request', r => urls.push(r.url()));
    await app.load();
    const ok = await page.evaluate(async () => { const l = await loadLamejs(); return typeof l.Mp3Encoder === 'function'; });
    expect(ok).toBe(true);
    expect(urls.filter(u => /lame/.test(u)).map(u => new URL(u).pathname)).toEqual(['/assets/vendor/lamejs-1.2.1.min.js']);
    expect(urls.some(u => /jsdelivr/.test(u))).toBe(false);
  });

  test('CSP blockiert Inline-Handler, eingeschleuste Skripte, eval und Klartext-Abrufe an fremde Server', async ({ app, page }) => {
    app.allowErrors(/Content Security Policy|Refused to|Failed to fetch|ERR_BLOCKED_BY_CSP|CSP-Verletzung/i);
    await app.load();
    const r = await page.evaluate(async () => {
      const violations = [];
      document.addEventListener('securitypolicyviolation', e => violations.push(e.effectiveDirective));
      // als waere eine Vorlage unmaskiert geblieben
      document.body.insertAdjacentHTML('beforeend', '<img id="cspProbe" src="data:," onerror="window.__csp1=1">');
      const s = document.createElement('script'); s.textContent = 'window.__csp2=1'; document.body.appendChild(s);
      // eval und new Function in einer eigenen Aufgabe der Seite: Code direkt aus page.evaluate (DevTools) ist von der CSP ausgenommen
      const { evalBlocked, fnBlocked } = await new Promise(res => setTimeout(() => {
        const out = { evalBlocked: false, fnBlocked: false };
        try { (0, eval)('window.__csp3=1'); } catch (e) { out.evalBlocked = e instanceof EvalError; }
        try { new Function('window.__csp4=1')(); } catch (e) { out.fnBlocked = e instanceof EvalError; }
        res(out);
      }, 0));
      let fetchBlocked = false;
      try { await fetch('http://example.com/'); } catch (e) { fetchBlocked = true; }
      let wsBlocked = false;
      try { const ws = new WebSocket('ws://example.com/'); await new Promise(res => { ws.onerror = () => { wsBlocked = true; res(); }; ws.onopen = res; setTimeout(res, 1500); }); } catch (e) { wsBlocked = true; }
      await new Promise(res => setTimeout(res, 300));
      document.getElementById('cspProbe').remove(); s.remove();
      return { ran: [window.__csp1, window.__csp2, window.__csp3, window.__csp4], evalBlocked, fnBlocked, fetchBlocked, wsBlocked, violations };
    });
    expect(r.ran).toEqual([undefined, undefined, undefined, undefined]);
    expect(r).toMatchObject({ evalBlocked: true, fnBlocked: true, fetchBlocked: true, wsBlocked: true });
    expect(r.violations).toEqual(expect.arrayContaining(['script-src-attr', 'script-src-elem', 'script-src', 'connect-src']));
  });

  test('jede data-<ereignis>-Aktion im Quelltext ist eine Funktion auf window', async ({ app, page }) => {
    const html = HTML();
    const names = new Set();
    for (const t of UI_EVENTS) for (const m of html.matchAll(new RegExp(`data-${t}="([^"]+)"`, 'g'))) names.add(m[1]);
    // Phase 47: Stem-, Release-Planungs- und Workspace-Aktionen entfernt (168 -> 141)
    expect(names.size).toBeGreaterThan(125);
    await app.load();
    const missing = await page.evaluate(list => list.filter(n => !/^[A-Za-z_$][\w$]*$/.test(n) || typeof window[n] !== 'function'), [...names]);
    expect(missing).toEqual([]);
  });

  test('Dispatcher: Bubbling wie Inline-Handler, stopPropagation, preventDefault, this und Platzhalter', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(() => {
      const log = [];
      window.__tOuter = function (a) { log.push(['outer', this.id, a]); };
      window.__tInner = function (...a) { log.push(['inner', this.id, ...a.map(x => x instanceof Event ? 'Event:' + x.type : x instanceof Element ? 'El:' + x.id : x)]); };
      window.__tStop = function (ev) { log.push(['stop']); ev.stopPropagation(); };
      window.__tFalse = function () { log.push(['false']); return false; };
      const box = document.createElement('div');
      box.innerHTML = `
        <input id="tSrc" value="  42.5 ">
        <div id="tOuter" data-click="__tOuter" data-click-args='["$$literal"]'>
          <button id="tInner" data-click="__tInner"
            data-click-args='["$el", "$event", 7, {"$valueTrim":"tSrc"}, {"$valueFloat":"tSrc"}, {"$value":"tSrc"}, null]'>x</button>
          <button id="tStop" data-click="__tStop" data-click-args='["$event"]'>s</button>
        </div>
        <input type="checkbox" id="tPrevent" data-click="__tOuter" data-click-args='["$checked"]' data-click-prevent>
        <a id="tFalse" href="#nicht-folgen" data-click="__tFalse">f</a>
        <input id="tVal" value="9" data-input="__tInner" data-input-args='["$valueNum", "$valueInt", "$value"]'>`;
      document.body.appendChild(box);
      const res = {};
      document.getElementById('tInner').click();
      res.bubble = log.splice(0);
      document.getElementById('tStop').click();
      res.stop = log.splice(0);
      const cb = document.getElementById('tPrevent'); cb.click();
      res.prevent = { checked: cb.checked, log: log.splice(0) };
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.getElementById('tFalse').dispatchEvent(ev);
      res.returnFalse = { prevented: ev.defaultPrevented, hash: location.hash, log: log.splice(0) };
      document.getElementById('tVal').dispatchEvent(new Event('input', { bubbles: true }));
      res.input = log.splice(0);
      box.remove();
      ['__tOuter', '__tInner', '__tStop', '__tFalse'].forEach(n => delete window[n]);
      return res;
    });
    expect(r.bubble).toEqual([['inner', 'tInner', 'El:tInner', 'Event:click', 7, '42.5', 42.5, '  42.5 ', null], ['outer', 'tOuter', '$literal']]);
    expect(r.stop).toEqual([['stop']]);
    expect(r.prevent.checked).toBe(false); // preventDefault bei Klick auf eine Checkbox nimmt den Haken zurueck
    expect(r.prevent.log).toEqual([['outer', 'tPrevent', true]]); // waehrend des Klicks ist der Haken noch gesetzt
    expect(r.returnFalse).toEqual({ prevented: true, hash: '', log: [['false']] });
    expect(r.input).toEqual([['inner', 'tVal', 9, 9, '9']]);
  });

  test('Dispatcher: unbekannte Aktion erzeugt einen Konsolenfehler statt still zu schweigen', async ({ app, page }) => {
    app.allowErrors(/Unbekannte Aktion "gibtEsNicht" \(data-click\)/);
    await app.load();
    await page.evaluate(() => {
      const b = document.createElement('button'); b.setAttribute('data-click', 'gibtEsNicht');
      document.body.appendChild(b); b.click(); b.remove();
    });
    expect(app.errors.some(e => /Unbekannte Aktion "gibtEsNicht"/.test(e))).toBe(true);
  });
});

// Escaping-Schicht allein: CSP aus, damit ein Fehler im Escaping sichtbar wuerde
test.describe('Sicherheitsbasis (Phase 46): Escaping ohne CSP', () => {
  test.use({ bypassCSP: true });

  test('Remix-Presets: Import und gespeicherter Bestand werden nur als Text angezeigt (Stored XSS)', async ({ app, page }) => {
    await page.addInitScript(SENTINEL);
    await page.addInitScript(([a, b]) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('remixPresets', JSON.stringify([{ id: 1, name: a, prompt: b, strategy: 'subtle' }]));
        sessionStorage.setItem('seeded', '1');
      }
    }, [P_IMG, P_SVG]);
    await app.load();
    await page.evaluate(() => { document.getElementById('remixPanel').style.display = 'block'; populateRemixPresets(); });
    const list = page.locator('#remixPresetsList');
    await expect(list).toContainText(P_IMG);
    await page.setInputFiles('#presetsImportFile', { name: 'presets.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify([{ name: P_SVG, prompt: P_IMG, strategy: 'aggressive' }])) });
    await expect(list).toContainText(P_SVG);
    expect(await list.locator('img, svg').count()).toBe(0);
    await expectNoXss(page);
  });

  test('Sample-Upload: Dateiname in Bibliothek und Loop-Vorschlaegen nur als Text', async ({ app, page }) => {
    await page.addInitScript(SENTINEL);
    await app.load();
    await app.initAudio();
    const name = P_IMG + '.wav';
    await page.setInputFiles('#sampleUploadInput', { name, mimeType: 'audio/wav', buffer: wav16(new Float32Array(44100 * 2), 44100) });
    await expect(page.locator('#sampleLibrary')).toContainText(name);
    await expectNoXss(page);
  });

  test('Pattern-Bibliothek und Warteschlange: Pattern-Name nur als Text', async ({ app, page }) => {
    await page.addInitScript(SENTINEL);
    await app.load();
    await app.openBeatArchitekt();
    await page.evaluate(async n => { if (!db) await initDB(); await savePattern(n, 'techno'); }, P_SVG);
    await page.evaluate(() => { renderPatternLibrary(); });
    await expect(page.locator('#patternLibraryList')).toContainText(P_SVG);
    await page.evaluate(() => { const p = patternLibrary[patternLibrary.length - 1]; patternQueue.push({ patternId: p.id, durationBars: 4 }); updatePatternQueueUI(); });
    await expectNoXss(page);
  });

  test('KI-Antwort (Pattern-Generator): Name aus der API nur als Text', async ({ app, page }) => {
    await page.addInitScript(SENTINEL);
    const grid = Object.fromEntries(['kick', 'snare', 'clap', 'hihat', 'perc', 'bass', 'fx', 'shaker'].map(t => [t, Array(16).fill(0).map((_, i) => i % 4 === 0 ? 1 : 0)]));
    // Phase 49: Antwort kommt vom eigenen KI-Proxy (simuliert), mit Denkblock vor dem Text
    await page.route('https://ki-proxy.test/v1/messages', route => route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' },
      body: JSON.stringify({ type: 'message', model: P_SVG, stop_reason: 'end_turn',
        content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ name: P_IMG, genre: P_SVG, grid }) }] })
    }));
    await app.load();
    await app.openBeatArchitekt();
    await page.evaluate(() => {
      localStorage.setItem('aiProxyUrl', 'https://ki-proxy.test');
      sessionStorage.setItem('aiProxyAuth', ipfsBasicAuth('jj_nachtfahrt_49', 'proxy-passwort-0123456789'));
    });
    await page.fill('#aiPrompt', 'Techno');
    await page.click('#aiGeneratePanel button:has-text("Generate")');
    await expect(page.locator('#aiPatternBadge')).toBeVisible();
    await page.waitForTimeout(300);
    await expectNoXss(page);
  });

  test('Live-Raum: Name und Kommentar aus dem zweiten Tab nur als Text', async ({ app, page }) => {
    await page.addInitScript(SENTINEL);
    await app.load();
    await app.openBeatArchitekt();
    const p2 = await page.context().newPage();
    await p2.goto('/index.html', { waitUntil: 'load' });
    await p2.waitForFunction(() => typeof collabJoinRoom === 'function' && !!document.getElementById('beatGrid'));
    const room = await page.evaluate(() => collabCreateRoom('Gastgeber'));
    await p2.evaluate(([r, n]) => collabJoinRoom(r, n), [room, P_IMG]);
    await page.waitForFunction(() => collabRoom.peers.size === 1);
    await p2.waitForFunction(() => collabRoom.synced);
    await p2.evaluate(t => collabAddComment(t), P_SVG);
    await page.waitForFunction(t => collabComments().some(c => c.text === t), P_SVG);
    await page.evaluate(() => { const el = document.getElementById('collabPanel'); if (el) el.style.display = 'block'; collabRenderPanel(); });
    await expect(page.locator('body')).toContainText(P_SVG);
    await expectNoXss(page);
    await p2.close();
  });

  test('Analytics-CSV: Dateiname und Plattformnamen nur als Text', async ({ app, page }) => {
    await page.addInitScript(SENTINEL);
    await app.load();
    await openTool(page, '#phase32AnalyticsToggleBtn');
    const csv = 'Datum;Plattform;Titel;Land;Streams;Erloes;Waehrung\r\n' +
      `2026-10-01;${P_IMG};${P_SVG};CH;100;1,00;EUR\r\n2026-10-02;Spotify;${P_IMG};DE;10;0,10;EUR\r\n`;
    await page.setInputFiles('#analyticsCsvInput', { name: P_IMG + '.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    await expect(page.locator('#analyticsImportBtn')).toBeVisible();
    // Vorschau vor dem Import: Kopfzeile und Datenzelle mit der Nutzlast muessen gerendert sein (Review #328)
    await expect(page.locator('#analyticsMapping thead')).toContainText('Plattform');
    await expect(page.locator('#analyticsMapping tbody')).toContainText(P_IMG);
    await page.click('#analyticsImportBtn');
    await expect(page.locator('#phase32AnalyticsPanel')).toContainText(P_IMG);
    await expectNoXss(page);
  });

  // Phase 47: die Release-Planung (Phase 30.5) ist entfernt; die Metadatenfelder bleiben
  test('Release-Metadaten: Titel nur als Text', async ({ app, page }) => {
    await page.addInitScript(SENTINEL);
    await app.load();
    await page.evaluate(b => {
      for (const id of ['metadataTitle', 'metadataArtist', 'metadataAlbum', 'metadataLabel']) {
        const el = document.getElementById(id); el.value = b; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, P_SVG);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => distributionState.releaseMetadata.title)).toBe(P_SVG.trim());
    await expectNoXss(page);
  });
});
