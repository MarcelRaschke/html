---
name: verification
description: Checks every generated skill before it is handed over
always: true
keywords:
---

# Verification expert

Always on. Nothing is delivered before these checks pass.

1. Run the validator and fix every error:

```bash
node .claude/skills/skill-generator/validate.mjs .claude/skills/<new-skill>
```

2. Run each command the skill documents once (or its `--help`) and confirm it behaves as written. A skill with a command nobody ran is not finished.
3. Write two or three example tasks the skill should handle and one it should refuse or hand off. Keep them in `evals/` next to `SKILL.md` as short Markdown files (task, expected steps, what must not happen).
4. Re-read the description: would a user's phrasing trigger it, and would an unrelated task wrongly trigger it?
5. Report to the user: files created, commands verified, checks that could not run and why.
