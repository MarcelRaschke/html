---
name: steward
description: Repo conventions for driving a pull request in this fork to green (CI, DCO, reviews, pace)
---

# Steward: PR care for MarcelRaschke/html

Repo-specific rules for CI and review handling. Takes precedence over generic defaults; never expands access or lifts a "never".

## CI in this fork

- `Build`: Docker html-build, uploads artifact `html-output`. rsync deploy only runs in `whatwg/html`.
- `Publish to Pages repo`: force-pushes the output to branch `gh-pages` of `vars.PAGES_REPO` (deploy key `PAGES_DEPLOY_KEY`), only on push to `main` in forks and only when the variable is set. GitHub Pages in this fork itself is disabled by policy.
- `DCO`: every commit needs `Signed-off-by`. Fix with the `dco-resolver` skill.
- `WIP`: fails while the PR title or commits carry WIP markers.
- `Security Validation`: Phase 2/3 tests for `lib/llm-security`.
- `Beat Architekt Tests`: demo tests under `demos/beat-architekt`.
- `Research Report`: weekly and on relevant pushes; regenerates `docs/research` and proposes it on branch `research/auto-update`.

## Reproduce locally before pushing

- Spec source: `./.claude/skills/lint-source/driver.sh`, then `./.claude/skills/build-html/driver.sh`.
- Security module: `node tests/llm-security/phase2-ml-detectors.js` (do not use `npm run test:security` in CI-like runs; the mythos-jr step needs a logged-in Claude CLI).
- Workflow edits: parse with `python3 -c "import yaml;yaml.safe_load(open('.github/workflows/build.yml'))"`.

## Conventions

- Commit with `git commit -s`; keep the Co-Authored-By and Claude-Session trailers.
- Source lines wrap at 100 characters.
- Never rebase, amend or force-push a branch someone else owns; merge the base instead.
- Fork-only changes (Pages repo, artifacts) must not change behaviour in `whatwg/html`.

## Pace

- Green head, no conflict, only reviewers pending: wait. Check in about 50 minutes after the last activity.
- Red check or conflict: work it now, never "waiting on review".

## Never

- Skip, disable or quarantine a test.
- Push an empty commit or close and reopen the PR to re-run CI.
- Approve or merge without the user's explicit ask.
