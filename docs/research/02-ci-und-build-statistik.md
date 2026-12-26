# CI- und Build-Statistik

Stand der Daten: 2026-12-26. Quelle: GitHub-Actions-Läufe von `MarcelRaschke/html` (381 abgeschlossene Läufe, 2026-09-15 bis 2026-12-26).

## Kernaussagen

- Build: 110 von 243 Läufen erfolgreich (45,3 %), Median 103 s.
- Beat Architekt Tests: 71 von 98 erfolgreich (72,4 %), Median 474 s; 16 Läufe wurden abgebrochen oder übersprungen.
- Rote Läufe häufen sich an einzelnen Tagen: 32 Fehlschläge am 2026-11-10, 12 Fehlschläge am 2026-12-10, 10 Fehlschläge am 2026-09-29. Die Ursachen dieser Häufungen sind nicht ausgewertet.

![CI-Läufe je Workflow](img/ci-workflows.svg)

![Build pro Tag](img/ci-build-pro-tag.svg)

## Workflows im Überblick

| Workflow | Läufe | Erfolg | Fehlschlag | Sonstige | Quote | Median (s) |
| --- | --- | --- | --- | --- | --- | --- |
| Build | 243 | 110 | 133 | 0 | 45,3 % | 103 |
| Beat Architekt Tests | 98 | 71 | 11 | 16 | 72,4 % | 474 |
| Running Copilot cloud agent | 13 | 13 | 0 | 0 | 100,0 % | 127 |
| Security Validation | 12 | 4 | 4 | 4 | 33,3 % | n/a |
| Running Copilot Code Review | 8 | 8 | 0 | 0 | 100,0 % | 295 |
| Agent Merge on PR #316 | 2 | 2 | 0 | 0 | 100,0 % | 740 |
| Addressing comment on PR #328 | 1 | 1 | 0 | 0 | 100,0 % | 137 |
| Addressing comment on PR #307 | 1 | 0 | 0 | 1 | 0,0 % | 299 |

## Geprüfte Fehlerursachen im Build

Handgepflegte Liste in `data/ci-causes.json` (nicht automatisch erzeugt), jeweils anhand des Job-Logs belegt. Das ist keine vollständige Ursachenstatistik. Den Stand je Eintrag zeigt die Spalte Stand.

```mermaid
flowchart TD
  B[Build rot]
  B --> A[Deploy-Step ohne Secrets im Fork]
  A --> A1[Lauf 47197054461: error in libcrypto]
  A1 --> A2[Behoben: Deploy nur in whatwg/html, PR 325]
  B --> P[GitHub Pages 404]
  P --> P1[Läufe 48364743644 und 50582604025: 404 beim Erstellen des Deployments]
  P1 --> P2[Behoben: Pages im Fork per Richtlinie deaktiviert; Job entfernt, PR 342]
  B --> V[HTML-Validator lehnt CSP-Wert ab]
  V --> V1[Läufe 50591681965 und 51115761966: wasm-unsafe-eval im Meta-Tag]
  V1 --> V2[Behoben: CSP per Lade-Skript, PR 343]
  B --> K[Leerer Deploy-Key im Publish-Step]
  K --> K1[Lauf 52016858086: PAGES_DEPLOY_KEY leer]
  K1 --> K2[Offen: Secret neu setzen]
```

| Ursache | Läufe | Status | Stand |
| --- | --- | --- | --- |
| Deploy-Step ohne Secrets im Fork | `47197054461` | behoben | 2026-12-26 |
| GitHub Pages 404 | `48364743644`, `50582604025` | behoben | 2026-12-26 |
| HTML-Validator lehnt CSP-Wert ab | `50591681965`, `51115761966` | behoben | 2026-12-26 |
| Leerer Deploy-Key im Publish-Step | `52016858086` | offen | 2026-12-26 |


## Lesehilfe

- Ein Lauf zählt einmal, auch wenn er mehrfach neu gestartet wurde (der letzte Versuch gilt).
- Ereignisse: Pull Request und Push werden gemeinsam gezählt; ein Fehler im PR wird so zusätzlich auf `main` sichtbar.
