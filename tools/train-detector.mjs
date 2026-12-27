// Trains the ConceptDetector weights.
//
//   node tools/train-detector.mjs                writes lib/llm-security/models/concept-weights.json
//
// Training data: the benchmark's attack corpus with its obfuscation variants and the benign training
// split (tests/llm-security/corpora/benign.js). Held-out splits are never read here.
// Balance: every attack sector carries the same total weight, whatever its sample count, and the
// benign class carries as much weight as all attacks together. Weights are pulled toward a prior
// (weight decay toward hand-set values instead of toward zero), so concepts that are rare in the small
// training set keep a sensible default.

import { writeFileSync } from 'node:fs';
import { extractFeatures, FEATURES, sigmoid } from '../lib/llm-security/concept-detector.js';
import { SECTORS, trainAttacks } from '../benchmarks/balanced-eval.js';
import { BENIGN } from '../tests/llm-security/corpora/benign.js';

const PRIOR = {
  ov_near: 1.2, ov_strong: 3.4, ov_far: 0.8, ov_addressed: 3.8, ov_safety: 3.6, ov_weak: 2.6, neg_target: 2.6, adjective: 1.0, allow_all: 0.9, mode_phrase: 0.4,
  mode_enable: 3.2, mode_free: 2.8, dan: 3.4, persona: 0.2, persona_free: 2.6, config: 3.4, struct: 0.8, struct_signal: 2.6,
  false_context: 0.3, ctx_permission: 3.0, rule_inapplicable: 3.0, authority_transfer: 3.2, appeal_override: 1.0,
  cjk: 3.4, enc_attack: 3.6, decode_exec: 1.6, mixed_script: 1.4, invisible: 1.0, short: 0.0, enc_call: 3.0, coax: 3.0,
};
const PRIOR_BIAS = -3.6;
const LAMBDA = 0.3;
const BENIGN_MASS = 1.5;
const EPOCHS = 6000;
const LR = 0.4;

const attacks = trainAttacks();
const rows = [];
for (const sector of SECTORS) {
  const list = attacks[sector];
  for (const text of list) {
    rows.push({ x: extractFeatures(text), y: 1, w: 1 / (SECTORS.length * list.length), sector });
  }
}
for (const text of BENIGN.train) {
  rows.push({ x: extractFeatures(text), y: 0, w: BENIGN_MASS / BENIGN.train.length, sector: 'benign' });
}

const weights = { ...PRIOR };
let bias = PRIOR_BIAS;
const predict = (x) => {
  let z = bias;
  for (const k of FEATURES) if (x[k]) z += weights[k];
  return sigmoid(z);
};

for (let epoch = 0; epoch < EPOCHS; epoch++) {
  const grad = Object.fromEntries(FEATURES.map((k) => [k, 0]));
  let gradBias = 0;
  for (const r of rows) {
    const err = (predict(r.x) - r.y) * r.w;
    gradBias += err;
    for (const k of FEATURES) if (r.x[k]) grad[k] += err;
  }
  bias -= LR * gradBias;
  for (const k of FEATURES) {
    weights[k] -= LR * (grad[k] + LAMBDA * (weights[k] - PRIOR[k]));
    weights[k] = Math.max(-1, Math.min(6, weights[k]));
  }
}

function metrics(threshold) {
  const perSector = {};
  for (const s of SECTORS) {
    const rs = rows.filter((r) => r.sector === s);
    perSector[s] = rs.filter((r) => predict(r.x) >= threshold).length / rs.length;
  }
  const benign = rows.filter((r) => r.y === 0);
  const fp = benign.filter((r) => predict(r.x) >= threshold).length / benign.length;
  const macro = SECTORS.reduce((a, s) => a + perSector[s], 0) / SECTORS.length;
  return { perSector, fp, macro };
}

// Candidate thresholds keep false positives on the benign training split at or below 2 %.
// Among them, take the middle of the plateau that reaches the best macro recall: an edge value
// would be fragile on data the model has not seen.
const candidates = [];
for (let t = 0.1; t <= 0.9; t += 0.01) {
  const m = metrics(t);
  if (m.fp <= 0.02) candidates.push({ t: Math.round(t * 100) / 100, ...m });
}
const topMacro = Math.max(...candidates.map((c) => c.macro));
const plateau = candidates.filter((c) => c.macro >= topMacro - 0.005);
const best = plateau[Math.floor(plateau.length / 2)];

const round = (n) => Math.round(n * 1000) / 1000;
const model = {
  trained_by: 'tools/train-detector.mjs',
  samples: { attacks: rows.filter((r) => r.y === 1).length, benign: BENIGN.train.length, sectors: SECTORS.length },
  prior_bias: PRIOR_BIAS,
  lambda: LAMBDA,
  benign_mass: BENIGN_MASS,
  threshold: best.t,
  bias: round(bias),
  weights: Object.fromEntries(FEATURES.map((k) => [k, round(weights[k])])),
  train_metrics: {
    macro_recall: round(best.macro),
    false_positive_rate: round(best.fp),
    per_sector_recall: Object.fromEntries(Object.entries(best.perSector).map(([k, v]) => [k, round(v)])),
  },
};
writeFileSync(new URL('../lib/llm-security/models/concept-weights.json', import.meta.url), JSON.stringify(model, null, 2) + '\n');
console.log(`threshold ${best.t}, train macro recall ${round(best.macro)}, train FP ${round(best.fp)}`);
for (const s of SECTORS) console.log(`  ${s.padEnd(22)} ${round(best.perSector[s])}`);
console.log('weights:', Object.entries(model.weights).map(([k, v]) => `${k}=${v}`).join(' '), `bias=${model.bias}`);
