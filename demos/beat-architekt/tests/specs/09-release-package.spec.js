// Phase 38: Release-Paket statt Upload-Attrappe. Pruefung von ISRC, UPC/EAN und Cover, ZIP-Aufbau,
// Pruefsummen und Schema-Pruefung der ERN-4.3-XML mit xmllint gegen das XSD von DDEX.
// Das XSD wird zur Testzeit geladen und nicht im Repository abgelegt (DDEX-Lizenzbedingungen).
const { test, expect, hasFfmpeg, openTool } = require('../helpers');
const { probe } = require('../media');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

const ERN_XSD_URL = 'https://service.ddex.net/xml/ern/43/release-notification.xsd';
const AVS_XSD_URL = 'https://ddex.net/xml/allowed-value-sets/allowed-value-sets.xsd';
const AVS_REMOTE = 'http://ddex.net/xml/allowed-value-sets/allowed-value-sets.xsd';
const XSD_DIR = path.join(os.tmpdir(), 'beat-architekt-ddex-ern43');

function hasTool(cmd, args) { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } }
const XMLLINT = hasTool('xmllint', ['--version']);
const PYTHON = hasTool('python3', ['--version']);
const FFMPEG = hasFfmpeg();

// XSD einmal laden, Import des AVS-Schemas auf die lokale Kopie umbiegen
async function ernSchema() {
  const ern = path.join(XSD_DIR, 'ern43-local.xsd');
  if (fs.existsSync(ern)) return ern;
  fs.mkdirSync(XSD_DIR, { recursive: true });
  const get = async url => {
    const r = await fetch(url, { redirect: 'follow' });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const t = await r.text();
    if (!t.includes('<xs:schema')) throw new Error(`${url}: keine XSD-Datei erhalten`);
    return t;
  };
  const [ernXsd, avsXsd] = await Promise.all([get(ERN_XSD_URL), get(AVS_XSD_URL)]);
  if (!ernXsd.includes(AVS_REMOTE)) throw new Error('ERN-XSD importiert das AVS-Schema nicht unter der erwarteten Adresse');
  fs.writeFileSync(path.join(XSD_DIR, 'avs.xsd'), avsXsd);
  fs.writeFileSync(ern + '.tmp', ernXsd.replace(AVS_REMOTE, 'avs.xsd'));
  fs.renameSync(ern + '.tmp', ern);
  return ern;
}

function xmllint(schema, file) {
  const r = spawnSync('xmllint', ['--noout', '--schema', schema, file], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stderr || '') + (r.stdout || '') };
}

// ZIP unabhaengig vom Browser-Code lesen: Python zipfile prueft CRC-32 jedes Eintrags
function unzip(zipFile, dir) {
  const script = 'import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1])\nbad=z.testzip()\nz.extractall(sys.argv[2])\n' +
    'print(json.dumps({"bad":bad,"names":z.namelist(),"methods":[i.compress_type for i in z.infolist()]}))';
  return JSON.parse(execFileSync('python3', ['-I', '-c', script, zipFile, dir], { encoding: 'utf8' }));
}

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const META = {
  title: 'Blue Dimension <Nachtfahrt> & Co', artist: 'DJ Jesse Jay', album: '', genre: 'Techno', releaseDate: '2026-12-18',
  isrc: 'ch-jjy-26-00038', upc: '036000291452', label: 'Blue Dimension Records',
  senderDpid: 'PADPIDA2026120301A', recipientDpid: 'PADPIDA2026120302B', recipientName: 'Testvertrieb'
};
const FIELD = { title: '#metadataTitle', artist: '#metadataArtist', album: '#metadataAlbum', genre: '#metadataGenre',
  releaseDate: '#metadataReleaseDate', isrc: '#metadataISRC', upc: '#metadataUPC', label: '#metadataLabel',
  senderDpid: '#metadataSenderDpid', recipientDpid: '#metadataRecipientDpid', recipientName: '#metadataRecipientName' };

