// Werkzeug-Dock: die runden Rand-Buttons (position:fixed, rund, <= 64 px, direkt in <body>) verschwinden vom Rand
// und stehen gesammelt im Menue "Werkzeuge" unten rechts. Jeder Eintrag loest den Original-Button aus.
// Dazu die Einblendung des Bildes im Galerie-Dialog.
const { test, expect, injectScript, openTool } = require('../helpers');

const AXE = require.resolve('axe-core/axe.min.js');

test.describe('Werkzeug-Dock', () => {
  test('sammelt jeden runden Rand-Button genau einmal, Rand bleibt frei', async ({ app }) => {
    const { page } = app;
    await app.load();
    const dockBtn = page.locator('#toolDockBtn');
    await expect(dockBtn).toBeVisible();
    await expect(dockBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#toolDockMenu')).toBeHidden();

    // Rand-Buttons nach derselben Regel wie im Dock, mit vorübergehend entfernter Dock-Klasse
    const s = await page.evaluate(() => {
      const docked = [...document.querySelectorAll('body > button.tool-docked')];
      const items = [...document.querySelectorAll('#toolDockMenu .tool-dock-item')];
      docked.forEach(b => b.classList.remove('tool-docked'));
      const edge = [...document.querySelectorAll('body > button')].filter(b => {
        if (b.id === 'toolDockBtn') return false;
        const cs = getComputedStyle(b);
        return cs.position === 'fixed' && cs.display !== 'none' && parseFloat(cs.width) <= 64
          && (cs.borderTopLeftRadius.includes('%') || parseFloat(cs.borderTopLeftRadius) >= 20);
      }).map(b => b.id);
      docked.forEach(b => b.classList.add('tool-docked'));
      return {
        edge,
        docked: docked.map(b => b.id),
        dockedVisible: docked.filter(b => getComputedStyle(b).display !== 'none').map(b => b.id),
        targets: items.map(i => i.dataset.toolFor),
        labels: items.map(i => i.lastElementChild.textContent.trim()),
        count: document.querySelector('#toolDockBtn .tdc').textContent,
      };
    });

    expect(s.edge.length).toBeGreaterThanOrEqual(15);
    expect(s.edge.every(Boolean)).toBe(true);                       // jeder Rand-Button hat eine id
    expect([...s.docked].sort()).toEqual([...s.edge].sort());       // alle eingesammelt, nichts anderes
    expect(s.dockedVisible).toEqual([]);                            // am Rand nichts mehr sichtbar
    expect([...s.targets].sort()).toEqual([...s.edge].sort());      // ein Eintrag je Button
    expect(s.count).toBe(String(s.edge.length));
    expect(new Set(s.labels).size).toBe(s.labels.length);           // eindeutige Beschriftungen
    expect(s.labels).toEqual([...s.labels].sort((a, b) => a.localeCompare(b, 'de')));
  });

  test('Tastatur: oeffnen, Fokus auf ersten Eintrag, Escape schliesst mit Fokus-Rueckgabe, Klick daneben schliesst', async ({ app }) => {
    const { page } = app;
    await app.load();
    const dockBtn = page.locator('#toolDockBtn'), menu = page.locator('#toolDockMenu');
    await dockBtn.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await expect(dockBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#toolDockMenu .tool-dock-item').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(dockBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(dockBtn).toBeFocused();

    await dockBtn.click();
    await expect(menu).toBeVisible();
    await page.mouse.click(10, 300);
    await expect(menu).toBeHidden();
  });

  test('Eintrag loest den Original-Button aus und schliesst das Menue; axe ohne Befunde', async ({ app }) => {
    const { page } = app;
    await app.load();
    await page.click('#toolDockBtn');
    if (!(await page.evaluate(() => typeof window.axe !== 'undefined'))) await injectScript(page, AXE);
    const violations = await page.evaluate(async () => {
      const res = await window.axe.run({ include: [['#toolDockMenu'], ['#toolDockBtn']] }, { resultTypes: ['violations'] });
      return res.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target.join(' ')) }));
    });
    expect(violations).toEqual([]);
    await page.keyboard.press('Escape');

    await openTool(page, '#privacyToggleBtn');
    await expect(page.locator('#privacyPanel')).toBeVisible();
    await expect(page.locator('#toolDockMenu')).toBeHidden();
    // zweiter Aufruf schaltet um, wie der Original-Button
    await openTool(page, '#privacyToggleBtn');
    await expect(page.locator('#privacyPanel')).toBeHidden();
  });
});

test.describe('Galerie-Dialog: Einblendung', () => {
  test('Bild blendet bei jedem Wechsel neu ein', async ({ app }) => {
    const { page } = app;
    await app.load();
    await page.locator('#galleryGrid button.gal-open').first().click();
    const img = page.locator('#galleryDialogImg');
    await expect(img).toHaveClass(/\bgal-anim\b/);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => img.evaluate(el => el.complete && el.src.endsWith('/cymatic-mandala.webp'))).toBe(true);
    await expect(img).toHaveClass(/\bgal-anim\b/);
    expect(await img.evaluate(el => getComputedStyle(el).animationName)).toBe('galImgIn');
    expect(await page.locator('#galleryDialog').evaluate(el => getComputedStyle(el).animationName)).toBe('fadeInUp');
  });
});
