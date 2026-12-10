// Sequencer-Timing: Instrumente klingen zur geplanten Audio-Zeit (Lookahead, Swing), Stop verwirft vorausgeplante Steps.
const { test, expect } = require('../helpers');

// Im Browser: Start- und Stop-Aufrufe aller Quellen mitschreiben, Instrument ueber den playSound-Aufruf zuordnen.
const RECORDER = () => {
  const log = { starts: [], stops: [] };
  const origPlay = playSound, origStart = AudioScheduledSourceNode.prototype.start, origStop = AudioScheduledSourceNode.prototype.stop;
  let track = null;
  playSound = (t, ...a) => { track = t; try { return origPlay(t, ...a); } finally { track = null; } };
  AudioScheduledSourceNode.prototype.start = function (when, ...a) {
    if (track) { this.__ba = { track, when: when || 0, ctxNow: audioCtx.currentTime }; log.starts.push(this.__ba); }
    return origStart.call(this, when, ...a);
  };
  AudioScheduledSourceNode.prototype.stop = function (...a) {
    if (this.__ba) log.stops.push({ v: this.__ba, when: a.length ? a[0] : null, ctxNow: audioCtx.currentTime });
    return origStop.apply(this, a);
  };
  log.restore = () => { playSound = origPlay; AudioScheduledSourceNode.prototype.start = origStart; AudioScheduledSourceNode.prototype.stop = origStop; };
  return log;
};

