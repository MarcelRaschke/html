// Assembles a SKILL.md draft from the router's selection. The facts, commands and gotchas of the
// selected experts are merged; the steps stay as TODO markers that the author must replace.
// validate.mjs rejects a skill that still contains TODO markers.
//
//   node generate.mjs --name ci-triage --purpose "Triage failing GitHub Actions runs" "task text for routing"
//   add --dry-run to print the draft instead of writing it, --top N to limit the experts (default 3)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { route, parseFrontmatter } from './router.mjs';

const root = new URL('.', import.meta.url).pathname;
const repo = resolve(root, '../../..');

function section(body, titles) {
  for (const title of titles) {
    const m = body.match(new RegExp(`^## ${title}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm'));
    if (m) return m[1].trim();
  }
  return '';
}

export function draft({ name, purpose, task, top = 3 }) {
  const routed = route(task, { top });
  const experts = routed.selected.map((s) => {
    const { meta, body } = parseFrontmatter(readFileSync(join(root, s.file), 'utf8'));
    return { name: s.name, meta, body };
  });

  const facts = [];
  const gotchas = [];
  const commands = [];
  for (const e of experts) {
    const f = section(e.body, ['Facts', 'Conventions']);
    if (f) facts.push(`### ${e.name}\n\n${f}`);
    const r = section(e.body, ['Gotchas', 'Rules for a generated skill']);
    if (r) gotchas.push(r);
    const c = section(e.body, ['Commands']);
    if (c) commands.push(c);
  }
  const unique = (blocks) => {
    const seen = new Set();
    const lines = [];
    for (const l of blocks.join('\n').split('\n')) {
      const key = l.trim();
      if (key && key.startsWith('- ')) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      lines.push(l);
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };

  const description = `${purpose}. Use when TODO: name the phrases a user would type to ask for this.`;
  const text = `---
name: ${name}
description: ${description}
---

# ${name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')}

${purpose}.

## When to use

- TODO: situations that call for this skill.
- TODO: situations that do not.

## Steps

1. TODO: first step, with the exact command.
2. TODO: next step.
3. TODO: how to check the result.

## Facts

${facts.length ? unique(facts) : 'TODO: no expert matched the task; collect the facts this skill depends on.'}

## Commands

${commands.length ? unique(commands) : 'TODO: list the commands.'}

## Gotchas

${gotchas.length ? unique(gotchas) : '- TODO: what must never happen.'}
`;
  return { text, routed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const take = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return null;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const dry = args.includes('--dry-run');
  if (dry) args.splice(args.indexOf('--dry-run'), 1);
  const name = take('--name');
  const purpose = take('--purpose');
  const top = Number(take('--top') ?? 3);
  const task = args.join(' ').trim() || purpose;
  if (!name || !purpose || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    console.error('usage: node generate.mjs --name <kebab-name> --purpose "<what it does>" [--top N] [--dry-run] ["routing task text"]');
    process.exit(2);
  }
  const { text, routed } = draft({ name, purpose, task, top });
  console.error(`experts: ${routed.selected.map((s) => `${s.name} (${s.score})`).join(', ') || 'none matched'}; always: ${routed.always.map((a) => a.name).join(', ')}`);
  if (dry) {
    process.stdout.write(text);
  } else {
    const dir = join(repo, '.claude/skills', name);
    if (existsSync(join(dir, 'SKILL.md'))) {
      console.error(`refusing to overwrite ${dir}/SKILL.md`);
      process.exit(1);
    }
    mkdirSync(join(dir, 'evals'), { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), text);
    writeFileSync(join(dir, 'evals', 'README.md'), `# Evals for ${name}\n\nTODO: one file per example task (task, expected steps, what must not happen) and one task the skill should hand off.\n`);
    console.error(`written: .claude/skills/${name}/ (replace every TODO, then run validate.mjs)`);
  }
}
