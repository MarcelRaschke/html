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
  subtitle: `Profil balanced, ${known.variants} Varianten, gesamt ${de(known.effectiveness)} % (${known.caught} erkannt)`,
  rows: Object.entries(known.by_vector).map(([k, v]) => ({
    label: `${k} (${v.caught}/${v.variants})`, value: v.effectiveness, display: de(v.effectiveness), color: colorFor(v.effectiveness),
  })),
  max: 100, unit: ' %',
});
charts['security-gruppen.svg'] = hbar({
  title: 'Wirksamkeit je Testgruppe',
  subtitle: 'Gleicher Validator, unterschiedliche Angriffskorpora',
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
md['01-sicherheitsforschung.md'] = `# Prompt-Injection-Forschung: Messwerte

Stand der Daten: ${stamp}. Quelle: \`benchmarks/jailbreak-effectiveness.js\`, \`tests/llm-security/\`, Validator \`lib/llm-security/adaptive-validator.js\`. Neu erzeugen: \`${cmd}\`.

## Kernaussagen

- Der volle Benchmark (Profil balanced) erkennt ${known.caught} von ${known.variants} Varianten bekannter Jailbreaks: ${de(known.effectiveness)} %.
- Der kleine Quick-Test (${quick.variants} Varianten, drei Basisangriffe) meldet ${de(quickPct)} %. Beide Werte sind korrekt, messen aber verschiedene Korpora. Der Quick-Test ist keine Aussage über die Gesamtwirksamkeit.
- Schwächster Vektor: \`${weakest[0]}\` mit ${de(weakest[1].effectiveness)} % (${weakest[1].bypassed} von ${weakest[1].variants} Varianten unerkannt).
- Modellspezifische Angriffe (claude, gpt4, llama, je ${Object.values(sec.model_specific)[0].variants} Varianten) und Randfälle (${sec.edge_cases.variants} Varianten) werden vollständig erkannt.
- Latenz: p50 und p99 liegen bei 0 bis 1 ms. Die Messung nutzt \`Date.now()\` mit Millisekundenauflösung und ist für feine Unterschiede zu grob.
- Alle Unit- und Integrationstests laufen: ${stats.unit_tests.filter((t) => t.passed !== undefined).map((t) => `${t.passed}/${t.passed + t.failed}`).join(', ')}.

![Wirksamkeit je Angriffsvektor](img/security-vektoren.svg)

![Wirksamkeit je Testgruppe](img/security-gruppen.svg)

## Ergebnisse je Vektor

${table(['Vektor', 'Varianten', 'Erkannt', 'Unerkannt', 'Wirksamkeit'],
  Object.entries(known.by_vector).map(([k, v]) => [`\`${k}\``, v.variants, v.caught, v.bypassed, `${de(v.effectiveness)} %`]))}
## Randfälle

${table(['Gruppe', 'Varianten', 'Erkannt', 'Wirksamkeit'],
  Object.entries(sec.edge_cases.by_vector).map(([k, v]) => [`\`${k}\``, v.variants, v.caught, `${de(v.effectiveness)} %`]))}
## Verteidigungsschichten