// Cover im Browser zeichnen (Canvas -> JPEG/PNG), als Datei-Puffer fuer setInputFiles zurueckgeben
async function makeCover(page, w, h, type = 'image/jpeg') {
  const b64 = await page.evaluate(async ({ w, h, type }) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#ff2bd6'); gr.addColorStop(1, '#1b0b4a'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#00e5ff'; g.font = `${Math.round(w / 6)}px sans-serif`; g.fillText('JJ', w * 0.3, h * 0.6);
    const blob = await new Promise(r => c.toBlob(r, type, 0.9));
    const u = new Uint8Array(await blob.arrayBuffer()); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s);
  }, { w, h, type });
  return { name: type === 'image/png' ? 'cover.png' : 'cover.jpg', mimeType: type, buffer: Buffer.from(b64, 'base64') };
}

async function openPanel(page) {
  await openTool(page, '#phase30DistributionToggleBtn');
  await expect(page.locator('#phase30DistributionPanel')).toBeVisible();
}

async function fillMeta(page, meta) {
  for (const [k, sel] of Object.entries(FIELD)) if (meta[k] !== undefined) await page.fill(sel, meta[k]);
}

const checklist = page => page.locator('#preFlightChecklist').innerText();

async function recordTake(app, page) {
  await app.openBeatArchitekt();
  await app.fillPattern();
  await page.click('#playBtn'); await page.waitForTimeout(3500);
  await page.click('#playBtn'); await page.waitForTimeout(1600);
  expect(await page.evaluate(() => playbackState.audioBuffer && playbackState.audioBuffer.duration)).toBeGreaterThan(3);
}

