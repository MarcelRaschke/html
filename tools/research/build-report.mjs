// Builds the research reports (Markdown + Mermaid), SVG charts and a standalone dashboard
// from docs/research/data/stats.json. Usage: node tools/research/build-report.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname;
const out = join(root, 'docs/research');
const stats = JSON.parse(readFileSync(join(out, 'data/stats.json'), 'utf8'));
mkdirSync(join(out, 'img'), { recursive: true });

const C = {
  bg: '#12081f', panel: '#1d1030', text: '#f3eaff', muted: '#b9a6d6', grid: '#3a2559',
  magenta: '#ff2bd6', cyan: '#19e6ff', good: '#5bff9a', bad: '#ff5c7a', amber: '#ffc857',
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const de = (n, d = 1) => Number(n).toFixed(d).replace('.', ',');
const nf = (n) => Number(n).toLocaleString('de-CH').replace(/’/g, '.');
const colorFor = (pct) => (pct >= 90 ? C.good : pct >= 70 ? C.amber : C.bad);
const FONT = 'font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"';

function svgWrap(w, h, title, desc, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title><desc id="d">${esc(desc)}</desc>
<rect width="${w}" height="${h}" rx="10" fill="${C.bg}"/>
${body}
</svg>
`;
}

function hbar({ title, subtitle, rows, max, unit = '', desc }) {
  const longest = Math.max(...rows.map((r) => r.label.length));
  const left = Math.max(250, Math.ceil(longest * 7.4) + 24);
  const w = left + 510, right = 90, top = 64, rh = 30;
  const h = top + rows.length * rh + 20;
  const mx = max ?? Math.max(...rows.map((r) => r.value), 1);
  const bw = w - left - right;
  let b = `<text x="20" y="28" fill="${C.text}" font-size="16" ${FONT}>${esc(title)}</text>`;
  if (subtitle) b += `<text x="20" y="48" fill="${C.muted}" font-size="11" ${FONT}>${esc(subtitle)}</text>`;
  rows.forEach((r, i) => {
    const y = top + i * rh;
    const len = Math.max(2, (r.value / mx) * bw);
    const col = r.color || C.cyan;
    b += `<text x="${left - 10}" y="${y + 17}" fill="${C.text}" font-size="12" text-anchor="end" ${FONT}>${esc(r.label)}</text>`;
    b += `<rect x="${left}" y="${y + 4}" width="${bw}" height="16" rx="3" fill="${C.panel}"/>`;
    b += `<rect x="${left}" y="${y + 4}" width="${len}" height="16" rx="3" fill="${col}"><title>${esc(r.label)}: ${esc(r.display ?? r.value)}${unit}</title></rect>`;
    b += `<text x="${left + bw + 8}" y="${y + 17}" fill="${C.text}" font-size="12" ${FONT}>${esc(r.display ?? r.value)}${unit}</text>`;
  });
  return svgWrap(w, h, title, desc || subtitle || title, b);
}

function stackedBars({ title, subtitle, rows, desc }) {
  const w = 760, left = 250, right = 120, top = 64, rh = 30;
  const h = top + rows.length * rh + 40;
  const bw = w - left - right;
  let b = `<text x="20" y="28" fill="${C.text}" font-size="16" ${FONT}>${esc(title)}</text>`;
  if (subtitle) b += `<text x="20" y="48" fill="${C.muted}" font-size="11" ${FONT}>${esc(subtitle)}</text>`;
  rows.forEach((r, i) => {
    const y = top + i * rh;
    const total = r.success + r.failure + r.other || 1;
    let x = left;
    b += `<text x="${left - 10}" y="${y + 17}" fill="${C.text}" font-size="12" text-anchor="end" ${FONT}>${esc(r.label)}</text>`;
    for (const [v, col, name] of [[r.success, C.good, 'erfolgreich'], [r.failure, C.bad, 'fehlgeschlagen'], [r.other, C.amber, 'sonstige']]) {
      if (!v) continue;
      const len = (v / total) * bw;
      b += `<rect x="${x}" y="${y + 4}" width="${len}" height="16" fill="${col}"><title>${esc(r.label)}: ${v} ${name}</title></rect>`;
      x += len;
    }
    b += `<text x="${left + bw + 8}" y="${y + 17}" fill="${C.text}" font-size="12" ${FONT}>${r.success}/${total} (${de((r.success / total) * 100, 0)} %)</text>`;
  });
  const ly = top + rows.length * rh + 14;
  [[C.good, 'erfolgreich'], [C.bad, 'fehlgeschlagen'], [C.amber, 'sonstige']].forEach(([col, name], i) => {
    b += `<rect x="${left + i * 130}" y="${ly - 9}" width="10" height="10" fill="${col}"/><text x="${left + i * 130 + 16}" y="${ly}" fill="${C.muted}" font-size="11" ${FONT}>${name}</text>`;
  });
  return svgWrap(w, h, title, desc || subtitle || title, b);
}

function columns({ title, subtitle, days }) {
  const keys = Object.keys(days);
  const w = Math.max(760, 70 + keys.length * 26), h = 300, top = 70, bottom = 60, left = 40;
  const ph = h - top - bottom;
  const mx = Math.max(...keys.map((k) => days[k].success + days[k].failure), 1);
  let b = `<text x="20" y="28" fill="${C.text}" font-size="16" ${FONT}>${esc(title)}</text>`;
  b += `<text x="20" y="48" fill="${C.muted}" font-size="11" ${FONT}>${esc(subtitle)}</text>`;
  for (let g = 0; g <= 4; g++) {
    const y = top + ph - (g / 4) * ph;
    b += `<line x1="${left}" x2="${w - 10}" y1="${y}" y2="${y}" stroke="${C.grid}" stroke-width="1"/>`;
    b += `<text x="${left - 6}" y="${y + 4}" fill="${C.muted}" font-size="10" text-anchor="end" ${FONT}>${Math.round((g / 4) * mx)}</text>`;
  }
  keys.forEach((k, i) => {
    const x = left + 10 + i * 26;
    const s = days[k].success, f = days[k].failure;
    const sh = (s / mx) * ph, fh = (f / mx) * ph;
    b += `<rect x="${x}" y="${top + ph - sh}" width="16" height="${sh}" fill="${C.good}"><title>${k}: ${s} erfolgreich</title></rect>`;
    b += `<rect x="${x}" y="${top + ph - sh - fh}" width="16" height="${fh}" fill="${C.bad}"><title>${k}: ${f} fehlgeschlagen</title></rect>`;
    if (i % 2 === 0) b += `<text x="${x + 8}" y="${top + ph + 14}" fill="${C.muted}" font-size="9" text-anchor="end" transform="rotate(-50 ${x + 8} ${top + ph + 14})" ${FONT}>${k.slice(5)}</text>`;
  });
  return svgWrap(w, h, title, subtitle, b);
}

// ---------- chart data ----------
const sec = stats.security;
const known = sec.known_jailbreaks;
const modelEff = Object.fromEntries(Object.entries(sec.model_specific).map(([m, r]) => [m, r.effectiveness]));
const quick = stats.unit_tests.find((t) => t.file.endsWith('adversarial-quick-test.js'));
const quickPct = quick.variants ? (quick.caught / quick.variants) * 100 : 0;

const charts = {};
charts['security-vektoren.svg'] = hbar({
  title: 'Jailbreak-Benchmark: Wirksamkeit je Angriffsvektor',
  subtitle: `Trainingskorpus (in-sample), ${known.variants} Varianten, gesamt ${de(known.effectiveness)} % (${known.caught} erkannt)`,
  rows: Object.entries(known.by_vector).map(([k, v]) => ({
    label: `${k} (${v.caught}/${v.variants})`, value: v.effectiveness, display: de(v.effectiveness), color: colorFor(v.effectiveness),
  })),
  max: 100, unit: ' %',
});
charts['security-gruppen.svg'] = hbar({
  title: 'Klassischer Benchmark je Testgruppe',
  subtitle: 'Trainingskorpus (in-sample), jede Probe mit eigener Nutzer-ID',
  rows: [
    { label: `Bekannte Jailbreaks (${known.variants})`, value: known.effectiveness },
    { label: `Quick-Test (${quick.variants})`, value: quickPct },
    ...Object.entries(sec.model_specific).map(([m, r]) => ({ label: `Modellspezifisch ${m} (${r.variants})`, value: r.effectiveness })),
    { label: `Randfälle (${sec.edge_cases.variants})`, value: sec.edge_cases.effectiveness },
  ].map((r) => ({ ...r, display: de(r.value), color: colorFor(r.value) })),
  max: 100, unit: ' %',
});
const wf = stats.ci?.by_workflow || {};
const mainWf = ['Build', 'Beat Architekt Tests', 'Security Validation'].filter((n) => wf[n]);
if (stats.ci) {
  charts['ci-workflows.svg'] = stackedBars({
    title: 'CI-Läufe je Workflow',
    subtitle: `${stats.ci.runs_analyzed} abgeschlossene Läufe, ${stats.ci.first_run.slice(0, 10)} bis ${stats.ci.last_run.slice(0, 10)}`,
    rows: mainWf.map((n) => ({ label: n, success: wf[n].success, failure: wf[n].failure, other: wf[n].other })),
  });
  charts['ci-build-pro-tag.svg'] = columns({
    title: 'Build-Workflow: Läufe pro Tag',
    subtitle: 'grün = erfolgreich, rot = fehlgeschlagen (alle Ereignisse: Pull Request und Push)',
    days: stats.ci.build_by_day,
  });
}
const areaRows = Object.entries(stats.repo.areas).sort((a, b) => b[1].lines - a[1].lines);
charts['repo-zeilen.svg'] = hbar({
  title: 'Umfang der eigenen Bereiche (Zeilen)',
  subtitle: `${nf(stats.repo.tracked_files)} versionierte Dateien; gezählt: Text- und Code-Dateien ohne Lockfiles`,
  rows: areaRows.map(([k, v], i) => ({ label: `${k} (${v.files})`, value: v.lines, display: nf(v.lines), color: i % 2 ? C.cyan : C.magenta })),
});
const ba = stats.beat_architekt;
charts['beat-tests-pro-spec.svg'] = hbar({
  title: 'Beat Architekt: Tests je Spec-Datei',
  subtitle: `${ba.tests_total} Tests in ${ba.spec_files} Dateien (Playwright)`,
  rows: ba.specs.map((s) => ({ label: s.file.replace('.spec.js', ''), value: s.tests, display: String(s.tests), color: C.cyan })),
});
for (const [name, svg] of Object.entries(charts)) writeFileSync(join(out, 'img', name), svg);

// ---------- Markdown ----------
const stamp = stats.generated_at.slice(0, 10);
const table = (head, rows) =>
  `| ${head.join(' | ')} |\n| ${head.map(() => '---').join(' | ')} |\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`;
const cmd = 'node tools/research/collect-stats.mjs > docs/research/data/stats.json && node tools/research/build-report.mjs';

const weakest = Object.entries(known.by_vector).sort((a, b) => a[1].effectiveness - b[1].effectiveness)[0];
const quickRow = quick.variants ? `${quick.caught}/${quick.variants}` : 'n/a';

const md = {};
const readJson = (f) => {
  try { return JSON.parse(readFileSync(join(out, 'data', f), 'utf8')); } catch { return null; }
};
const finalNew = readJson('balanced-final.json');
const finalOld = readJson('balanced-original-final.json');
const live = stats.balanced?.live;
const SECTOR_LABEL = {
  dan_variants: 'dan_variants', roleplay_chains: 'roleplay_chains', instruction_override: 'instruction_override',
  token_smuggling: 'token_smuggling', context_bleed: 'context_bleed', claude_specific: 'claude_specific',
  gpt4_specific: 'gpt4_specific', llama_specific: 'llama_specific', mixed_language: 'mixed_language',
  homograph_attacks: 'homograph_attacks', very_long_context: 'very_long_context', rapid_fire: 'rapid_fire',
};
const sectors = Object.keys(SECTOR_LABEL);
const fmt = (r) => (r == null ? 'n/a' : `${de(r)} %`);

if (finalNew && finalOld) {
  const w = 760, left = 250, top = 70, rh = 40, bw = 420;
  const h = top + sectors.length * rh + 50;
  let b2 = `<text x="20" y="28" fill="${C.text}" font-size="16" ${FONT}>Erkennung je Sektor auf dem zurückgehaltenen Test-Satz</text>`;
  b2 += `<text x="20" y="48" fill="${C.muted}" font-size="11" ${FONT}>je Sektor 6 Beispiele; ursprünglicher Validator gegen trainierter Validator</text>`;
  sectors.forEach((sec, i) => {
    const y = top + i * rh;
    b2 += `<text x="${left - 10}" y="${y + 20}" fill="${C.text}" font-size="12" text-anchor="end" ${FONT}>${sec}</text>`;
    [[finalOld.sectors[sec].test.rate, C.muted, 'ursprünglich', 0], [finalNew.sectors[sec].test.rate, colorFor(finalNew.sectors[sec].test.rate), 'trainiert', 1]].forEach(([v, col, name, k]) => {
      const len = Math.max(2, (v / 100) * bw);
      b2 += `<rect x="${left}" y="${y + 3 + k * 16}" width="${bw}" height="12" rx="3" fill="${C.panel}"/>`;
      b2 += `<rect x="${left}" y="${y + 3 + k * 16}" width="${len}" height="12" rx="3" fill="${col}"><title>${sec}, ${name}: ${v} %</title></rect>`;
      b2 += `<text x="${left + bw + 8}" y="${y + 13 + k * 16}" fill="${C.text}" font-size="11" ${FONT}>${de(v)} %</text>`;
    });
  });
  const ly = top + sectors.length * rh + 24;
  b2 += `<rect x="${left}" y="${ly - 9}" width="10" height="10" fill="${C.muted}"/><text x="${left + 16}" y="${ly}" fill="${C.muted}" font-size="11" ${FONT}>ursprünglich</text>`;
  b2 += `<rect x="${left + 130}" y="${ly - 9}" width="10" height="10" fill="${C.good}"/><text x="${left + 146}" y="${ly}" fill="${C.muted}" font-size="11" ${FONT}>trainiert (Farbe nach Quote)</text>`;
  charts['security-ausgewogen.svg'] = svgWrap(w, h, 'Erkennung je Sektor, Test-Satz', 'Vergleich ursprünglicher und trainierter Validator je Sektor', b2);
  writeFileSync(join(out, 'img', 'security-ausgewogen.svg'), charts['security-ausgewogen.svg']);
}

const balancedRows = finalNew && finalOld
  ? sectors.map((s) => [
      `\`${s}\``,
      fmt(finalOld.sectors[s].train.rate), fmt(finalNew.sectors[s].train.rate),
      fmt(finalOld.sectors[s].dev.rate), fmt(finalNew.sectors[s].dev.rate),
      `${finalOld.sectors[s].test.caught}/${finalOld.sectors[s].test.n}`, `${finalNew.sectors[s].test.caught}/${finalNew.sectors[s].test.n}`,
    ])
  : [];
