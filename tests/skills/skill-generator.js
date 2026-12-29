// Tests for the skill generator: router (gating) and validator.

import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { route, loadExperts } from '../../.claude/skills/skill-generator/router.mjs';
import { validateSkill } from '../../.claude/skills/skill-generator/validate.mjs';
import { draft } from '../../.claude/skills/skill-generator/generate.mjs';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${name}\n    ${e.message}`);
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

function makeSkill(name, files) {
  const root = mkdtempSync(join(tmpdir(), 'skill-test-'));
  const dir = join(root, name);
  mkdirSync(dir);
  for (const [f, content] of Object.entries(files)) writeFileSync(join(dir, f), content);
  return { dir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const GOOD = `---
name: sample-skill
description: Does a sample task for tests. Use when the test suite needs a valid skill.
---

# Sample skill

Steps:

\`\`\`bash
npm run test:concept
node tools/train-detector.mjs
\`\`\`
`;

test('router: every expert loads with a name and a file', () => {
  const experts = loadExperts();
  assert(experts.length >= 13, `only ${experts.length} experts`);
  for (const e of experts) assert(e.name && e.file.startsWith('experts/'), `bad expert ${JSON.stringify(e)}`);
});

test('router: always-on experts are returned for every task and never scored', () => {
  const r = route('skill that reviews failing GitHub Actions runs');
  assert(r.always.map((e) => e.name).sort().join() === 'format,verification', 'always-on experts differ');
  assert(!r.selected.some((e) => e.name === 'format' || e.name === 'verification'), 'always-on expert was scored');
});

test('router: picks the expert that fits the task', () => {
  const cases = [
    ['skill that reviews failing GitHub Actions runs and proposes a fix', 'ci-github'],
    ['skill that checks prompt injection benchmark results and false positives', 'security'],
    ['skill to build the spec and lint the source file', 'spec-build'],
    ['skill that creates a dashboard with mermaid charts from statistics', 'research-reports'],
    ['skill for loudness checks of the Beat Architekt demo', 'audio-visuals'],
  ];
  for (const [task, expected] of cases) {
    const top = route(task).selected[0];
    assert(top && top.name === expected, `"${task}" routed to ${top?.name}, expected ${expected}`);
  }
});

test('router: keywords match whole words, so "pr" does not match "prompt"', () => {
  const r = route('prompt only');
  assert(!r.selected.some((e) => e.name === 'ci-github'), 'ci-github matched on "prompt"');
});

test('router: no match is reported, not guessed', () => {
  const r = route('xyzzy plugh');
  assert(r.unmatched === true && r.selected.length === 0, 'expected unmatched');
});

test('router: top limits the number of experts and probabilities are valid', () => {
  const r = route('test the validator security ci workflow documentation', { top: 2 });
  assert(r.selected.length <= 2, 'too many experts');
  for (const e of r.selected) assert(e.probability > 0 && e.probability <= 1, 'probability out of range');
});

test('validator: accepts a valid skill', () => {
  const { dir, cleanup } = makeSkill('sample-skill', { 'SKILL.md': GOOD });
  try {
    const r = validateSkill(dir);
    assert(r.errors.length === 0, `errors: ${r.errors.join('; ')}`);
  } finally { cleanup(); }
});

test('validator: reports name mismatch, missing description and unknown commands', () => {
  const bad = `---\nname: Wrong_Name\n---\n\n# T\n\n\`\`\`bash\nnpm run does-not-exist\nnode tools/missing-file.mjs\n\`\`\`\n`;
  const { dir, cleanup } = makeSkill('some-dir', { 'SKILL.md': bad });
  try {
    const e = validateSkill(dir).errors.join('\n');
    assert(/name "Wrong_Name" must be/.test(e), 'name format not reported');
    assert(/differs from directory/.test(e), 'name mismatch not reported');
    assert(/description is missing/.test(e), 'missing description not reported');
    assert(/unknown npm script: does-not-exist/.test(e), 'unknown npm script not reported');
    assert(/missing file: tools\/missing-file.mjs/.test(e), 'missing file not reported');
  } finally { cleanup(); }
});

