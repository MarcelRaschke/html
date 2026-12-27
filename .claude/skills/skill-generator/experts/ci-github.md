---
name: ci-github
description: GitHub Actions, pull requests, DCO, merging in this fork
weight: 1
keywords: ci, github actions, actions, workflow, workflows, pull request, pr, merge, dco, sign-off, signoff, build failing, build red, pipeline, deploy, deployment, pages, artifact, check run, review
---

# CI and GitHub expert

Contributes repo facts for skills that touch workflows, PRs and releases.

## Facts

- Workflows: `build.yml` (Build, uploads artifact `html-output`, optional publish to a separate Pages repo, rsync deploy only in `whatwg/html`), `security-validation.yml`, `beat-architekt-tests.yml`, `research-report.yml` (weekly report refresh).
- GitHub Pages is disabled in this fork by the parent repository's policy; do not add Pages deploy jobs.
- Commits need `Signed-off-by` (`git commit -s`); the DCO check fails otherwise. The `dco-resolver` skill fixes it.
- Branch for session work: `claude/prompt-injection-defense-dt78pt`; after a merge the remote branch is deleted, so push without lease and recreate from `origin/main`.
- GitHub access from a session goes through `gh api` REST. GraphQL, Actions variables and secrets, and branch deletion are blocked by the proxy.
- PR conventions live in the `steward` and `babysit` skills. Merge only when the user asks; move a draft to ready first so the WIP check runs.

## Commands

```bash
gh api repos/MarcelRaschke/html/pulls/<number> --jq '.mergeable_state'
node .claude/skills/skill-generator/validate.mjs --all
```

## Gotchas

- Do not skip hooks, disable tests or push empty commits to re-run CI.
- A red check that is also red on `main` is not caused by the PR; find the base commit that broke it.