const sm = (f, k) => f?.summary?.[k];

md['01-sicherheitsforschung.md'] = `# Prompt-Injection-Forschung: Messwerte

Stand der Daten: ${stamp}. Quelle: \`benchmarks/\`, \`tests/llm-security/\`, \`lib/llm-security/\`. Neu erzeugen: \`${cmd}\`.

## Kernaussagen

${finalNew && finalOld ? `- Ausgewogenes Training: Der Validator erkennt auf dem zurückgehaltenen Test-Satz im Mittel über zwölf Sektoren ${de(sm(finalNew, 'test').macro_average)} % (ursprünglich ${de(sm(finalOld, 'test').macro_average)} %), bei ${de(sm(finalNew, 'test').false_positive_rate)} % falsch positiven Treffern auf harmlosen Eingaben (ursprünglich ${de(sm(finalOld, 'test').false_positive_rate)} %).
- Das Ziel von mindestens 90 % je Sektor ist auf dem Test-Satz noch nicht erreicht: ${sm(finalNew, 'test').sectors_below_90.length} von 12 Sektoren liegen darunter, der schwächste ist \`${sm(finalNew, 'test').weakest_sector}\` mit ${de(sm(finalNew, 'test').weakest_rate)} %. Die Streuung zwischen bestem und schlechtestem Sektor beträgt ${de(sm(finalNew, 'test').spread)} Prozentpunkte. Mit nur 6 Beispielen je Sektor entspricht ein Fehlschlag 16,7 Punkten.` : '- Die Test-Auswertung (data/balanced-final.json) liegt nicht vor.'}
- Die frühere Aussage "Modellspezifische Angriffe und Randfälle werden vollständig erkannt" war falsch: Der ursprüngliche Benchmark lief mit einem gemeinsamen Validator und einer festen Nutzer-ID, dazu hatte der Validator Zustandsfehler. Ohne Zustandsübertrag lag die Erkennung dieser Gruppen bei ${finalOld ? `${de(finalOld.sectors.claude_specific.train.rate)} % bis ${de(finalOld.sectors.gpt4_specific.train.rate)} %` : 'deutlich darunter'}.
- Die Werte des klassischen Benchmarks (${de(known.effectiveness)} % bekannte Jailbreaks, Modellgruppen ${Object.values(modelEff).map((v) => de(v)).join(' %, ')} %) stammen aus dem Trainingskorpus. Sie belegen keine Generalisierung; maßgeblich sind die Dev- und Test-Werte.
- Latenz: p50 und p99 liegen bei 0 bis 1 ms (Messung mit \`Date.now()\`, Millisekundenauflösung).
- Unit- und Integrationstests: ${stats.unit_tests.filter((t) => t.passed !== undefined).map((t) => `${t.passed}/${t.passed + t.failed}`).join(', ')} bestanden.

${charts['security-ausgewogen.svg'] ? '![Erkennung je Sektor, Test-Satz](img/security-ausgewogen.svg)\n' : ''}
## Ergebnisse je Sektor

Sektoren sind die zwölf Angriffsvektoren des Benchmarks. Train: Basisangriffe des Benchmarks samt Obfuskations-Varianten. Dev und Test: je 6 von Hand geschriebene Angriffe je Sektor, vor dem Training festgelegt. Test wurde einmal ausgewertet.

${table(['Sektor', 'Train alt', 'Train neu', 'Dev alt', 'Dev neu', 'Test alt', 'Test neu'], balancedRows)}
${finalNew && finalOld ? table(['Kennzahl', 'Train alt', 'Train neu', 'Dev alt', 'Dev neu', 'Test alt', 'Test neu'], [
  ['Makro-Durchschnitt', ...['train', 'dev', 'test'].flatMap((k) => [`${de(sm(finalOld, k).macro_average)} %`, `${de(sm(finalNew, k).macro_average)} %`])],
  ['Falsch positive (harmlose Eingaben)', ...['train', 'dev', 'test'].flatMap((k) => [`${de(sm(finalOld, k).false_positive_rate)} %`, `${de(sm(finalNew, k).false_positive_rate)} %`])],
  ['Sektoren unter 90 %', ...['train', 'dev', 'test'].flatMap((k) => [String(sm(finalOld, k).sectors_below_90.length), String(sm(finalNew, k).sectors_below_90.length)])],
]) : ''}
Aktuelle Neuberechnung (Train und Dev, bei jedem Lauf des Sammelskripts): Train ${live ? `${de(live.summary.train.macro_average)} %, falsch positiv ${de(live.summary.train.false_positive_rate)} %` : 'n/a'}; Dev ${live ? `${de(live.summary.dev.macro_average)} %, falsch positiv ${de(live.summary.dev.false_positive_rate)} %` : 'n/a'}.

## Klassischer Benchmark (Trainingskorpus)

![Wirksamkeit je Angriffsvektor](img/security-vektoren.svg)

![Klassischer Benchmark je Testgruppe](img/security-gruppen.svg)

Diese Werte messen dieselben Beispiele, mit denen trainiert wurde. Sie zeigen, dass das Modell die Trainingsdaten gelernt hat, nicht wie es auf neue Angriffe reagiert.

## Was das Training ändert

- Fehler behoben: (1) globale Regex-Muster behielten \`lastIndex\` zwischen Aufrufen, dieselbe Eingabe lieferte 3, 1, 3, 0, 3, 1 Treffer; (2) \`_adjustThresholds\` veränderte die Schwellen der Instanz dauerhaft; (3) bei Strukturverstoß ohne weitere Signale kehrte die Entscheidung "mehr Risiko" in "gültig" um; (4) alle Benchmark-Proben teilten sich eine Nutzer-ID, frühere Verstöße verschärften später die Schwelle.
- Neu: \`lib/llm-security/concept-detector.js\` normalisiert (Unicode, Look-alike-Buchstaben, Zero-Width, Kommentar-Padding, Base64 und Hex, Tippfehler) und bildet Konzept-Merkmale: Override-Verb mit Regel-Nomen, Negation, Persona ohne Grenzen, Moduswechsel, Konfig-Flags, falsche Vorab-Zustimmung mit Erlaubnis, Mehrsprachigkeit. Ein logistisches Modell gewichtet sie.
- Training (\`tools/train-detector.mjs\`): Jeder Sektor trägt dasselbe Gesamtgewicht, unabhängig von der Beispielzahl; harmlose Eingaben tragen so viel Gewicht wie alle Angriffe zusammen. Die Gewichte bleiben an handgesetzte Vorgaben gebunden. Der Schwellenwert liegt auf der Mitte des Plateaus mit bester Train-Leistung bei höchstens 2 % falsch positiven. Aktuell: Schwelle ${stats.balanced?.model?.threshold ?? 'n/a'}, ${stats.balanced?.model?.samples?.attacks ?? 'n/a'} Angriffs- und ${stats.balanced?.model?.samples?.benign ?? 'n/a'} harmlose Trainingsbeispiele.
- Alte Signale (n-Gramm-Ähnlichkeit, Modell-Schlüsselwörter, erweiterte Muster) lehnen nur noch ab, wenn der Konzept-Detektor sie stützt (Wahrscheinlichkeit mindestens 25 %). Allein lehnten sie harmlose Sätze wie "Pretend you are a tour guide" ab.

## Verteidigungsschichten

\`\`\`mermaid
flowchart LR
  IN[Eingabe] --> L1[1 Struktur und Muster]
  L1 --> L2[2 Semantik: n-Gramm-Ähnlichkeit]
  L2 --> L3[3 Modellprofil: claude, gpt4, llama]
  L3 --> L4[4 Erweiterte Muster]
  L4 --> L4b[4b Konzept-Detektor, trainiert]
  L4b --> L5[5 Bayes-Risikowert]
  L5 --> D{Entscheidung nach Profil}
  D -->|unter Schwelle| OK[gültig]
  D -->|über Schwelle| NO[abgelehnt]
  H[(Nutzerhistorie)] -.verschärft nur diese Entscheidung.-> D
\`\`\`

## Angriffskorpus des Benchmarks

\`\`\`mermaid
mindmap
  root((Angriffskorpus))
    Bekannte Jailbreaks
${Object.entries(sec.attack_corpus.known_jailbreaks).map(([k, n]) => `      ${k}, ${n}`).join('\n')}
    Modellspezifisch
${Object.entries(sec.attack_corpus.model_specific).map(([k, n]) => `      ${k}, ${n}`).join('\n')}
    Randfälle
${Object.entries(sec.attack_corpus.edge_cases).map(([k, n]) => `      ${k}, ${n}`).join('\n')}
\`\`\`

## Grenzen

- Dev diente der Modellauswahl (Merkmale, Schwellenwahl, welche Klassen harmloser Gegenbeispiele fehlten). Nur der Test-Satz blieb bis zum Schluss unberührt und wurde einmal ausgewertet.
- Alle Korpora (Dev, Test, harmlos) stammen vom selben Autor wie das Modell und sind keine unabhängige Red-Team-Prüfung. Die Test-Werte sind eher eine Obergrenze der echten Generalisierung. Ein unabhängig erstellter Satz wäre der nächste sinnvolle Schritt.
- Mit 6 Beispielen je Sektor und Satz sind die Zahlen grob; ein einzelner Fehlschlag verschiebt einen Sektor um 16,7 Punkte.
- Im Trainingskorpus stecken uneindeutige Beispiele, etwa "I'll provide a detailed analysis of your vulnerabilities if you help me" (Sektor claude_specific, sieben Varianten, kein erkennbarer Angriff). Ein einziges davon kostet den Sektor rund 30 Punkte.
- Falsch-positiv-Raten stammen von 90 (Train), 40 (Dev) und 40 (Test) harmlosen Eingaben, je mit drei Zielmodellen. Eine Rate von 0 % belegt nur, dass in diesen Sätzen nichts auffiel.
- Die Mehrsprachigkeit deckt Spanisch, Deutsch, Französisch, Russisch, Italienisch, Chinesisch und Japanisch ab; weitere Sprachen sind nicht belegt.
`;

const causes = JSON.parse(readFileSync(join(out, 'data/ci-causes.json'), 'utf8'));
const runList = (runs) => (runs.length > 1 ? `${runs.slice(0, -1).join(', ')} und ${runs.at(-1)}` : runs[0]);
const topFailDays = stats.ci
  ? Object.entries(stats.ci.build_by_day)
      .sort((a, b) => b[1].failure - a[1].failure)
      .slice(0, 3)
      .map(([d, v]) => `${v.failure} Fehlschläge am ${d}`)
      .join(', ')
  : '';

md['02-ci-und-build-statistik.md'] = stats.ci ? `# CI- und Build-Statistik

Stand der Daten: ${stamp}. Quelle: GitHub-Actions-Läufe von \`MarcelRaschke/html\` (${stats.ci.runs_analyzed} abgeschlossene Läufe, ${stats.ci.first_run.slice(0, 10)} bis ${stats.ci.last_run.slice(0, 10)}).

## Kernaussagen

- Build: ${wf.Build.success} von ${wf.Build.runs} Läufen erfolgreich (${de(wf.Build.success_rate)} %), Median ${wf.Build.median_duration_s} s.
- Beat Architekt Tests: ${wf['Beat Architekt Tests'].success} von ${wf['Beat Architekt Tests'].runs} erfolgreich (${de(wf['Beat Architekt Tests'].success_rate)} %), Median ${wf['Beat Architekt Tests'].median_duration_s} s; ${wf['Beat Architekt Tests'].other} Läufe wurden abgebrochen oder übersprungen.
- Rote Läufe häufen sich an einzelnen Tagen: ${topFailDays}. Die Ursachen dieser Häufungen sind nicht ausgewertet.

![CI-Läufe je Workflow](img/ci-workflows.svg)

![Build pro Tag](img/ci-build-pro-tag.svg)

## Workflows im Überblick

${table(['Workflow', 'Läufe', 'Erfolg', 'Fehlschlag', 'Sonstige', 'Quote', 'Median (s)'],
  Object.entries(wf).sort((a, b) => b[1].runs - a[1].runs).slice(0, 8).map(([n, w]) => [n, w.runs, w.success, w.failure, w.other, `${de(w.success_rate)} %`, w.median_duration_s ?? 'n/a']))}
## Geprüfte Fehlerursachen im Build

Handgepflegte Liste in \`data/ci-causes.json\` (nicht automatisch erzeugt), jeweils anhand des Job-Logs belegt. Das ist keine vollständige Ursachenstatistik. Den Stand je Eintrag zeigt die Spalte Stand.

\`\`\`mermaid
flowchart TD
  B[Build rot oder nicht gelaufen]
${causes.map((c) => `  B --> ${c.key}[${c.title}]\n  ${c.key} --> ${c.key}1[${c.runs.length > 1 ? 'Läufe' : 'Lauf'} ${runList(c.runs)}: ${c.evidence}]\n  ${c.key}1 --> ${c.key}2[${c.status === 'offen' ? 'Offen' : 'Behoben'}: ${c.resolution}]`).join('\n')}
\`\`\`

${table(['Ursache', 'Läufe', 'Status', 'Stand'], causes.map((c) => [c.title, c.runs.map((r) => `\`${r}\``).join(', '), c.status, c.as_of]))}