test.describe('Sequencer-Timing', () => {
  test('Instrumente starten zur geplanten Zeit: exakter Step-Abstand, Beat-Zeit der Visuals gleich Startzeit', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    const r = await page.evaluate(async rec => {
      const log = (0, eval)('(' + rec + ')')();
      const keep = visualsState.node, beats = [];
      visualsState.node = { port: { postMessage: m => { if (m.beats) beats.push(...m.beats.map(b => b.time)); } } };
      clearGrid(); setSwing(0);
      for (let s = 0; s < STEPS; s += 4) grid.kick[s].active = true;
      try { togglePlay(); await new Promise(res => setTimeout(res, 2800)); togglePlay(); }
      finally { log.restore(); visualsState.node = keep; }
      // je Kick eine Startzeit (Oszillator und ggf. Rauschschicht starten gleichzeitig)
      const byWhen = new Map();
      for (const x of log.starts) if (x.track === 'kick' && !byWhen.has(x.when)) byWhen.set(x.when, x.when - x.ctxNow);
      const kicks = [...byWhen.keys()].sort((a, b) => a - b);
      return { sd: 60 / bpm / 4, kicks, lead: kicks.map(k => byWhen.get(k)), beats };
    }, RECORDER.toString());
    expect(r.kicks.length).toBeGreaterThan(5);
    // Abstand exakt vier Steps (Audio-Uhr), unabhaengig davon, wann der Haupt-Thread plant
    r.kicks.slice(1).forEach((t, i) => expect(Math.abs(t - r.kicks[i] - 4 * r.sd), `Abstand ${i}`).toBeLessThan(1e-6));
    // geplant mit Vorlauf (Lookahead), nicht erst beim Aufruf
    expect(r.lead.slice(1).some(l => l > 0.005)).toBe(true);
    // Visuals: jeder Beat-Tick traegt genau die Startzeit des Kicks (erster Step darf eine Render-Periode abweichen)
    expect(r.beats.length).toBe(r.kicks.length);
    r.beats.forEach((b, i) => expect(Math.abs(b - r.kicks[i]), `Beat ${i}`).toBeLessThan(i === 0 ? 0.003 : 1e-9));
  });

  test('Start mit belastetem Haupt-Thread: erster Step klingt trotzdem zur geplanten Zeit', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    const r = await page.evaluate(async rec => {
      const log = (0, eval)('(' + rec + ')')();
      // togglePlay ruft renderTrackMuteButtons zwischen dem Setzen von nextStepTime und dem ersten Planen auf:
      // 20 ms Rechenlast dort lassen die Audio-Uhr sicher ueber mehrere Render-Bloecke weiterlaufen
      const orig = renderTrackMuteButtons;
      renderTrackMuteButtons = (...a) => { const t0 = performance.now(); while (performance.now() - t0 < 20) {} return orig(...a); };
      clearGrid(); setSwing(0);
      for (let s = 0; s < STEPS; s += 4) grid.kick[s].active = true;
      try { togglePlay(); await new Promise(res => setTimeout(res, 1500)); togglePlay(); }
      finally { log.restore(); renderTrackMuteButtons = orig; }
      const byWhen = new Map();
      for (const x of log.starts) if (x.track === 'kick' && !byWhen.has(x.when)) byWhen.set(x.when, x.when - x.ctxNow);
      const kicks = [...byWhen.keys()].sort((a, b) => a - b);
      return { sd: 60 / bpm / 4, kicks, firstLead: byWhen.get(kicks[0]) };
    }, RECORDER.toString());
    expect(r.kicks.length).toBeGreaterThan(3);
    // ohne Startvorlauf klemmt playSound den ersten Kick auf die Audio-Uhr: Abstand 0 weicht um Render-Bloecke ab
    r.kicks.slice(1).forEach((t, i) => expect(Math.abs(t - r.kicks[i] - 4 * r.sd), `Abstand ${i}`).toBeLessThan(1e-6));
    expect(r.firstLead, 'erster Kick mit Vorlauf geplant').toBeGreaterThan(0);
  });

  test('Swing verschiebt die ungeraden Steps hoerbar', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    const r = await page.evaluate(async rec => {
      const log = (0, eval)('(' + rec + ')')();
      clearGrid(); setSwing(50);
      for (let s = 0; s < STEPS; s++) grid.hihat[s].active = true;
      try { togglePlay(); await new Promise(res => setTimeout(res, 1200)); togglePlay(); }
      finally { log.restore(); setSwing(0); }
      // je Stimme starten Oszillator und Rauschen gleichzeitig: eine Startzeit je Step
      const times = [...new Set(log.starts.filter(x => x.track === 'hihat').map(x => x.when))].sort((a, b) => a - b);
      return { sd: 60 / bpm / 4, times };
    }, RECORDER.toString());
    expect(r.times.length).toBeGreaterThan(6);
    // Swing 50 %: ungerader Step um 0,125 Step spaeter, also Abstaende abwechselnd 1,125 (gerade -> ungerade)
    // und 0,875 Steps; der erste Abstand bleibt aussen vor (erster Step startet frueh genug evtl. erst beim Aufruf)
    const gaps = r.times.slice(1).map((t, i) => (t - r.times[i]) / r.sd);
    gaps.forEach((g, k) => { if (k > 0) expect(Math.abs(g - (k % 2 === 0 ? 1.125 : 0.875)), `Abstand ${k}: ${g}`).toBeLessThan(1e-6); });
  });

  test('geplanter Start ohne Klick: Hi-Hat hat unter 150 Hz so wenig Energie wie beim sofortigen Start', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    // Oszillator der Hi-Hat einzeln (ohne Rauschschicht) ueber den Master-Recorder aufnehmen, Spitze unter 150 Hz messen
    const r = await page.evaluate(async () => {
      const sr = audioCtx.sampleRate, orig = getInstrumentParams;
      const lowPeak = buf => { const d = buf.getChannelData(0), a = Math.exp(-2 * Math.PI * 150 / sr); let y = 0, pk = 0;
        for (let i = 0; i < d.length; i++) { y = (1 - a) * d[i] + a * y; pk = Math.max(pk, Math.abs(y)); } return pk; };
      const take = async scheduled => {
        startMasterRecording(); await new Promise(res => setTimeout(res, 200));
        for (let k = 0; k < 4; k++) { playSound('hihat', 1, 0, scheduled ? audioCtx.currentTime + 0.1 : undefined); await new Promise(res => setTimeout(res, 250)); }
        await new Promise(res => setTimeout(res, 300));
        return lowPeak(await stopMasterRecording());
      };
      getInstrumentParams = t => ({ ...orig(t), noise: false });
      try { return { now: await take(false), scheduled: await take(true) }; } finally { getInstrumentParams = orig; }
    });
    expect(r.now).toBeLessThan(0.01);
    expect(r.scheduled).toBeLessThan(0.01); // ohne Grundwert: rund 0,08 (erster Render-Block mit 440 Hz)
  });

  test('wiederverwendeter Pool-Knoten: die vorige Stimme klingt bis zum geplanten Start der naechsten normal aus', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    const r = await page.evaluate(async () => {
      const sr = audioCtx.sampleRate;
      startMasterRecording(); await new Promise(res => setTimeout(res, 200));
      // Stimme A sofort, Stimme B 0,1 s spaeter auf denselben Pool-Knoten (Zaehler zurueckgesetzt)
      const idx = voicePool.activeVoices;
      playSound('kick', 1, 0);
      voicePool.activeVoices = idx;
      playSound('kick', 1, 0, audioCtx.currentTime + 0.1);
      await new Promise(res => setTimeout(res, 600));
      const d = (await stopMasterRecording()).getChannelData(0);
      let first = 0; while (first < d.length && Math.abs(d[first]) < 0.02) first++;
      const rms = (a, b) => { let q = 0; const i0 = first + Math.round(a * sr), i1 = first + Math.round(b * sr); for (let i = i0; i < i1; i++) q += d[i] * d[i]; return Math.sqrt(q / (i1 - i0)); };
      return { head: rms(0, 0.02), tail: rms(0.07, 0.09) };
    });
    expect(r.head).toBeGreaterThan(0.05);
    // abgeklungen statt auf dem Startwert gehalten (mit cancelScheduledValues: tail etwa so laut wie head)
    expect(r.tail / r.head).toBeLessThan(0.2);
  });

  test('Stop verwirft vorausgeplante, noch nicht erklungene Steps; Vorhoeren klingt sofort', async ({ app, page }) => {
    await app.load();
    await app.initAudio();
    const r = await page.evaluate(async rec => {
      const log = (0, eval)('(' + rec + ')')();
      const keep = { ...schedulingState };
      // langer Vorlauf, damit beim Stop sicher Steps in der Zukunft liegen
      Object.assign(schedulingState, { minLookahead: 0.3, preferredLookahead: 0.3, maxLookahead: 0.3 });
      clearGrid(); setSwing(0);
      for (let s = 0; s < STEPS; s++) grid.hihat[s].active = true;
      let stopAt = 0;
      try {
        togglePlay(); await new Promise(res => setTimeout(res, 700));
        stopAt = audioCtx.currentTime; togglePlay();
        // Vorhoeren beim Setzen eines Steps (ohne Zeitangabe): sofort
        playSound('kick', 1, 0);
      } finally { log.restore(); Object.assign(schedulingState, keep); }
      const future = log.starts.filter(x => x.track === 'hihat' && x.when > stopAt + 0.01);
      const cancelled = future.filter(v => log.stops.some(s => s.v === v && (s.when === null || s.when <= s.ctxNow + 1e-9)));
      const preview = log.starts.filter(x => x.track === 'kick');
      return { future: future.length, cancelled: cancelled.length, pending: pendingVoices.length,
        // sofort = nicht in die Zukunft geplant; faellt zwischen playSound und start() eine Render-Grenze,
        // liegt when einen Block in der Vergangenheit und klingt trotzdem sofort
        preview: preview.length > 0 && preview.every(x => x.when <= x.ctxNow + 1e-9) };
    }, RECORDER.toString());
    expect(r.future).toBeGreaterThan(0);
    expect(r.cancelled).toBe(r.future);
    expect(r.pending).toBe(0);
    expect(r.preview).toBe(true);
  });
});
