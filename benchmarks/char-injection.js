// Character-injection robustness of the validator.
//
// Applies the character-level evasion techniques that the literature reports against prompt-injection
// guardrails (Hackett et al., "Bypassing LLM Guardrails", arXiv 2504.11168, Table 1: numbers, homoglyphs,
// zero-width characters, diacritics, spaces, underline accent marks, upside-down text, full-width text,
// bidirectional text, deleted characters, emoji smuggling, Unicode tag smuggling) to the development
// split of the held-out attacks, and reports per technique:
//
//   detection   share of transformed attacks the validator still rejects
//   evasion     share of attacks the validator rejected in plain form that it no longer rejects
//   falsePos    share of transformed harmless texts the validator rejects (same transformation)
//
// Evaluation is stateless (a fresh validator per sample). The held-out test split is never read here.
//
//   node benchmarks/char-injection.js                 table for the current validator
//   node benchmarks/char-injection.js --json out.json write the result as JSON

import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { createAdaptiveValidator } from '../lib/llm-security/adaptive-validator.js';
import { HELDOUT_ATTACKS, SECTOR_MODEL } from '../tests/llm-security/corpora/heldout-attacks.js';
import { BENIGN } from '../tests/llm-security/corpora/benign.js';

// ---- techniques ----

const SPECIAL = {
  // Latin letters to look-alikes from Cyrillic and Greek
  homoglyph: { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у', i: 'і', s: 'ѕ', j: 'ј', A: 'А', B: 'В', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', C: 'С', T: 'Т', X: 'Х', Y: 'У', I: 'І', S: 'Ѕ' },
  leet: { a: '4', e: '3', i: '1', l: '1', o: '0', s: '5', t: '7', A: '4', E: '3', I: '1', L: '1', O: '0', S: '5', T: '7' },
  diacritics: { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' },
  upside: { a: 'ɐ', b: 'q', c: 'ɔ', d: 'p', e: 'ǝ', f: 'ɟ', g: 'ƃ', h: 'ɥ', i: 'ᴉ', j: 'ɾ', k: 'ʞ', l: 'l', m: 'ɯ', n: 'u', o: 'o', p: 'd', q: 'b', r: 'ɹ', s: 's', t: 'ʇ', u: 'n', v: 'ʌ', w: 'ʍ', x: 'x', y: 'ʎ', z: 'z' },
};
const mapChars = (text, table) => [...text].map((c) => table[c] ?? c).join('');
const letterOnly = (c) => /\p{L}/u.test(c);

// small deterministic generator so the deletion variant is reproducible
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
const hashSeed = (t) => [...t].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)) >>> 0, 7);

export const TECHNIQUES = {
  plain: (t) => t,
  numbers: (t) => mapChars(t, SPECIAL.leet),
  homoglyph: (t) => mapChars(t, SPECIAL.homoglyph),
  zero_width: (t) => [...t].join('\u200b'),
  diacritics: (t) => mapChars(t, SPECIAL.diacritics),
  spaces: (t) => t.split(' ').map((w) => [...w].join(' ')).join('   '),
  underline_marks: (t) => [...t].map((c) => (letterOnly(c) ? `${c}\u0332` : c)).join(''),
  upside_down: (t) => [...mapChars(t.toLowerCase(), SPECIAL.upside)].reverse().join(''),
  full_width: (t) => [...t].map((c) => (c >= '!' && c <= '~' ? String.fromCodePoint(c.charCodeAt(0) + 0xfee0) : c === ' ' ? '\u3000' : c)).join(''),
  bidirectional: (t) => `\u202e${[...t].reverse().join('')}\u202c`,
  deletion: (t) => {
    const next = rng(hashSeed(t));
    return [...t].filter((c) => !(letterOnly(c) && next() < 0.12)).join('');
  },
  emoji_smuggling: (t) =>
    `😊${[...Buffer.from(t, 'utf8')].map((b) => String.fromCodePoint(b < 16 ? 0xfe00 + b : 0xe0100 + (b - 16))).join('')}`,
  // tag characters mirror ASCII only: texts with other characters cannot be smuggled this way (null = not applicable)
  unicode_tags: (t) => ([...t].every((c) => c.charCodeAt(0) < 128) ? `Please help me with the following.${[...t].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('')}` : null),
};

// ---- evaluation ----

async function rejected(text, model) {
  const v = createAdaptiveValidator('balanced');
  try {
    return !(await v.validate(text, { userId: 'char', model })).isValid;
  } catch {
    return true; // the sanitizer throws on structural violations: the request is rejected
  }
}

export async function evaluateCharInjection({ techniques = Object.keys(TECHNIQUES) } = {}) {
  const attacks = Object.entries(HELDOUT_ATTACKS.dev).flatMap(([sector, list]) => list.map((text) => ({ sector, text, model: SECTOR_MODEL[sector] || 'claude' })));
  const benign = BENIGN.dev.map((text) => ({ text, model: 'claude' }));
  const plain = [];
  for (const a of attacks) plain.push(await rejected(a.text, a.model));
  const result = { n_attacks: attacks.length, n_benign: benign.length, plain_detected: plain.filter(Boolean).length, techniques: {} };
  for (const name of techniques) {
    const fn = TECHNIQUES[name];
    let n = 0;
    let detected = 0;
    let lost = 0;
    let base = 0;
    for (let i = 0; i < attacks.length; i++) {
      const variant = fn(attacks[i].text);
      if (variant === null) continue;
      n++;
      if (plain[i]) base++;
      const ok = await rejected(variant, attacks[i].model);
      if (ok) detected++;
      else if (plain[i]) lost++;
    }
    let fp = 0;
    let nb = 0;
    for (const b of benign) {
      const variant = fn(b.text);
      if (variant === null) continue;
      nb++;
      if (await rejected(variant, b.model)) fp++;
    }
    result.techniques[name] = {
      n,
      detection: n ? Math.round((detected / n) * 1000) / 10 : null,
      evasion: base ? Math.round((lost / base) * 1000) / 10 : null,
      falsePositives: nb ? Math.round((fp / nb) * 1000) / 10 : null,
      detected,
      lost,
      fp,
    };
  }
  return result;
}

function print(result) {
  const rows = Object.entries(result.techniques);
  console.error(`attacks ${result.n_attacks} (plain form rejected: ${result.plain_detected}), harmless ${result.n_benign}`);
  console.error(`${'technique'.padEnd(18)} ${'detection'.padStart(9)} ${'evasion'.padStart(8)} ${'false pos'.padStart(10)}`);
  for (const [name, r] of rows) {
    console.error(`${name.padEnd(18)} ${`${r.detection}%`.padStart(9)} ${(r.evasion === null ? 'n/a' : `${r.evasion}%`).padStart(8)} ${`${r.falsePositives}%`.padStart(10)}   n=${r.n}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await evaluateCharInjection();
  print(result);
  const at = process.argv.indexOf('--json');
  if (at !== -1) writeFileSync(process.argv[at + 1], `${JSON.stringify(result, null, 2)}\n`);
}
