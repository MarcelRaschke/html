# Repo-Struktur der eigenen Arbeit

Stand der Daten: 2026-12-31. Das Repository ist ein Fork des HTML-Standards (`source` und Build-Dateien stammen von WHATWG). Hier steht nur die eigene Arbeit.

![Umfang der Bereiche](img/repo-zeilen.svg)

## Mindmap

```mermaid
mindmap
  root((MarcelRaschke/html))
    Sicherheitsforschung
      lib/llm-security
        sanitizer, validators, strategies
        ml-detector, adaptive-validator
        patterns, patterns-extended
        concept-detector, trainierte Gewichte
      tests/llm-security
      benchmarks
      docs: Katalog, Strategien, Playbook
    Beat Architekt
      App: index.html, assets, bridge
      Tests: 27 Specs, 160 Tests
      Deploy: Relay, IPFS, Firebase
      Doku und Roadmap
    Weitere Demos
      canvas, workers, ivdj, xdj-hardware
    Werkzeuge
      hosttech-ddns
      claude-api-python
      research
    CI und Automatisierung
      build.yml: Bauen, Artifact, Pages-Repo
      security-validation.yml
      beat-architekt-tests.yml
      research-report.yml, skills.yml
    Claude-Skills
      build-html, lint-source, format-source
      steward, babysit, dco-resolver
      skill-generator, detector-release-gate, research-refresh
```

## Zahlen

| Bereich | Dateien | Zeilen |
| --- | --- | --- |
| LLM-Security-Modul | 14 | 3'795 |
| LLM-Security-Tests und Benchmarks | 16 | 3'659 |
| Forschungsdokumente | 15 | 3'795 |
| Beat Architekt: App | 17 | 20'765 |
| Beat Architekt: Tests | 38 | 7'452 |
| Beat Architekt: Deploy und Tools | 25 | 3'075 |
| Beat Architekt: Doku | 5 | 935 |
| Weitere Demos | 30 | 48'471 |
| Werkzeuge (tools) | 17 | 1'784 |
| CI-Workflows | 11 | 1'076 |
| Claude-Skills | 61 | 2'393 |

Module des LLM-Security-Pakets:

| Datei | Zeilen |
| --- | --- |
| `adaptive-validator.js` | 507 |
| `concept-detector.js` | 467 |
| `config.example.js` | 100 |
| `document-scanner.js` | 717 |
| `format-guard.js` | 166 |
| `index.js` | 47 |
| `ml-detector.js` | 327 |
| `patterns-extended.js` | 174 |
| `patterns.js` | 89 |
| `sanitizer.js` | 207 |
| `strategies.js` | 196 |
| `validators.js` | 163 |