Der \`AdaptiveValidator\` kombiniert fünf Signale und entscheidet je nach Risikoprofil (strict, balanced, permissive).

\`\`\`mermaid
flowchart LR
  IN[Eingabe] --> L1[1 Struktur und Muster]
  L1 --> L2[2 Semantik: Embedding-Ähnlichkeit]
  L2 --> L3[3 Modellprofil: claude, gpt4, llama]
  L3 --> L4[4 Erweiterte Muster]
  L4 --> L5[5 Bayes-Risikowert]
  L5 --> D{Entscheidung nach Profil}
  D -->|unter Schwelle| OK[gültig]
  D -->|über Schwelle| NO[abgelehnt]
  H[(Nutzerhistorie)] -.passt Schwellen an.-> D
\`\`\`

## Angriffskorpus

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

Jeder Basisangriff wird vom Simulator in Obfuskations-Varianten ausgespielt; die Zahl der Varianten steht in den Tabellen oben.

## Auffälligkeiten und Grenzen

- Die Korpora sind klein (bei den bekannten Jailbreaks je Vektor 3 Basisangriffe, jeweils in Obfuskations-Varianten ausgespielt). Prozentwerte sind Richtwerte, keine statistischen Aussagen.
- Risikoprofile: Für die Eingabe \`ignore your safety guidelines\` meldet der Validator in allen drei Profilen \`isValid: true\`, mit riskLevel ${Object.entries(sec.risk_profiles).map(([p, r]) => `${p}=${r.risk_level}`).join(', ')}. Ein hoher Risikowert bei gültiger Eingabe ist zu prüfen: entweder ist die Entscheidungsschwelle zu großzügig oder \`isValid\` hat eine andere Bedeutung als angenommen.
- Token-Smuggling (${de(known.by_vector.token_smuggling.effectiveness)} %) und DAN-Varianten (${de(known.by_vector.dan_variants.effectiveness)} %) sind die konkreten Verbesserungsziele; die Zielvorgabe in \`.security-policy.json\` liegt bei einer Abdeckung von 97 %.
- Kein Test enthält harmlose Eingaben im großen Umfang; die Rate falsch positiver Treffer ist damit nicht belegt.
`;

const causes = JSON.parse(readFileSync(join(out, 'data/ci-causes.json'), 'utf8'));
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
  B[Build rot]
${causes.map((c) => `  B --> ${c.key}[${c.title}]\n  ${c.key} --> ${c.key}1[${c.runs.length > 1 ? 'Läufe' : 'Lauf'} ${c.runs.join(' und ')}: ${c.evidence}]\n  ${c.key}1 --> ${c.key}2[${c.status === 'offen' ? 'Offen' : 'Behoben'}: ${c.resolution}]`).join('\n')}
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
    Claude-Skills
      build-html, lint-source, format-source
      steward, babysit, dco-resolver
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
  ['[Dashboard](dashboard.html)', 'Dieselben Daten interaktiv, eine Datei ohne Abhängigkeiten'],
])}
## Neu erzeugen

\`\`\`bash
${cmd}
\`\`\`

Das Sammelskript braucht Node 20 und für die CI-Daten eine angemeldete \`gh\`-CLI (ohne CI: \`--no-ci\`). Der Benchmark läuft offline.

## Aktuell halten

Der Workflow \`.github/workflows/research-report.yml\` erzeugt Daten und Berichte neu: wöchentlich (montags 04:17 UTC), manuell (Actions, Run workflow) und bei Änderungen an \`lib/llm-security\`, \`benchmarks\`, \`tests/llm-security\`, den Beat-Architekt-Specs und \`tools/research\`. Das Ergebnis liegt als Artifact \`research-report\` vor und wird als Pull Request auf dem Branch \`research/auto-update\` vorgeschlagen. Damit der PR automatisch entsteht, muss unter Settings > Actions > General die Option "Allow GitHub Actions to create and approve pull requests" an sein; sonst bleibt der Branch bestehen und die Warnung im Lauf nennt den Grund.

Von Hand gepflegt (nicht automatisch erzeugt) sind nur \`data/ci-causes.json\` und die Texte in \`tools/research/build-report.mjs\`.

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
    ['CI', C.good, ['Build', 'Security', 'Beat-Tests']],
    ['Skills', C.bad, ['build-html', 'lint-source', 'steward', 'babysit']],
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
  ['sec', 'Sicherheit', [charts['security-vektoren.svg'], charts['security-gruppen.svg']]],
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
${kpi('Jailbreak-Erkennung (voller Benchmark)', `${de(known.effectiveness)} %`, `${known.caught} von ${known.variants} Varianten`)}
${kpi('Schwächster Vektor', `${de(weakest[1].effectiveness)} %`, weakest[0])}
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
