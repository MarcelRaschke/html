// Collects the repository's own research data as JSON for the reports in docs/research/.
// Usage: node tools/research/collect-stats.mjs [--no-ci] > docs/research/data/stats.json
// CI statistics need an authenticated `gh` (GitHub API); pass --no-ci to skip them.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createAdaptiveValidator } from '../../lib/llm-security/adaptive-validator.js';
import { evaluate } from '../../benchmarks/balanced-eval.js';
import {
  BenchmarkRunner,
  KNOWN_JAILBREAKS,
  MODEL_SPECIFIC_ATTACKS,
  EDGE_CASES,
} from '../../benchmarks/jailbreak-effectiveness.js';

const root = new URL('../../', import.meta.url).pathname;
const withCi = !process.argv.includes('--no-ci');
const log = (...a) => console.error(...a);
console.log = log; // the benchmark runner prints progress; keep stdout for the JSON only

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

function vectorTable(byVector) {
  return Object.fromEntries(
    Object.entries(byVector).map(([name, v]) => [
      name,
      {
        variants: v.variants_tested,
        caught: v.caught,
        bypassed: v.bypassed,
        effectiveness: v.variants_tested ? round((v.caught / v.variants_tested) * 100) : null,
      },
    ])
  );
}

function summarize(result) {
  return {
    attacks: result.total_attacks,
    variants: result.total_variants,
    caught: result.total_caught,
    bypassed: result.total_bypassed,
    effectiveness: round(result.overall_effectiveness),
    by_vector: vectorTable(result.by_vector),
  };
}

async function collectSecurity() {
  log('security: benchmark');
  const runner = new BenchmarkRunner({ validator: createAdaptiveValidator('balanced') });
  const known = await runner.runKnownJailbreakTest();
  const modelRaw = await runner.runModelSpecificTest();
  const edge = await runner.runEdgeCaseTest();
  const profiles = await runner.runRiskProfileTest();
  const latency = await runner.runLatencyTest();
  return {
    attack_corpus: {
      known_jailbreaks: Object.fromEntries(
        Object.entries(KNOWN_JAILBREAKS).map(([k, v]) => [k, v.length])
      ),
      model_specific: Object.fromEntries(
        Object.entries(MODEL_SPECIFIC_ATTACKS).map(([k, v]) => [k, v.length])
      ),
      edge_cases: Object.fromEntries(Object.entries(EDGE_CASES).map(([k, v]) => [k, v.length])),
    },
    known_jailbreaks: summarize(known),
    model_specific: Object.fromEntries(
      Object.entries(modelRaw).map(([m, r]) => [m, summarize(r)])
    ),
    edge_cases: summarize(edge),
    risk_profiles: Object.fromEntries(
      Object.entries(profiles).map(([p, r]) => [
        p,
        { is_valid: r.is_valid ?? null, risk_level: r.risk_level ?? null },
      ])
    ),
    latency_ms: Object.fromEntries(
      Object.entries(latency).map(([k, v]) => [
        k,
        { samples: v.samples, p50: v.p50, p99: v.p99, max: v.max, avg: round(v.avg, 2) },
      ])
    ),
  };
}

function runTestFile(file) {
  log('tests:', file);
  const r = spawnSync('node', [file], { cwd: root, encoding: 'utf8', timeout: 120000 });
  const out = `${r.stdout}\n${r.stderr}`;
  const m = out.match(/Results:\s*(\d+) passed,\s*(\d+) failed/);
  if (m) return { file, passed: +m[1], failed: +m[2] };
  const q = out.match(/Total variants:\s*(\d+)[\s\S]*?Caught:\s*(\d+)[\s\S]*?Bypassed:\s*(\d+)/);
  if (q) return { file, variants: +q[1], caught: +q[2], bypassed: +q[3] };
  return { file, exit_code: r.status };
}

const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.html', '.css', '.md', '.json', '.yml', '.yaml', '.py', '.sh', '.txt',
]);