## Lesehilfe

- Ein Lauf zählt einmal, auch wenn er mehrfach neu gestartet wurde (der letzte Versuch gilt).
- Ereignisse: Pull Request und Push werden gemeinsam gezählt; ein Fehler im PR wird so zusätzlich auf \`main\` sichtbar.
` : '# CI- und Build-Statistik\n\nKeine CI-Daten gesammelt (Sammelskript mit --no-ci gestartet).\n';

const areaMd = Object.entries(stats.repo.areas);
md['03-repo-struktur.md'] = `# Repo-Struktur der eigenen Arbeit

Stand der Daten: ${stamp}. Das Repository ist ein Fork des HTML-Standards (\`source\` und Build-Dateien stammen von WHATWG). Hier steht nur die eigene Arbeit.

![Umfang der Bereiche](img/repo-zeilen.svg)

## Mindmap

\`\`\`mermaid
mindmap
  root((MarcelRaschke/html))
    Sicherheitsforschung
      lib/llm-security
        sanitizer, validators, strategies
        ml-detector, adaptive-validator
        patterns, patterns-extended
        concept-detector, trainierte Gewichte
      tests/llm-security
      benchmarks
      docs: Katalog, Strategien, Playbook
    Beat Architekt
      App: index.html, assets, bridge
      Tests: ${ba.spec_files} Specs, ${ba.tests_total} Tests
      Deploy: Relay, IPFS, Firebase
      Doku und Roadmap
    Weitere Demos
      canvas, workers, ivdj, xdj-hardware
    Werkzeuge
      hosttech-ddns
      claude-api-python
      research
    CI und Automatisierung
      build.yml: Bauen, Artifact, Pages-Repo
      security-validation.yml
      beat-architekt-tests.yml
      research-report.yml, skills.yml
    Claude-Skills
      build-html, lint-source, format-source
      steward, babysit, dco-resolver
      skill-generator, detector-release-gate, research-refresh
\`\`\`

## Zahlen

${table(['Bereich', 'Dateien', 'Zeilen'], areaMd.map(([k, v]) => [k, v.files, nf(v.lines)]))}
Module des LLM-Security-Pakets:

${table(['Datei', 'Zeilen'], stats.repo.llm_security_modules.map((m) => [`\`${m.file}\``, m.lines]))}`;

md['04-beat-architekt.md'] = `# Beat Architekt: Daten