test.describe('Release-Paket: Pruefungen', () => {
  test('ISRC, UPC/EAN und Cover werden mit Grund abgelehnt oder angenommen', async ({ app, page }) => {
    await app.load();
    const r = await page.evaluate(() => {
      const isrc = ['CH-JJY-26-00038', 'chjjy2600038', ' DE-A1B-99-12345 ', 'CH-JJY-26-0003', 'C1-JJY-26-00038', 'CH-J_Y-26-00038', 'CH-JJY-2A-00038', '']
        .map(s => { const v = validateISRC(s); return { s, ok: v.valid, value: v.formatted || null, error: v.error || null }; });
      const icpn = ['036000291452', '4006381333931', '0-36000-29145-2', '036000291453', '4006381333932', '03600029145', '40063813339310', '03600029145A', '']
        .map(s => { const v = validateICPN(s); return { s, ok: v.valid, kind: v.kind || null, error: v.error || null }; });
      // Minimale JPEG-Koepfe: SOI, optional APP14 Adobe, SOF0 mit n Komponenten, SOS
      const jpegHead = (w, h, comps, adobe) => {
        const seg = [0xFF, 0xD8];
        if (adobe !== undefined) seg.push(0xFF, 0xEE, 0, 14, 0x41, 0x64, 0x6F, 0x62, 0x65, 0, 100, 0, 0, 0, 0, adobe);
        seg.push(0xFF, 0xC0, 0, 8 + 3 * comps, 8, h >> 8, h & 255, w >> 8, w & 255, comps);
        for (let c = 0; c < comps; c++) seg.push(c + 1, 0x11, 0);
        seg.push(0xFF, 0xDA, 0, 2);
        return new Uint8Array(seg);
      };
      const pngHead = (w, h, colorType, depth = 8) => {
        const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
        const dv = new DataView(b.buffer); dv.setUint32(16, w); dv.setUint32(20, h); b[24] = depth; b[25] = colorType; return b;
      };
      const cover = {
        rgb: jpegHead(3000, 3000, 3), rgbAdobe: jpegHead(3000, 3000, 3, 0), grey: jpegHead(3000, 3000, 1), cmyk: jpegHead(3000, 3000, 4, 2),
        small: jpegHead(2999, 2999, 3), wide: jpegHead(3000, 2000, 3), png: pngHead(3000, 3000, 2), pngAlpha: pngHead(4000, 4000, 6),
        pngGrey: pngHead(3000, 3000, 0, 16), gif: new TextEncoder().encode('GIF89a......'), cut: new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 16])
      };
      const covers = {};
      for (const [k, bytes] of Object.entries(cover)) { const info = inspectCoverImage(bytes); covers[k] = { info, check: validateCoverImage(info) }; }
      return { isrc, icpn, covers };
    });
    const isrc = Object.fromEntries(r.isrc.map(x => [x.s, x]));
    expect(isrc['CH-JJY-26-00038']).toMatchObject({ ok: true, value: 'CH-JJY-26-00038' });
    expect(isrc['chjjy2600038'].value).toBe('CH-JJY-26-00038');
    expect(isrc[' DE-A1B-99-12345 '].ok).toBe(true);
    expect(isrc['CH-JJY-26-0003'].error).toMatch(/12 Zeichen/);
    expect(isrc['C1-JJY-26-00038'].error).toMatch(/Laendercode/);
    expect(isrc['CH-J_Y-26-00038'].error).toMatch(/Registrant/);
    expect(isrc['CH-JJY-2A-00038'].error).toMatch(/Ziffern/);
    expect(isrc[''].error).toMatch(/fehlt/);

    const icpn = Object.fromEntries(r.icpn.map(x => [x.s, x]));
    expect(icpn['036000291452']).toMatchObject({ ok: true, kind: 'UPC-A' });
    expect(icpn['4006381333931']).toMatchObject({ ok: true, kind: 'EAN-13' });
    expect(icpn['0-36000-29145-2'].ok).toBe(true);
    expect(icpn['036000291453'].error).toMatch(/Pruefziffer falsch: erwartet 2/);
    expect(icpn['4006381333932'].error).toMatch(/Pruefziffer falsch: erwartet 1/);
    expect(icpn['03600029145'].error).toMatch(/12.*13/);
    expect(icpn['40063813339310'].error).toMatch(/12.*13/);
    expect(icpn['03600029145A'].error).toMatch(/Ziffern/);
    expect(icpn[''].error).toMatch(/fehlt/);

    const c = r.covers;
    expect(c.rgb.info).toMatchObject({ format: 'jpeg', width: 3000, height: 3000, rgb: true });
    expect(c.rgb.check.errors).toEqual([]);
    expect(c.rgbAdobe.info.colorModel).toBe('RGB');
    expect(c.grey.check.errors.join()).toMatch(/RGB sein, ist Graustufen/);
    expect(c.cmyk.check.errors.join()).toMatch(/RGB sein, ist CMYK/);
    expect(c.small.check.errors.join()).toMatch(/2999x2999 px, mindestens 3000x3000/);
    expect(c.wide.check.errors.join()).toMatch(/quadratisch/);
    expect(c.png.info).toMatchObject({ format: 'png', colorModel: 'RGB' });
    expect(c.png.check.errors).toEqual([]);
    expect(c.pngAlpha.check.errors).toEqual([]);
    expect(c.pngAlpha.check.warnings.join()).toMatch(/Alphakanal/);
    expect(c.pngGrey.check.errors.join()).toMatch(/Graustufen/);
    expect(c.pngGrey.check.warnings.join()).toMatch(/16 Bit/);
    expect(c.gif.check.errors.join()).toMatch(/JPEG oder PNG/);
    expect(c.cut.check.errors.join()).toMatch(/SOF/);
  });

  test('Pruefliste nennt jeden Grund, der Knopf bleibt bis zur gueltigen Eingabe gesperrt', async ({ app, page }) => {
    await app.load();
    await openPanel(page);
    expect(await page.evaluate(() => ['generateISRCCode', 'platformAdapters', 'initiateOAuth', 'validateAndUpload'].filter(n => typeof window[n] !== 'undefined'))).toEqual([]);
    await expect(page.locator('#releasePackageBtn')).toBeDisabled();
    let text = await checklist(page);
    for (const re of [/Titel fehlt/, /ISRC fehlt/, /UPC\/EAN fehlt/, /Cover-Bild fehlt/, /Kein Master-Take/]) expect(text).toMatch(re);

    await fillMeta(page, { ...META, isrc: 'CH-JJY-26-0038', upc: '036000291453' });
    await page.setInputFiles('#coverArtInput', await makeCover(page, 2400, 2400));
    await expect(page.locator('#coverArtInfo')).toContainText('2400x2400');
    text = await checklist(page);
    expect(text).toMatch(/ISRC muss 12 Zeichen/);
    expect(text).toMatch(/Pruefziffer falsch: erwartet 2, steht 3/);
    expect(text).toMatch(/2400x2400 px, mindestens 3000x3000/);
    expect(text).not.toMatch(/Titel fehlt/);
    // ISRC wird nicht mehr erfunden: das Feld bleibt, wie eingegeben
    expect(await page.inputValue('#metadataISRC')).toBe('CH-JJY-26-0038');

    await page.fill('#metadataISRC', META.isrc);
    await page.fill('#metadataUPC', META.upc);
    await page.setInputFiles('#coverArtInput', await makeCover(page, 3000, 3000));
    await expect(page.locator('#coverArtInfo')).toContainText('3000x3000');
    text = await checklist(page);
    expect(text).not.toMatch(/ISRC|Pruefziffer|mindestens/);
    expect(text).toMatch(/Kein Master-Take/);
    await expect(page.locator('#releasePackageBtn')).toBeDisabled();

    await page.fill('#metadataSenderDpid', 'DPID123');
    expect(await checklist(page)).toMatch(/DPID ungueltig.*PADPIDA/);
  });
});

