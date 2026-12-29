---
name: skill-generator
description: Generate a new repo skill (SKILL.md plus helpers) with a mixture-of-experts workflow. A router picks the experts that fit the task, each contributes repo-specific facts and checks, and a validator verifies the result. Use when the user asks to create, draft or extend a skill, "Skill Generator", "Skill Creator" or "MoE skill".
---

# Skill generator (mixture of experts)

Creates a new skill under `.claude/skills/<name>/` in this repository. Instead of one generic draft, a deterministic router selects the few experts that fit the task. Each expert holds verified facts, commands and gotchas for its area; the draft combines them, and a validator checks the result.

## When to use

- The user wants a new skill, or a change to an existing one, for a recurring task in this repository.
- Not for one-off tasks: do them directly.

## Steps

1. Clarify the task in one sentence: who triggers the skill, what it produces, what it must never do. Ask only if this cannot be derived from the request.
2. Route the task. The router prints the selected experts and always-on experts as JSON:

```bash
node .claude/skills/skill-generator/router.mjs "skill that reviews failing GitHub Actions runs and proposes a fix"
```

   `unmatched: true` means no expert fits; write the skill from the always-on experts only and say so.
3. Read every file the router names under `selected` and `always` (paths are relative to this directory). Use their facts and commands as given; do not invent commands.
4. Pick a directory name (lowercase words joined by hyphens). Let the generator assemble a draft from the selected experts, then replace every `TODO` (the validator rejects a skill that still has one):

```bash
node .claude/skills/skill-generator/generate.mjs --name ci-triage --purpose "Triage failing GitHub Actions runs" --dry-run "skill that reviews failing GitHub Actions runs"
```

   Without `--dry-run` it writes `.claude/skills/<name>/SKILL.md` and an `evals/README.md` stub and refuses to overwrite an existing skill. Follow [experts/format.md](experts/format.md) for the wording.
5. Verify, following [experts/verification.md](experts/verification.md):

```bash
node .claude/skills/skill-generator/validate.mjs .claude/skills/<name>
```

6. Run each documented command once. Fix, re-validate, then report files, verified commands and checks that could not run.
7. Commit with `git commit -s` and open a draft PR. Follow the `steward` skill for CI and review handling.

## How the router decides

- Every expert lists keywords in its frontmatter. A keyword counts once per match, a multi-word phrase counts double, and the expert's `weight` scales it.
- Scores pass through a softmax (`--temperature` controls how sharp) and the top experts (`--top`, default 3) with a score above zero are selected.
- Experts with `always: true` (format, verification) are never scored; they apply to every skill.
- The router matches keywords, not meaning. On free-phrased tasks written after the keywords were set it put the right expert first in 6 of 10 cases and among the selected in 8 of 10 (`evals/paraphrases.json`). Always look at `hits` in the output, and if an expert you expect is missing, read its file anyway (`ls .claude/skills/skill-generator/experts`).
- To add an expert, create `experts/<name>.md` with `name`, `description`, `keywords` and a body of facts, commands and gotchas. Keep facts checkable: a command must run, a path must exist.

## Experts

| Expert | Covers |
| --- | --- |
| format (always) | Skeleton, frontmatter, wording |
| verification (always) | Validator, command runs, evals |
| security | Prompt-injection defence, detector, corpora |
| ci-github | Workflows, PRs, DCO, merging |
| spec-build | HTML Standard source, build, lint |
| research-reports | Data collection, reports, charts |
| audio-visuals | Beat Architekt, DJ tooling |
| testing | Test strategy, regression gates |
| docs | Language and tone of documents |
| hosting-ipfs | Self-hosted IPFS, proxies, TLS, secrets |
| privacy-compliance | GDPR, revDSG, EU AI Act, accessibility |
| dns-tools | Small Node tools, dynamic DNS, systemd timers |
| claude-api | Claude API from Python |

## Gotchas

- Never write secrets, tokens or personal data into a skill.
- Never let a skill push to `main`, merge without being asked, skip hooks or disable tests.
- Do not copy another skill's steps; call that skill and link to it.
- Self-check: `node .claude/skills/skill-generator/validate.mjs --all` validates every skill (older skills may only produce warnings). After changing the router, the validator or an expert, run `npm run test:skills`; it also runs the routing cases in `evals/routing.json`.