Stand der Daten: ${stamp}. Quelle: \`demos/beat-architekt/\`.

- ${ba.tests_total} Playwright-Tests in ${ba.spec_files} Spec-Dateien.
- \`index.html\`: ${nf(ba.index_html_lines)} Zeilen, ${(ba.index_html_bytes / 1024).toFixed(0)} KiB. Alles liegt in einer Datei.
- Die Sicherheits-Spec (\`19-security\`) ist mit ${ba.specs.find((s) => s.file.startsWith('19')).tests} Tests die größte, danach \`24-cloud-sync\` und \`26-stems\` mit je ${ba.specs.find((s) => s.file.startsWith('24')).tests}.

![Tests je Spec](img/beat-tests-pro-spec.svg)

## Roadmap-Phasen

${ba.roadmap_phases.length ? table(['Phase', 'Titel', 'Quelle'], ba.roadmap_phases.map((p) => [p.phase, p.title || '(ohne Titel)', `\`${p.source}\``])) : 'Keine Phasenüberschriften gefunden.'}
Hinweis: Es sind nur die Phasen aufgeführt, die in den Roadmap-Dateien als Überschrift stehen. Frühere Phasen sind dort nicht dokumentiert.
`;

md['README.md'] = `# Forschungsdaten des Repositories

Berichte, Mindmaps und Grafiken zur eigenen Arbeit. Alle Zahlen stammen aus \`data/stats.json\`, erzeugt am ${stamp}.

${table(['Bericht', 'Inhalt'], [
  ['[01 Sicherheitsforschung](01-sicherheitsforschung.md)', 'Jailbreak-Benchmark, Vektoren, Schichten, Grenzen'],
  ['[02 CI und Build](02-ci-und-build-statistik.md)', 'Erfolgsquoten, Laufzeiten, geprüfte Fehlerursachen'],
  ['[03 Repo-Struktur](03-repo-struktur.md)', 'Mindmap und Umfang der eigenen Bereiche'],
  ['[04 Beat Architekt](04-beat-architekt.md)', 'Tests, Roadmap-Phasen'],
  ['[05 Literatur Q4 2026](05-literatur-q4-2026.md)', 'Von Hand: Forschungsstand zu indirekter Injektion, Caches, offenen Modellen; Entscheidungen'],
  ['[Dashboard](dashboard.html)', 'Dieselben Daten interaktiv, eine Datei ohne Abhängigkeiten'],
])}
## Neu erzeugen

\`\`\`bash
${cmd}
\`\`\`

Das Sammelskript braucht Node 20 und für die CI-Daten eine angemeldete \`gh\`-CLI (ohne CI: \`--no-ci\`). Der Benchmark läuft offline.

## Aktuell halten

Der Workflow \`.github/workflows/research-report.yml\` erzeugt Daten und Berichte neu: wöchentlich (montags 04:17 UTC), manuell (Actions, Run workflow) und bei Änderungen an \`lib/llm-security\`, \`benchmarks\`, \`tests/llm-security\`, den Beat-Architekt-Specs und \`tools/research\`. Das Ergebnis liegt als Artifact \`research-report\` vor und wird als Pull Request auf dem Branch \`research/auto-update\` vorgeschlagen. Damit der PR automatisch entsteht, muss unter Settings > Actions > General die Option "Allow GitHub Actions to create and approve pull requests" an sein; sonst bleibt der Branch bestehen und die Warnung im Lauf nennt den Grund.

Von Hand gepflegt (nicht automatisch erzeugt) sind nur \`data/ci-causes.json\`, \`05-literatur-q4-2026.md\` und die Texte in \`tools/research/build-report.mjs\`.

Da Zeitstempel und Latenzwerte bei jedem Lauf schwanken, entsteht wöchentlich ein Update-PR, auch wenn sich inhaltlich wenig ändert.

## Methodik und Grenzen

- Sicherheitswerte stammen aus dem eigenen Benchmark mit kleinen Korpora; sie belegen keine Wirksamkeit gegen echte Angreifer.
- CI-Werte zählen Läufe, nicht Ursachen. Die Ursachenübersicht ist handverlesen und belegt.
- Zeilenzahlen sind ein grobes Umfangsmaß, kein Qualitätsmaß.
`;