test('validator: reports broken links and secret-like strings', () => {
  const text = GOOD.replace('Steps:', 'See [guide](missing.md).\n\nSteps:');
  const { dir, cleanup } = makeSkill('sample-skill', {
    'SKILL.md': text,
    'notes.md': `token: ghp_${'a'.repeat(30)}`,
  });
  try {
    const e = validateSkill(dir).errors.join('\n');
    assert(/broken link: missing.md/.test(e), 'broken link not reported');
    assert(/secret-like string in notes.md/.test(e), 'secret not reported');
  } finally { cleanup(); }
});

test('routing evals: every case selects the expected experts and none of the forbidden ones', () => {
  const evals = JSON.parse(readFileSync(new URL('../../.claude/skills/skill-generator/evals/routing.json', import.meta.url), 'utf8'));
  assert(evals.cases.length >= 10, 'too few routing cases');
  for (const c of evals.cases) {
    const r = route(c.task);
    const names = r.selected.map((s) => s.name);
    if (c.unmatched) assert(r.unmatched, `"${c.task}" should be unmatched, got ${names.join(',')}`);
    for (const e of c.expect) assert(names.includes(e), `"${c.task}" missed ${e}, got ${names.join(',')}`);
    for (const f of c.forbid) assert(!names.includes(f), `"${c.task}" wrongly selected ${f}`);
  }
});

test('routing paraphrases: accuracy stays at or above the recorded floor', () => {
  const evals = JSON.parse(readFileSync(new URL('../../.claude/skills/skill-generator/evals/paraphrases.json', import.meta.url), 'utf8'));
  const score = (set) => {
    let top1 = 0, selected = 0;
    for (const c of set) {
      const names = route(c.task).selected.map((s) => s.name);
      if (names[0] === c.expect) top1++;
      if (names.includes(c.expect)) selected++;
    }
    return { top1, selected };
  };
  const a = score(evals.set_a);
  const b = score(evals.set_b);
  assert(a.top1 >= evals.floor.a_top1, `set A top-1 ${a.top1} < ${evals.floor.a_top1}`);
  assert(b.top1 >= evals.floor.b_top1, `set B top-1 ${b.top1} < ${evals.floor.b_top1}`);
  assert(b.selected >= evals.floor.b_selected, `set B selected ${b.selected} < ${evals.floor.b_selected}`);
});

test('generator: a draft carries the selected experts facts and fails validation until finished', () => {
  const { text, routed } = draft({ name: 'ci-triage', purpose: 'Triage failing GitHub Actions runs', task: 'skill that reviews failing GitHub Actions runs' });
  assert(routed.selected[0].name === 'ci-github', 'ci-github not selected');
  assert(text.startsWith('---\nname: ci-triage\n'), 'frontmatter missing');
  assert(text.includes('GitHub Pages is disabled in this fork'), 'expert facts not merged');
  assert(/TODO:/.test(text), 'draft has no TODO markers');
  const { dir, cleanup } = makeSkill('ci-triage', { 'SKILL.md': text });
  try {
    const errors = validateSkill(dir).errors.join('\n');
    assert(/TODO: markers/.test(errors), 'validator accepted an unfinished draft');
    const finished = text.replace(/TODO: [^\n]*/g, 'Done.').replace('Use when Done.', 'Use when a workflow run on GitHub Actions fails.');
    writeFileSync(join(dir, 'SKILL.md'), finished);
    const after = validateSkill(dir).errors;
    assert(after.length === 0, `errors after finishing: ${after.join('; ')}`);
  } finally { cleanup(); }
});

test('generator: draft without a matching expert says so', () => {
  const { text, routed } = draft({ name: 'odd-task', purpose: 'Do an odd thing', task: 'xyzzy plugh' });
  assert(routed.unmatched, 'expected unmatched');
  assert(text.includes('no expert matched'), 'draft does not mention the missing expert');
});

test('validator: the skill generator itself passes', () => {
  const r = validateSkill(new URL('../../.claude/skills/skill-generator', import.meta.url).pathname);
  assert(r.errors.length === 0, `errors: ${r.errors.join('; ')}`);
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
