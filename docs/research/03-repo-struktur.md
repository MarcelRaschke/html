# Repo-Struktur der eigenen Arbeit

Stand der Daten: 2026-12-26. Das Repository ist ein Fork des HTML-Standards (`source` und Build-Dateien stammen von WHATWG). Hier steht nur die eigene Arbeit.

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
      tests/llm-security
      benchmarks
      docs: Katalog, Strategien, Playbook
    Beat Architekt
      App: index.html, assets, bridge
      Tests: 26 Specs, 152 Tests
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
    Claude-Skills
      build-html, lint-source, format-source
      steward, babysit, dco-resolver
```

## Zahlen

| Bereich | Dateien | Zeilen |
| --- | --- | --- |
| LLM-Security-Modul | 10 | 2'187 |
| LLM-Security-Tests und Benchmarks | 6 | 1'990 |
| Forschungsdokumente | 12 | 3'088 |
| Beat Architekt: App | 17 | 20'597 |
| Beat Architekt: Tests | 37 | 7'142 |
| Beat Architekt: Deploy und Tools | 25 | 3'064 |
| Beat Architekt: Doku | 4 | 765 |
| Weitere Demos | 30 | 48'471 |
| Werkzeuge (tools) | 16 | 1'662 |
| CI-Workflows | 10 | 1'019 |
| Claude-Skills | 32 | 1'239 |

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