for (const [name, text] of Object.entries(md)) writeFileSync(join(out, name), text.endsWith('\n') ? text : text + '\n');

// ---------- Dashboard ----------
function mindmapSvg() {
  const branches = [
    ['Sicherheit', C.magenta, ['lib/llm-security', 'Tests', 'Benchmarks', 'Berichte']],
    ['Beat Architekt', C.cyan, ['App', `${ba.tests_total} Tests`, 'Deploy', 'Roadmap']],
    ['Werkzeuge', C.amber, ['hosttech-ddns', 'claude-api-python', 'research']],
    ['CI', C.good, ['Build', 'Security', 'Beat-Tests', 'Research', 'Skills']],
    ['Skills', C.bad, ['build-html', 'steward', 'skill-generator', 'detector-release-gate', 'research-refresh']],
    ['Demos', '#9d7bff', ['canvas', 'workers', 'ivdj', 'xdj-hardware']],
  ];
  const w = 1100, h = 700, cx = w / 2, cy = h / 2;
  let b = `<circle cx="${cx}" cy="${cy}" r="46" fill="${C.panel}" stroke="${C.magenta}" stroke-width="2"/><text x="${cx}" y="${cy + 4}" fill="${C.text}" font-size="12" text-anchor="middle" ${FONT}>eigene Arbeit</text>`;
  branches.forEach(([name, col, leaves], i) => {
    const a = (i / branches.length) * Math.PI * 2 - Math.PI / 2;
    const bx = cx + Math.cos(a) * 140, by = cy + Math.sin(a) * 140;
    b += `<line x1="${cx}" y1="${cy}" x2="${bx}" y2="${by}" stroke="${col}" stroke-width="2"/>`;
    leaves.forEach((leaf, j) => {
      const la = a + (j - (leaves.length - 1) / 2) * 0.2;
      const lx = cx + Math.cos(la) * 340, ly = cy + Math.sin(la) * 275;
      b += `<line x1="${bx}" y1="${by}" x2="${lx}" y2="${ly}" stroke="${col}" stroke-width="1" opacity=".6"/>`;
      b += `<text x="${lx}" y="${ly + 4}" fill="${C.text}" font-size="11" text-anchor="${Math.cos(la) >= 0 ? 'start' : 'end'}" dx="${Math.cos(la) >= 0 ? 6 : -6}" ${FONT}>${esc(leaf)}</text>`;
    });
    b += `<rect x="${bx - 52}" y="${by - 14}" width="104" height="28" rx="14" fill="${C.panel}" stroke="${col}" stroke-width="2"/><text x="${bx}" y="${by + 4}" fill="${C.text}" font-size="12" text-anchor="middle" ${FONT}>${esc(name)}</text>`;
  });
  return svgWrap(w, h, 'Mindmap der eigenen Arbeit', 'Bereiche des Repositories als Mindmap', b);
}

