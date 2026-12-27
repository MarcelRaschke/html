---
name: format
description: Structure, frontmatter and wording of a SKILL.md
always: true
keywords:
---

# Format expert

Always on. Gives the skeleton every generated skill follows.

## Skeleton

```markdown
---
name: <directory-name>
description: <what it does, then when to use it, with the words a user would say>
---

# <Title>

<One or two sentences: what the skill does and for whom.>

## When to use
## Steps
## Commands
## Gotchas
```

## Rules

- `name` equals the directory name: lowercase words joined by hyphens.
- `description` is 40 to 700 characters. First what the skill does, then when to use it ("Use when ...", "Trigger with ..."). Name concrete phrases a user would type.
- Keep `SKILL.md` under 200 lines (hard limit 300). Put reference tables and long examples into separate files and link them with relative paths.
- Write commands that exist in this repo. A command in a code block must name a real file or `npm run` script; `validate.mjs` checks this.
- State what the skill must never do (for example "never push to main") in a short Gotchas list.
- No secrets, tokens, personal data or absolute home paths.
- Repository documents are written for people: short sentences, one term per concept.
