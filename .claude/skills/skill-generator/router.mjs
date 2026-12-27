// Gating for the skill generator: scores every expert against a task description and selects
// the top experts, like the router of a mixture-of-experts model but deterministic and inspectable.
//
//   node router.mjs "skill that reviews failing GitHub Actions runs"
//   node router.mjs --top 2 --temperature 1.5 "task text"

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = new URL('./experts/', import.meta.url).pathname;

export function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  if (!m) return { meta, body: text };
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  return { meta, body: text.slice(m[0].length) };
}

export function loadExperts() {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((file) => {
      const { meta } = parseFrontmatter(readFileSync(join(dir, file), 'utf8'));
      return {
        name: meta.name || file.replace(/\.md$/, ''),
        file: `experts/${file}`,
        always: meta.always === 'true',
        weight: Number(meta.weight || 1),
        keywords: (meta.keywords || '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean),
      };
    });
}

const normalize = (s) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export function route(task, { top = 3, temperature = 1 } = {}) {
  const text = normalize(task);
  const experts = loadExperts();
  const scored = experts
    .filter((e) => !e.always)
    .map((e) => {
      let score = 0;
      const hits = [];
      for (const kw of e.keywords) {
        // whole word, optionally with a common ending ("test" matches "tests" and "testing", "pr" not "prompt")
        const word = normalize(kw).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(?:^| )${word}(?:s|es|ed|ing)?(?: |$)`, 'u').test(text.trim())) {
          const phrase = kw.includes(' ') ? 2 : 1;
          score += phrase * e.weight;
          hits.push(kw);
        }
      }
      return { ...e, score, hits };
    });

  const total = scored.reduce((a, e) => a + Math.exp(e.score / temperature), 0);
  for (const e of scored) e.probability = Math.round((Math.exp(e.score / temperature) / total) * 1000) / 1000;

  const selected = scored
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, top);

  return {
    task,
    selected: selected.map(({ name, file, score, probability, hits }) => ({ name, file, score, probability, hits })),
    always: experts.filter((e) => e.always).map(({ name, file }) => ({ name, file })),
    unmatched: selected.length === 0,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = (flag, fallback) => {
    const i = args.indexOf(flag);
    if (i < 0) return fallback;
    const v = Number(args[i + 1]);
    args.splice(i, 2);
    return v;
  };
  const top = opt('--top', 3);
  const temperature = opt('--temperature', 1);
  const task = args.join(' ').trim();
  if (!task) {
    console.error('usage: node router.mjs [--top N] [--temperature T] "task description"');
    process.exit(2);
  }
  console.log(JSON.stringify(route(task, { top, temperature }), null, 2));
}