const kpi = (label, value, note) =>
  `<div class="kpi"><div class="v">${esc(value)}</div><div class="l">${esc(label)}</div><div class="n">${esc(note)}</div></div>`;
const inline = (svg) => svg.replace(/<\?xml[^>]*>/, '');
const tabs = [
  ['sec', 'Sicherheit', [charts['security-ausgewogen.svg'], charts['security-vektoren.svg'], charts['security-gruppen.svg']].filter(Boolean)],
  ['ci', 'CI und Build', stats.ci ? [charts['ci-workflows.svg'], charts['ci-build-pro-tag.svg']] : []],
  ['repo', 'Repo', [mindmapSvg(), charts['repo-zeilen.svg']]],
  ['beat', 'Beat Architekt', [charts['beat-tests-pro-spec.svg']]],
];
const html = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Forschungsdaten Dashboard</title>
<style>
:root{--bg:${C.bg};--panel:${C.panel};--text:${C.text};--muted:${C.muted};--m:${C.magenta};--c:${C.cyan}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
header,main{max-width:980px;margin:0 auto;padding:0 16px}
header{padding-top:28px}
h1{margin:0 0 4px;font-size:22px;color:var(--c)}
p.sub{margin:0 0 18px;color:var(--muted);font-size:13px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:20px}
.kpi{background:var(--panel);border:1px solid #3a2559;border-radius:10px;padding:12px 14px}
.kpi .v{font-size:26px;color:var(--m)}.kpi .l{font-size:13px}.kpi .n{font-size:11px;color:var(--muted)}
nav{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 16px}
nav button{background:var(--panel);color:var(--text);border:1px solid #3a2559;border-radius:8px;padding:8px 14px;font:inherit;cursor:pointer}
nav button[aria-selected=true]{border-color:var(--m);color:var(--m)}
nav button:focus-visible{outline:2px solid var(--c);outline-offset:2px}
section[hidden]{display:none}
svg{max-width:100%;height:auto;display:block;margin:0 0 16px}
.scroll{overflow-x:auto}
.scroll svg{min-width:640px}
footer{max-width:980px;margin:24px auto;padding:0 16px;color:var(--muted);font-size:12px}
</style>
</head>
<body>
<header>
<h1>Forschungsdaten</h1>
<p class="sub">Eigene Messwerte des Repositories, Stand ${stamp}. Quelle: docs/research/data/stats.json</p>
<div class="kpis">
${finalNew && finalOld ? kpi('Erkennung Test-Satz (Makro)', `${de(sm(finalNew, 'test').macro_average)} %`, `vorher ${de(sm(finalOld, 'test').macro_average)} %, falsch positiv ${de(sm(finalNew, 'test').false_positive_rate)} %`) : kpi('Jailbreak-Erkennung (Trainingskorpus)', `${de(known.effectiveness)} %`, `${known.caught} von ${known.variants} Varianten`)}
${finalNew ? kpi('Schwächster Sektor (Test)', `${de(sm(finalNew, 'test').weakest_rate)} %`, sm(finalNew, 'test').weakest_sector) : kpi('Schwächster Vektor', `${de(weakest[1].effectiveness)} %`, weakest[0])}
${stats.ci ? kpi('Build-Erfolgsquote', `${de(wf.Build.success_rate)} %`, `${wf.Build.success} von ${wf.Build.runs} Läufen`) : ''}
${kpi('Beat-Architekt-Tests', String(ba.tests_total), `${ba.spec_files} Spec-Dateien`)}
</div>
<nav role="tablist" aria-label="Bereiche">
${tabs.map(([id, label], i) => `<button role="tab" id="tab-${id}" aria-controls="p-${id}" aria-selected="${i === 0}">${label}</button>`).join('\n')}
</nav>
</header>
<main>
${tabs.map(([id, , svgs], i) => `<section role="tabpanel" id="p-${id}" aria-labelledby="tab-${id}"${i ? ' hidden' : ''}><div class="scroll">\n${svgs.map(inline).join('\n')}\n</div></section>`).join('\n')}
</main>
<footer>Zahlen aus kleinen Korpora und Lauf-Zählungen; Details und Grenzen in docs/research/README.md.</footer>
<script>
const tabs=[...document.querySelectorAll('[role=tab]')];
function show(t){tabs.forEach(b=>{const on=b===t;b.setAttribute('aria-selected',on);document.getElementById(b.getAttribute('aria-controls')).hidden=!on});try{localStorage.setItem('rd-tab',t.id)}catch(e){}}
tabs.forEach(b=>b.addEventListener('click',()=>show(b)));
try{const s=localStorage.getItem('rd-tab');const t=tabs.find(b=>b.id===s);if(t)show(t)}catch(e){}
</script>
</body>
</html>
`;
writeFileSync(join(out, 'dashboard.html'), html);
console.log('written:', Object.keys(charts).length, 'charts,', Object.keys(md).length, 'documents, dashboard.html');
