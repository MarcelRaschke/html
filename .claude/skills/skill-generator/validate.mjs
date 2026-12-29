// Validates a skill directory: frontmatter, size, local links, commands that name real files or
// npm scripts, and secret-like strings. Exit code 1 on errors; warnings do not fail.
//
//   node validate.mjs .claude/skills/my-skill
//   node validate.mjs --all            every skill under .claude/skills (warnings only for old skills)

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFrontmatter } from './router.mjs';

const repo = resolve(new URL('../../..', import.meta.url).pathname);
const SECRET = /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

export function validateSkill(skillDir) {
  const errors = [];
  const warnings = [];
  const file = join(skillDir, 'SKILL.md');
  if (!existsSync(file)) return { errors: [`missing ${file}`], warnings };
  const text = readFileSync(file, 'utf8');
  const { meta, body } = parseFrontmatter(text);
  const dirName = skillDir.replace(/\/+$/, '').split('/').pop();

  if (!meta.name) errors.push('frontmatter: name is missing');
  else {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(meta.name)) errors.push(`frontmatter: name "${meta.name}" must be lowercase words joined by hyphens`);
    if (meta.name !== dirName) errors.push(`frontmatter: name "${meta.name}" differs from directory "${dirName}"`);
  }
  if (!meta.description) errors.push('frontmatter: description is missing');
  else {
    if (meta.description.length < 40) errors.push(`description is too short (${meta.description.length} < 40 characters)`);
    if (meta.description.length > 700) warnings.push(`description is long (${meta.description.length} characters)`);
    if (!/\b(use|when|trigger|whenever)\b/i.test(meta.description)) warnings.push('description does not say when to use the skill');
  }
  if (!/^# .+/m.test(body)) errors.push('body has no top-level heading');
  if (/\bTODO:/.test(text)) errors.push("SKILL.md still contains TODO: markers; finish the draft");
  const lines = text.split('\n').length;
  if (lines > 300) errors.push(`SKILL.md has ${lines} lines (limit 300); move detail into separate files`);
  else if (lines > 200) warnings.push(`SKILL.md has ${lines} lines`);

  for (const m of body.matchAll(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g)) {
    const target = resolve(skillDir, m[1].split('#')[0]);
    if (!existsSync(target)) errors.push(`broken link: ${m[1]}`);
  }

  const pkg = existsSync(join(repo, 'package.json')) ? JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) : { scripts: {} };
  for (const block of body.matchAll(/```(?:bash|sh|shell)?\n([\s\S]*?)```/g)) {
    for (const raw of block[1].split('\n')) {
      const line = raw.trim().replace(/^\$ /, '');
      const npm = line.match(/^npm run ([\w:.-]+)/);
      if (npm && !pkg.scripts?.[npm[1]]) errors.push(`command uses unknown npm script: ${npm[1]}`);
      const node = line.match(/^node (?:--[\w-]+ )*([^\s>|&;]+\.(?:m?js|cjs))/);
      if (node) {
        const candidates = [resolve(repo, node[1]), resolve(skillDir, node[1])];
        if (!candidates.some(existsSync)) errors.push(`command runs a missing file: ${node[1]}`);
      }
      const script = line.match(/^(?:bash |sh )?(\.\/\.claude\/skills\/[^\s]+\.sh)/);
      if (script && !existsSync(resolve(repo, script[1]))) errors.push(`command runs a missing script: ${script[1]}`);
    }
  }

  for (const f of walk(skillDir)) {
    let content;
    try { content = readFileSync(f, 'utf8'); } catch { continue; }
    if (SECRET.test(content)) errors.push(`secret-like string in ${f.replace(`${skillDir}/`, '')}`);
  }
  return { errors, warnings };
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  if (!arg) {
    console.error('usage: node validate.mjs <skill-dir> | --all');
    process.exit(2);
  }
  const dirs = arg === '--all'
    ? readdirSync(join(repo, '.claude/skills')).map((n) => join(repo, '.claude/skills', n)).filter((d) => statSync(d).isDirectory())
    : [resolve(arg)];
  let failed = 0;
  for (const d of dirs) {
    const { errors, warnings } = validateSkill(d);
    const label = d.split('/').pop();
    console.log(`${errors.length ? 'FAIL' : 'ok  '} ${label}${warnings.length ? ` (${warnings.length} warnings)` : ''}`);
    for (const e of errors) console.log(`   error: ${e}`);
    for (const w of warnings) console.log(`   warning: ${w}`);
    if (errors.length) failed++;
  }
  process.exit(failed ? 1 : 0);
}
