# Forschungsdaten des Repositories

Berichte, Mindmaps und Grafiken zur eigenen Arbeit. Alle Zahlen stammen aus `data/stats.json`, erzeugt am 2026-12-29.

| Bericht | Inhalt |
| --- | --- |
| [01 Sicherheitsforschung](01-sicherheitsforschung.md) | Jailbreak-Benchmark, Vektoren, Schichten, Grenzen |
| [02 CI und Build](02-ci-und-build-statistik.md) | Erfolgsquoten, Laufzeiten, geprüfte Fehlerursachen |
| [03 Repo-Struktur](03-repo-struktur.md) | Mindmap und Umfang der eigenen Bereiche |
| [04 Beat Architekt](04-beat-architekt.md) | Tests, Roadmap-Phasen |
| [05 Literatur Q4 2026](05-literatur-q4-2026.md) | Von Hand: Forschungsstand zu indirekter Injektion, Caches, offenen Modellen; Entscheidungen |
| [Dashboard](dashboard.html) | Dieselben Daten interaktiv, eine Datei ohne Abhängigkeiten |

## Neu erzeugen

```bash
node tools/research/collect-stats.mjs > docs/research/data/stats.json && node tools/research/build-report.mjs
```

Das Sammelskript braucht Node 20 und für die CI-Daten eine angemeldete `gh`-CLI (ohne CI: `--no-ci`). Der Benchmark läuft offline.

## Aktuell halten

Der Workflow `.github/workflows/research-report.yml` erzeugt Daten und Berichte neu: wöchentlich (montags 04:17 UTC), manuell (Actions, Run workflow) und bei Änderungen an `lib/llm-security`, `benchmarks`, `tests/llm-security`, den Beat-Architekt-Specs und `tools/research`. Das Ergebnis liegt als Artifact `research-report` vor und wird als Pull Request auf dem Branch `research/auto-update` vorgeschlagen. Damit der PR automatisch entsteht, muss unter Settings > Actions > General die Option "Allow GitHub Actions to create and approve pull requests" an sein; sonst bleibt der Branch bestehen und die Warnung im Lauf nennt den Grund.

Von Hand gepflegt (nicht automatisch erzeugt) sind nur `data/ci-causes.json`, `05-literatur-q4-2026.md` und die Texte in `tools/research/build-report.mjs`.

Da Zeitstempel und Latenzwerte bei jedem Lauf schwanken, entsteht wöchentlich ein Update-PR, auch wenn sich inhaltlich wenig ändert.

## Methodik und Grenzen

- Sicherheitswerte stammen aus dem eigenen Benchmark mit kleinen Korpora; sie belegen keine Wirksamkeit gegen echte Angreifer.
- CI-Werte zählen Läufe, nicht Ursachen. Die Ursachenübersicht ist handverlesen und belegt.
- Zeilenzahlen sind ein grobes Umfangsmaß, kein Qualitätsmaß.
