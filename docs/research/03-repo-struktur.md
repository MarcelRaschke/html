# Repo-Struktur der eigenen Arbeit

Stand der Daten: 2026-12-29. Das Repository ist ein Fork des HTML-Standards (`source` und Build-Dateien stammen von WHATWG). Hier steht nur die eigene Arbeit.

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
| LLM-Security-Modul | 12 | 2'614 |
| LLM-Security-Tests und Benchmarks | 10 | 2'671 |
| Forschungsdokumente | 14 | 4'661 |
| Beat Architekt: App | 17 | 20'765 |
| Beat Architekt: Tests | 38 | 7'452 |
| Beat Architekt: Deploy und Tools | 25 | 3'075 |
| Beat Architekt: Doku | 5 | 935 |
| Weitere Demos | 30 | 48'471 |
| Werkzeuge (tools) | 17 | 1'779 |
| CI-Workflows | 11 | 1'067 |
| Claude-Skills | 61 | 2'393 |

Module des LLM-Security-Pakets:

| Datei | Zeilen |
| --- | --- |
| `adaptive-validator.js` | 424 |
| `concept-detector.js` | 344 |
| `config.example.js` | 100 |
| `index.js` | 34 |
| `ml-detector.js` | 327 |
| `patterns-extended.js` | 174 |
| `patterns.js` | 89 |
| `sanitizer.js` | 207 |
| `strategies.js` | 196 |
| `validators.js` | 163 |
