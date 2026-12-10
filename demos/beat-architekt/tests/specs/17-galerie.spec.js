// Artwork-Galerie: Dateien ohne Quell-Metadaten, maschinenlesbare KI-Kennzeichnung nur mit Beleg,
// sichtbare Herkunft je Bild, Grossansicht per Tastatur mit Fokus-Rueckgabe, axe-core ohne Befunde.
const { test, expect, injectScript } = require('../helpers');
const fs = require('fs');
const path = require('path');

const AXE = require.resolve('axe-core/axe.min.js');
const DIR = path.join(__dirname, '..', '..', 'assets', 'galerie');

// RIFF/WebP in Chunks zerlegen (VP8/VP8L/VP8X, EXIF, XMP, ICCP ...)
function webpChunks(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') throw new Error('keine WebP-Datei');
  expect(buf.readUInt32LE(4) + 8).toBe(buf.length);
  const chunks = [];
  for (let off = 12; off + 8 <= buf.length;) {
    const id = buf.toString('ascii', off, off + 4), size = buf.readUInt32LE(off + 4);
    chunks.push({ id, data: buf.subarray(off + 8, off + 8 + size) });
    off += 8 + size + (size & 1);
  }
  return chunks;
}

// Bildgroesse aus VP8X (Leinwand), VP8 (verlustbehaftet) oder VP8L (verlustfrei)
function webpSize(chunks) {
  const x = chunks.find(c => c.id === 'VP8X');
  if (x) return [1 + x.data.readUIntLE(4, 3), 1 + x.data.readUIntLE(7, 3)];
  const v = chunks.find(c => c.id === 'VP8 ');
  if (v) return [v.data.readUInt16LE(6) & 0x3fff, v.data.readUInt16LE(8) & 0x3fff];
  const l = chunks.find(c => c.id === 'VP8L').data, b = l.readUInt32LE(1);
  return [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1];
}

async function axeRun(page, include) {
  if (!(await page.evaluate(() => typeof window.axe !== 'undefined'))) await injectScript(page, AXE);
  return page.evaluate(async sel => {
    const res = await window.axe.run({ include: [sel] }, { resultTypes: ['violations'] });
    return res.violations.filter(v => v.impact === 'critical' || v.impact === 'serious').map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target.join(' ')) }));
  }, include);
}

