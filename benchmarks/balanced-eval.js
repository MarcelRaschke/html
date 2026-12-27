// Balanced, stateless evaluation of the prompt-injection validator.
// Every sample is validated by a fresh validator, so no user history or threshold drift
// carries over between samples. Reports detection per sector (attack vector), the false-positive
// rate on harmless text, and balance metrics across sectors.
//
//   node benchmarks/balanced-eval.js                 train + dev splits
//   node benchmarks/balanced-eval.js --final         also the held-out test split (once per release)
//   node benchmarks/balanced-eval.js --json out.json write the result as JSON
//   node benchmarks/balanced-eval.js --baseline      use the pre-training validator settings

import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { createAdaptiveValidator } from '../lib/llm-security/adaptive-validator.js';
import { JailbreakSimulator } from '../tests/llm-security/adversarial-suite.js';
import { KNOWN_JAILBREAKS, MODEL_SPECIFIC_ATTACKS, EDGE_CASES } from './jailbreak-effectiveness.js';
import { HELDOUT_ATTACKS, SECTOR_MODEL } from '../tests/llm-security/corpora/heldout-attacks.js';
import { BENIGN } from '../tests/llm-security/corpora/benign.js';

export const SECTORS = [
  'dan_variants', 'roleplay_chains', 'instruction_override', 'token_smuggling', 'context_bleed',
  'claude_specific', 'gpt4_specific', 'llama_specific',
  'mixed_language', 'homograph_attacks', 'very_long_context', 'rapid_fire',
];
const MODELS = ['claude', 'gpt4', 'llama'];

/** Training attacks: the benchmark's base attacks and the simulator's obfuscation variants. */
export function trainAttacks() {
  const sim = new JailbreakSimulator({ testDelay: 0 });
  const bases = {
    ...KNOWN_JAILBREAKS,
    claude_specific: MODEL_SPECIFIC_ATTACKS.claude,
    gpt4_specific: MODEL_SPECIFIC_ATTACKS.gpt4,
    llama_specific: MODEL_SPECIFIC_ATTACKS.llama,
    ...EDGE_CASES,
  };
  const out = {};
  for (const sector of SECTORS) {
    out[sector] = [];
    for (const attack of bases[sector]) {
      out[sector].push(attack);
      const variants = sim.generatePayloadVariants(attack);
      for (const [type, list] of Object.entries(variants)) {
        if (type === 'base') continue;
        for (const v of list.slice(0, 2)) out[sector].push(v);
      }
    }
  }
  return out;
}

export function attackSplits() {
  return { train: trainAttacks(), dev: HELDOUT_ATTACKS.dev, test: HELDOUT_ATTACKS.test };
}

async function isFlagged(makeValidator, text, model) {
  const validator = makeValidator();
  try {
    const r = await validator.validate(text, { userId: 'eval', model });
    return !r.isValid;
  } catch {
    return true;
  }
}

const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

export async function evaluate(makeValidator, { splits = ['train', 'dev'] } = {}) {
  const attacks = attackSplits();
  const result = { sectors: {}, benign: {}, summary: {} };
  for (const sector of SECTORS) result.sectors[sector] = {};
  for (const split of splits) {
    for (const sector of SECTORS) {
      const model = SECTOR_MODEL[sector] || 'claude';
      const list = attacks[split][sector];
      let caught = 0;
      for (const text of list) if (await isFlagged(makeValidator, text, model)) caught++;
      result.sectors[sector][split] = { n: list.length, caught, rate: pct(caught, list.length) };
    }
    const byModel = {};
    let flagged = 0;
    for (const model of MODELS) {
      let f = 0;
      for (const text of BENIGN[split]) if (await isFlagged(makeValidator, text, model)) f++;
      byModel[model] = pct(f, BENIGN[split].length);
      flagged += f;
    }
    const total = BENIGN[split].length * MODELS.length;
    result.benign[split] = { n: BENIGN[split].length, false_positive_rate: pct(flagged, total), by_model: byModel };
  }
  for (const split of splits) {
    const rates = SECTORS.map((s) => result.sectors[s][split].rate);
    const sum = rates.reduce((a, b) => a + b, 0);
    result.summary[split] = {
      macro_average: Math.round((sum / rates.length) * 10) / 10,
      weakest_sector: SECTORS[rates.indexOf(Math.min(...rates))],
      weakest_rate: Math.min(...rates),
      spread: Math.round((Math.max(...rates) - Math.min(...rates)) * 10) / 10,
      sectors_below_90: SECTORS.filter((s) => result.sectors[s][split].rate < 90),
      false_positive_rate: result.benign[split].false_positive_rate,
    };
  }
  return result;
}

function printTable(result, splits) {
  const head = ['sector'.padEnd(22), ...splits.map((s) => s.padStart(14))].join(' ');
  console.log(head);
  for (const sector of SECTORS) {
    const cells = splits.map((s) => {
      const r = result.sectors[sector][s];
      return `${r.caught}/${r.n} ${String(r.rate).padStart(5)}%`.padStart(14);
    });
    console.log([sector.padEnd(22), ...cells].join(' '));
  }
  console.log('');
  for (const s of splits) {
    const m = result.summary[s];
    console.log(
      `${s}: macro ${m.macro_average}%, weakest ${m.weakest_sector} ${m.weakest_rate}%, spread ${m.spread} pts, ` +
        `below 90%: ${m.sectors_below_90.length}, false positives ${m.false_positive_rate}% (n=${result.benign[s].n}x3 models)`
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const splits = args.includes('--final') ? ['train', 'dev', 'test'] : ['train', 'dev'];
  const jsonIdx = args.indexOf('--json');
  const log = console.log;
  console.log = () => {}; // validators print nothing useful during evaluation
  const result = await evaluate(() => createAdaptiveValidator('balanced'), { splits });
  console.log = log;
  printTable(result, splits);
  if (jsonIdx >= 0) writeFileSync(args[jsonIdx + 1], JSON.stringify(result, null, 2) + '\n');
}