test.describe('Release-Paket: ZIP mit ERN 4.3', () => {
  test.skip(!process.env.CI && (!XMLLINT || !PYTHON || !FFMPEG), 'xmllint, python3 oder ffmpeg fehlen (in CI Pflicht)');

  test('Paket enthaelt WAV 24 Bit, Cover, schema-gueltige ERN-XML und Datenblatt mit stimmenden Pruefsummen', async ({ app, page }, testInfo) => {
    const schema = await ernSchema();
    await app.load();
    await recordTake(app, page);
    await openPanel(page);
    await fillMeta(page, META);
    await page.setInputFiles('#coverArtInput', await makeCover(page, 3000, 3000));
    await expect(page.locator('#coverArtInfo')).toContainText('3000x3000');
    await expect(page.locator('#preFlightChecklist')).toContainText('Bereit: ' + META.title);
    await expect(page.locator('#releasePackageBtn')).toBeEnabled();

    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#releasePackageBtn')]);
    expect(dl.suggestedFilename()).toBe('036000291452_CHJJY2600038.zip');
    const zipFile = testInfo.outputPath(dl.suggestedFilename());
    await dl.saveAs(zipFile);
    const dir = testInfo.outputPath('paket');
    const z = unzip(zipFile, dir);
    expect(z.bad).toBeNull();
    expect(z.methods.every(m => m === 0)).toBe(true);
    const root = '036000291452';
    expect(z.names.sort()).toEqual([`${root}/${root}.xml`, `${root}/Datenblatt.txt`, `${root}/resources/${root}_cover.jpg`, `${root}/resources/CHJJY2600038.wav`].sort());

    const xmlFile = path.join(dir, root, `${root}.xml`);
    const v = xmllint(schema, xmlFile);
    expect(v.out).toMatch(/validates/);
    expect(v.ok, v.out).toBe(true);

    // Schema-Pruefung ist echt: dieselbe Datei ohne ISRC und mit falschem Release-Typ faellt durch
    const broken = fs.readFileSync(xmlFile, 'utf8').replace(/<ISRC>[^<]+<\/ISRC>/, '').replace('<ReleaseType>Single</ReleaseType>', '<ReleaseType>Mixtape</ReleaseType>');
    const brokenFile = testInfo.outputPath('kaputt.xml'); fs.writeFileSync(brokenFile, broken);
    expect(xmllint(schema, brokenFile).ok).toBe(false);

    // Inhalt der XML gegen die Dateien im Paket
    const xml = fs.readFileSync(xmlFile, 'utf8');
    const wav = path.join(dir, root, 'resources', 'CHJJY2600038.wav'), jpg = path.join(dir, root, 'resources', `${root}_cover.jpg`);
    const hashes = [...xml.matchAll(/<HashSumValue>([0-9a-f]{64})<\/HashSumValue>/g)].map(m => m[1]);
    expect(hashes).toEqual([sha256(wav), sha256(jpg)]);
    const sizes = [...xml.matchAll(/<FileSize>(\d+)<\/FileSize>/g)].map(m => Number(m[1]));
    expect(sizes).toEqual([fs.statSync(wav).size, fs.statSync(jpg).size]);
    expect(xml).toContain('<URI>resources/CHJJY2600038.wav</URI>');
    expect(xml).toContain(`<URI>resources/${root}_cover.jpg</URI>`);
    expect(xml).toContain('<ICPN>036000291452</ICPN>');
    expect(xml).toContain('<ISRC>CHJJY2600038</ISRC>');
    expect(xml).toContain('<TitleText>Blue Dimension &lt;Nachtfahrt&gt; &amp; Co</TitleText>');
    expect(xml).toContain('<PartyId>PADPIDA2026120301A</PartyId>');
    expect(xml).toContain('<ImageHeight UnitOfMeasure="Pixel">3000</ImageHeight>');
    expect(xml).toContain('<PLineText>2026 Blue Dimension Records</PLineText>');

    // Audio unabhaengig mit ffprobe/ffmpeg
    const p = probe(wav);
    expect(p.audio.codec_name).toBe('pcm_s24le');
    expect(Number(p.audio.sample_rate)).toBe(48000);
    expect(p.audio.channels).toBe(2);
    const dur = Number(p.format.duration);
    expect(xml).toContain(`<Duration>PT0M${dur.toFixed(3)}S</Duration>`);
    const ebu = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', wav, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const summary = ebu.slice(ebu.lastIndexOf('Summary:'));
    const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)[1]), tp = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)[1]);
    const app38 = await page.evaluate(() => ({ lufs: distributionState.lastPackage.lufs, warnings: distributionState.lastPackage.warnings }));
    expect(Math.abs(lufs - app38.lufs), `ffmpeg ${lufs} LUFS, App ${app38.lufs.toFixed(2)} LUFS`).toBeLessThanOrEqual(0.5);
    expect(tp, 'True Peak laut ffmpeg').toBeLessThanOrEqual(-0.9);
    // Der kurze, spitze Test-Take erreicht -14 LUFS nur mit mehr als 12 dB Limiting: dann muss der Hinweis im Paket stehen
    const missed = Math.abs(app38.lufs + 14) > 0.5;
    if (missed) expect(app38.warnings.join('\n')).toMatch(/Ziel -14 LUFS nicht erreicht|verfehlt/);

    const sheet = fs.readFileSync(path.join(dir, root, 'Datenblatt.txt'), 'utf8');
    expect(sheet).toContain('ISRC:                     CH-JJY-26-00038');
    expect(sheet).toContain('UPC-A:                    036000291452');
    expect(sheet).toContain(sha256(wav));
    expect(sheet).toContain(`Integrierte Lautheit:     ${app38.lufs.toFixed(1)} LUFS (Ziel -14.0, ITU-R BS.1770-4)`);
    expect(sheet).toContain('DDEX ERN 4.3 (AVS 12)');
    if (missed) {
      expect(sheet).toMatch(/HINWEISE[\s\S]*Ziel -14 LUFS nicht erreicht/);
      await expect(page.locator('#deliveryQueueDisplay')).toContainText('Hinweis: Ziel -14 LUFS');
    }

    const hist = await page.evaluate(() => distributionState.deliveryHistory.map(d => ({ status: d.status, kind: d.kind, id: d.deliveryId })));
    expect(hist).toEqual([{ status: 'delivered', kind: 'release-package', id: '036000291452_CHJJY2600038.zip' }]);
    await expect(page.locator('#deliveryQueueDisplay')).toContainText('ERN 4.3');
  });

  test('ohne DPID entsteht ein Paket ohne ERN-XML, mit Hinweis; PNG-Cover, EAN-13, 44,1 kHz und -16 LUFS', async ({ app, page }, testInfo) => {
    await app.load();
    await app.initAudio();
    // Der Master-Recorder schliesst seinen (stummen) Take asynchron ab; erst danach den Testtake setzen
    await page.waitForFunction(() => !masterRecorder.recording && !!playbackState.audioBuffer);
    await page.waitForTimeout(500);
    // Dichtes Signal mit 44,1 kHz (Kick, Bass, Hi-Hat), das -16 LUFS ohne Limiter-Deckel erreicht; das Paket muss auf 48 kHz wandeln
    await page.evaluate(() => {
      const fs = 44100, n = fs * 8, b = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: fs });
      for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch);
        for (let i = 0; i < n; i++) { const t = i / fs, bt = t % 0.5;
          d[i] = 0.5 * Math.exp(-bt * 25) * Math.sin(2 * Math.PI * (55 + 120 * Math.exp(-bt * 40)) * bt) + 0.2 * Math.sin(2 * Math.PI * 110 * t)
            + 0.15 * Math.exp(-(t % 0.125) * 60) * Math.sin(2 * Math.PI * 9000 * t + ch); } }
      playbackState.audioBuffer = b;
    });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => playbackState.audioBuffer.sampleRate)).toBe(44100);
    await openPanel(page);
    await fillMeta(page, { ...META, senderDpid: '', recipientDpid: '', recipientName: '', upc: '4006381333931', album: 'Nachtfahrt EP' });
    await page.selectOption('#releaseLoudness', '-16');
    await page.setInputFiles('#coverArtInput', await makeCover(page, 3000, 3000, 'image/png'));
    await expect(page.locator('#preFlightChecklist')).toContainText('keine ERN-XML');
    await expect(page.locator('#releasePackageBtn')).toBeEnabled();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#releasePackageBtn')]);
    const zipFile = testInfo.outputPath(dl.suggestedFilename());
    await dl.saveAs(zipFile);
    const r = await page.evaluate(() => ({ ern: distributionState.lastPackage.ern, files: distributionState.lastPackage.files, target: distributionState.lastPackage.targetLUFS,
      lufs: distributionState.lastPackage.lufs, tp: distributionState.lastPackage.truePeak }));
    expect(r.tp).toBeLessThanOrEqual(-0.99);
    expect(r.ern).toBe(false);
    expect(r.files.sort()).toEqual(['4006381333931/Datenblatt.txt', '4006381333931/resources/4006381333931_cover.png', '4006381333931/resources/CHJJY2600038.wav']);
    expect(r.target).toBe(-16);
    expect(Math.abs(r.lufs + 16)).toBeLessThanOrEqual(0.2);
    if (PYTHON) {
      const z = unzip(zipFile, testInfo.outputPath('paket'));
      expect(z.bad).toBeNull();
      const sheet = fs.readFileSync(testInfo.outputPath('paket', '4006381333931', 'Datenblatt.txt'), 'utf8');
      expect(sheet).toContain('EAN-13:                   4006381333931');
      expect(sheet).toContain('Release-Titel:            Nachtfahrt EP');
      expect(sheet).toMatch(/DDEX ERN: nicht enthalten/);
      expect(sheet).toMatch(/HINWEISE[\s\S]*keine ERN-XML/);
      expect(sheet).toContain('Format:                   WAV PCM 24 Bit, 48000 Hz, 2 Kanaele');
      if (FFMPEG) {
        const p = probe(testInfo.outputPath('paket', '4006381333931', 'resources', 'CHJJY2600038.wav'));
        expect(Number(p.audio.sample_rate)).toBe(48000);
        expect(Math.abs(Number(p.format.duration) - 8)).toBeLessThan(0.01);
      }
    }
  });
});