test.describe('Artwork-Galerie', () => {
  test('Dateien: WebP, Groessen wie angegeben, keine Quell-Metadaten, XMP-Kennzeichnung genau bei belegter KI-Herkunft', async ({ app }) => {
    await app.load();
    const items = await app.page.evaluate(() => GALLERY_ITEMS.map(it => ({ id: it.id, w: it.w, h: it.h, ki: !!it.origin, alt: it.alt })));
    expect(items).toHaveLength(8);
    expect(items.filter(i => i.ki).map(i => i.id)).toEqual(['cymatic-mandala', 'platine-neon', 'cymatic-quantum-states', 'jesse-jay-mosaik', 'twodivision-logo']);
    // keine verwaisten Dateien
    expect(fs.readdirSync(DIR).sort()).toEqual(items.flatMap(i => [`${i.id}-640.webp`, `${i.id}.webp`]).sort());
    for (const it of items) {
      for (const [file, w] of [[`${it.id}.webp`, it.w], [`${it.id}-640.webp`, 640]]) {
        const buf = fs.readFileSync(path.join(DIR, file)), chunks = webpChunks(buf);
        const [cw, ch] = webpSize(chunks);
        expect([cw, file]).toEqual([w, file]);
        expect(Math.abs(ch - Math.round(it.h * w / it.w)), file).toBeLessThanOrEqual(1);
        expect(buf.length, file).toBeLessThan(450 * 1024);
        const ids = chunks.map(c => c.id);
        // EXIF (Aufnahmedaten, Software) und C2PA der Quelle sind entfernt
        expect(ids, file).not.toContain('EXIF');
        expect(buf.includes('c2pa'), file).toBe(false);
        const xmp = chunks.find(c => c.id === 'XMP ');
        if (it.ki) {
          expect(xmp, file).toBeTruthy();
          const x = xmp.data.toString('utf8');
          expect(x).toContain('Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"');
          expect(x).toContain('EU AI Act Art. 50');
        } else {
          expect(xmp, file).toBeUndefined();
        }
      }
    }
  });

  test('Anzeige: acht Bilder geladen, Alt-Texte, Herkunft sichtbar und maschinenlesbar', async ({ app }) => {
    const { page } = app;
    await app.load();
    const grid = page.locator('#galleryGrid');
    await grid.scrollIntoViewIfNeeded();
    await expect(grid.locator('figure.gal-item')).toHaveCount(8);
    // alle Vorschaubilder tatsaechlich geladen (lazy: einzeln in den sichtbaren Bereich holen)
    for (const img of await grid.locator('img').all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate(el => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    }
    const info = await grid.locator('figure').evaluateAll(fs => fs.map(f => ({
      ai: f.dataset.aiGenerated, alt: f.querySelector('img').alt, badge: !!f.querySelector('.ai-badge'),
      unknown: (f.querySelector('.gal-src') || {}).textContent || null, button: f.querySelector('button.gal-open').getAttribute('aria-label')
    })));
    expect(info.map(i => i.ai)).toEqual(['unknown', 'true', 'unknown', 'true', 'true', 'true', 'unknown', 'true']);
    expect(info.every(i => i.badge === (i.ai === 'true'))).toBe(true);
    expect(info.filter(i => i.unknown === 'Herkunft nicht angegeben')).toHaveLength(3);
    expect(new Set(info.map(i => i.alt)).size).toBe(8);
    expect(info.every(i => i.alt.length >= 60)).toBe(true);
    expect(info[2].button).toBe('Grossansicht: Zürich Klubs per ZVV');
    await expect(grid.locator('figure').nth(2)).toContainText('keine offizielle ZVV-Karte');
    await expect(grid.locator('figure').nth(4)).toContainText('C2PA-Manifest von Google');
    expect(await axeRun(page, '#galleryGrid')).toEqual([]);
  });

  test('Grossansicht: per Tastatur oeffnen, Pfeiltasten blaettern, Escape schliesst mit Fokus-Rueckgabe', async ({ app }) => {
    const { page } = app;
    await app.load();
    const btn = page.locator('#galleryGrid button.gal-open').nth(2);
    await btn.focus();
    await page.keyboard.press('Enter');
    const dlg = page.locator('#galleryDialog');
    await expect(dlg).toHaveJSProperty('open', true);
    await expect(page.locator('#galleryDialogTitle')).toHaveText('Zürich Klubs per ZVV (3 von 8)');
    await expect(page.locator('#galleryClose')).toBeFocused();
    const shown = () => page.evaluate(() => { const i = document.getElementById('galleryDialogImg'); return { src: i.getAttribute('src'), alt: i.alt }; });
    expect(await shown()).toEqual({ src: 'assets/galerie/zuerich-klubs-zvv.webp', alt: await page.evaluate(() => GALLERY_ITEMS[2].alt) });
    await expect.poll(() => page.evaluate(() => document.getElementById('galleryDialogImg').naturalWidth)).toBe(1254);
    // Einblendung (Dialog und Bild) abwarten, sonst misst axe den Kontrast mitten in der Opacity-Animation
    await dlg.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(an => an.finished)));
    expect(await axeRun(page, '#galleryDialog')).toEqual([]);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#galleryDialogTitle')).toHaveText('Neon Circuit (4 von 8)');
    await expect(page.locator('#galleryDialogText')).toContainText('KI-generiert');
    // fuenfmal zurueck von Bild 4: ueber den Anfang hinweg auf Bild 7
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#galleryDialogTitle')).toHaveText('Schnittstelle (7 von 8)');
    await page.locator('#galleryNext').click();
    await expect(page.locator('#galleryDialogTitle')).toHaveText('designed by TwoDivision &@®t (8 von 8)');
    await page.locator('#galleryNext').click();
    await expect(page.locator('#galleryDialogTitle')).toHaveText('Guestlist (1 von 8)');
    await expect(page.locator('#galleryDialogText')).toContainText('Herkunft nicht angegeben');
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveJSProperty('open', false);
    await expect(btn).toBeFocused();
    // Mausklick auf das Vorschaubild oeffnet ebenfalls; der Fokus geht danach auf die Schaltflaeche der Karte
    const img = page.locator('#galleryGrid img').nth(5);
    await img.scrollIntoViewIfNeeded();
    await img.click();
    await expect(page.locator('#galleryDialogTitle')).toHaveText('Space Night 97,5 MHz (6 von 8)');
    await page.locator('#galleryClose').click();
    await expect(page.locator('#galleryGrid button.gal-open').nth(5)).toBeFocused();
  });
});
