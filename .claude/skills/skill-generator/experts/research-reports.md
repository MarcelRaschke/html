---
name: research-reports
description: Data collection, reports, Mermaid diagrams, SVG charts and dashboards
weight: 1
keywords: report, reports, dashboard, chart, charts, graph, visualization, visualisation, mindmap, mind map, statistics, statistik, diagram, mermaid, svg, data, metrics, research data, metrics page, weekly, kpi, trend, plot, visualise, visualize, overview page, summary page, in sync, status page, analysis
---

# Research reports expert

Contributes repo facts for skills that produce reports and visualisations.

## Facts

- `docs/research/` holds the reports, `data/stats.json` (collected data), `data/ci-causes.json` (hand-kept list of CI failure causes), `img/` (SVG charts) and `dashboard.html` (standalone page).
- `tools/research/collect-stats.mjs` gathers data (benchmarks, CI runs through `gh`, repo structure, Beat Architekt tests). `tools/research/build-report.mjs` builds everything from `stats.json`.
- The weekly workflow `research-report.yml` regenerates the files and proposes them on branch `research/auto-update`.
- To refresh the reports and review the hand-kept CI causes by hand, use the [research-refresh](../../research-refresh/SKILL.md) skill instead of repeating its steps.
- Charts use a dark neon palette (magenta, cyan, green, amber, red on `#12081f`), real `<title>` tooltips and no external libraries.

## Commands

```bash
node tools/research/collect-stats.mjs > docs/research/data/stats.json
node tools/research/build-report.mjs
```

## Gotchas

- Label what a number measures: in-sample versus held-out, runs versus causes, lines versus quality.
- Validate Mermaid before committing; parentheses in mindmap text start a node shape.
- Hand-written facts that can go stale belong in a data file with a date, not in generated text.
- Check generated pages in a browser at phone width before delivering them.