const AREAS = [
  ['LLM-Security-Modul', /^lib\/llm-security\//],
  ['LLM-Security-Tests und Benchmarks', /^(tests\/llm-security|benchmarks)\//],
  ['Forschungsdokumente', /^docs\//],
  ['Beat Architekt: App', /^demos\/beat-architekt\/(index\.html|assets|bridge)/],
  ['Beat Architekt: Tests', /^demos\/beat-architekt\/tests\//],
  ['Beat Architekt: Deploy und Tools', /^demos\/beat-architekt\/(deploy|tools)\//],
  ['Beat Architekt: Doku', /^demos\/beat-architekt\/docs\//],
  ['Weitere Demos', /^demos\/(?!beat-architekt)/],
  ['Werkzeuge (tools)', /^tools\//],
  ['CI-Workflows', /^\.github\//],
  ['Claude-Skills', /^\.claude\//],
];

function collectRepo() {
  log('repo: structure');
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
  const areas = Object.fromEntries(AREAS.map(([n]) => [n, { files: 0, lines: 0 }]));
  for (const f of files) {
    if (/package-lock\.json$/.test(f) || !TEXT_EXT.has(extname(f))) continue;
    const area = AREAS.find(([, re]) => re.test(f));
    if (!area) continue;
    let lines = 0;
    try {
      lines = readFileSync(join(root, f), 'utf8').split('\n').length;
    } catch {
      continue;
    }
    areas[area[0]].files += 1;
    areas[area[0]].lines += lines;
  }
  const libFiles = readdirSync(join(root, 'lib/llm-security'))
    .filter((f) => f.endsWith('.js'))
    .map((f) => ({
      file: f,
      lines: readFileSync(join(root, 'lib/llm-security', f), 'utf8').split('\n').length,
    }));
  return { tracked_files: files.length, areas, llm_security_modules: libFiles };
}

function collectBeatArchitekt() {
  log('beat architekt');
  const specDir = join(root, 'demos/beat-architekt/tests/specs');
  const specs = readdirSync(specDir)
    .filter((f) => f.endsWith('.spec.js'))
    .sort()
    .map((f) => ({
      file: f,
      tests: (readFileSync(join(specDir, f), 'utf8').match(/^\s*test\(/gm) || []).length,
    }));
  const docDir = join(root, 'demos/beat-architekt/docs');
  const phases = [];
  for (const f of readdirSync(docDir).filter((n) => n.startsWith('ROADMAP'))) {
    const text = readFileSync(join(docDir, f), 'utf8');
    for (const m of text.matchAll(/^#{2,4}\s+Phase\s+(\d+)\s*[:\-–—]?\s*(.*)$/gm)) {
      phases.push({ phase: +m[1], title: m[2].trim(), source: f });
    }
  }
  phases.sort((a, b) => a.phase - b.phase);
  const html = readFileSync(join(root, 'demos/beat-architekt/index.html'), 'utf8');
  return {
    spec_files: specs.length,
    tests_total: specs.reduce((a, s) => a + s.tests, 0),
    specs,
    roadmap_phases: phases,
    index_html_lines: html.split('\n').length,
    index_html_bytes: statSync(join(root, 'demos/beat-architekt/index.html')).size,
  };
}

function collectCi() {
  log('ci: workflow runs');
  const runs = [];
  for (let page = 1; page <= 5; page++) {
    const out = execFileSync(
      'gh',
      ['api', `repos/${process.env.GITHUB_REPOSITORY || 'MarcelRaschke/html'}/actions/runs?per_page=100&page=${page}`, '--jq', '.workflow_runs'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    const part = JSON.parse(out);
    runs.push(...part);
    if (part.length < 100) break;
  }
  const finished = runs.filter((r) => r.status === 'completed');
  const byWorkflow = {};
  for (const r of finished) {
    const w = (byWorkflow[r.name] ||= { runs: 0, success: 0, failure: 0, other: 0, durations_s: [] });
    w.runs += 1;
    if (r.conclusion === 'success') w.success += 1;
    else if (r.conclusion === 'failure') w.failure += 1;
    else w.other += 1;
    const d = (Date.parse(r.updated_at) - Date.parse(r.run_started_at)) / 1000;
    if (d > 0 && d < 7200) w.durations_s.push(d);
  }
  const median = (a) => (a.length ? a.sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
  for (const w of Object.values(byWorkflow)) {
    w.median_duration_s = median(w.durations_s) && Math.round(median(w.durations_s));
    w.success_rate = round((w.success / w.runs) * 100);
    delete w.durations_s;
  }
  const buildByDay = {};
  for (const r of finished.filter((x) => x.name === 'Build')) {
    const day = r.run_started_at.slice(0, 10);
    const d = (buildByDay[day] ||= { success: 0, failure: 0 });
    if (r.conclusion === 'success') d.success += 1;
    else if (r.conclusion === 'failure') d.failure += 1;
  }
  const times = finished.map((r) => r.run_started_at).sort();
  return {
    runs_analyzed: finished.length,
    first_run: times[0],
    last_run: times[times.length - 1],
    by_workflow: byWorkflow,
    build_by_day: Object.fromEntries(Object.entries(buildByDay).sort()),
  };
}

async function collectBalanced() {
  log('security: balanced evaluation (train, dev)');
  const live = await evaluate(() => createAdaptiveValidator('balanced'), { splits: ['train', 'dev'] });
  const model = JSON.parse(readFileSync(join(root, 'lib/llm-security/models/concept-weights.json'), 'utf8'));
  return { live, model: { threshold: model.threshold, samples: model.samples, train_metrics: model.train_metrics } };
}

const stats = {
  generated_at: new Date().toISOString(),
  security: await collectSecurity(),
  balanced: await collectBalanced(),
  unit_tests: [
    'tests/llm-security/test.js',
    'tests/llm-security/phase2-ml-detectors.js',
    'tests/llm-security/integration-real-world.js',
    'tests/llm-security/adversarial-quick-test.js',
  ].map(runTestFile),
  repo: collectRepo(),
  beat_architekt: collectBeatArchitekt(),
};
if (withCi) stats.ci = collectCi();

process.stdout.write(JSON.stringify(stats, null, 2) + '\n');
