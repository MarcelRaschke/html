---
name: babysit
description: Posture rules for watching a pull request; repo details live in the steward skill
---

# Babysit

Use `.claude/skills/steward/SKILL.md` for commands and conventions. This file only sets posture.

- A red check or merge conflict is work, not a reason to wait.
- "Flake" is not a root cause; allow one re-run, then investigate.
- Answer every open review thread, resolve what you addressed.
- Optional findings (nit, minor, yellow or purple circle) never start a push; carry correct ones into the next push.
- Reply on the PR only when a round resolves the task, hits a blocker or raises a question.
