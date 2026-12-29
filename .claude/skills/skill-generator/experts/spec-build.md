---
name: spec-build
description: HTML Standard source, linting, formatting, building and previewing
weight: 1
keywords: html standard, spec, specification, source file, wattsi, html-build, lint, format, formatting, algorithm, algorithms, preview, whatwg, build the spec, multipage, single-page, standard, standard text, html spec, markup, compile, compiles, compilation, style guide, house style, conformance, contributing, source, build the standard, follows the style
---

# Spec build expert

Contributes repo facts for skills about the HTML Standard source (`source`).

## Facts

- The spec is built by `html-build` with Wattsi. Output lands in `/tmp/html-build/output/` (single page, multipage, dev edition). A first build takes about 10 minutes.
- Existing skills cover the steps: `build-html`, `lint-source`, `format-source`, `preview-quick`, `validate-algorithms`. A new skill should call them, not copy them.
- Style rules (100-character lines, American spelling) come from `CONTRIBUTING.md`.
- The demos under `demos/` are validated by the same HTML checker during the build; a duplicate id or an unknown CSP value there fails the whole Build.

## Commands

```bash
./.claude/skills/lint-source/driver.sh
./.claude/skills/build-html/driver.sh
./.claude/skills/format-source/driver.sh
```

## Gotchas

- `HTML_SOURCE` must be an absolute path when `build.sh` is run directly.
- Do not edit generated output; change `source` and rebuild.
