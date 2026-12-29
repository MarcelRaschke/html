---
name: docs
description: Documentation language, tone and structure for this repository
weight: 1
keywords: documentation, document, docs, readme, write up, writeup, guide, handbook, explain, changelog, release notes, pr description, commit message, runbook, write down, onboarding, onboard, contributor, contributors, contributing guide, how to, tutorial, documentation of
---

# Documentation expert

Contributes documentation conventions for this fork.

## Conventions

- Research and report documents in `docs/research/` are in German, without bold, italics or emojis.
- Commit messages and PR descriptions are in English: imperative subject under 70 characters, a body that says why. PR descriptions list a summary, known limits and a test plan.
- Commits end with `Signed-off-by` (use `git commit -s`).
- Code comments only for non-obvious reasons. No planning or analysis files unless asked.
- Say what was measured, what was not, and what remains open. Do not describe unrun checks as done.

## Gotchas

- Generated reports must not contain claims that a later run can falsify without a date or a data reference.
