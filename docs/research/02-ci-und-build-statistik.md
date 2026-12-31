# CI- und Build-Statistik

Stand der Daten: 2026-12-31. Quelle: GitHub-Actions-Läufe von `MarcelRaschke/html` (441 abgeschlossene Läufe, 2026-09-15 bis 2026-12-31).

## Kernaussagen

- Build: 133 von 273 Läufen erfolgreich (48,7 %), Median 106 s.
- Beat Architekt Tests: 77 von 104 erfolgreich (74,0 %), Median 526 s; 16 Läufe wurden abgebrochen oder übersprungen.
- Rote Läufe häufen sich an einzelnen Tagen: 32 Fehlschläge am 2026-11-10, 12 Fehlschläge am 2026-12-10, 10 Fehlschläge am 2026-09-29. Die Ursachen dieser Häufungen sind nicht ausgewertet.

![CI-Läufe je Workflow](img/ci-workflows.svg)

![Build pro Tag](img/ci-build-pro-tag.svg)

## Workflows im Überblick

| Workflow | Läufe | Erfolg | Fehlschlag | Sonstige | Quote | Median (s) |
| --- | --- | --- | --- | --- | --- | --- |
| Build | 273 | 133 | 135 | 5 | 48,7 % | 106 |
| Beat Architekt Tests | 104 | 77 | 11 | 16 | 74,0 % | 526 |
| Security Validation | 20 | 12 | 4 | 4 | 60,0 % | 27 |
| Running Copilot cloud agent | 13 | 13 | 0 | 0 | 100,0 % | 233 |
| Skills | 10 | 10 | 0 | 0 | 100,0 % | 15 |
| Running Copilot Code Review | 8 | 8 | 0 | 0 | 100,0 % | 295 |
| Research Report | 6 | 6 | 0 | 0 | 100,0 % | 52 |
| Agent Merge on PR #316 | 2 | 2 | 0 | 0 | 100,0 % | 740 |

## Geprüfte Fehlerursachen im Build

Handgepflegte Liste in `data/ci-causes.json` (nicht automatisch erzeugt), jeweils anhand des Job-Logs belegt. Das ist keine vollständige Ursachenstatistik. Den Stand je Eintrag zeigt die Spalte Stand.

```mermaid
flowchart TD
  B[Build rot oder nicht gelaufen]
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
  K --> K1[Läufe 52016858086 und 52019285477: PAGES_DEPLOY_KEY leer, Fehler error in libcrypto im Step Publish to Pages repo]
  K1 --> K2[Offen: Seit PR 349 warnt der Step statt zu scheitern, das Secret ist weiter leer und muss neu gesetzt werden]
  B --> R[Build auf dem Auto-PR läuft nicht an]
  R --> R1[Läufe 52019371446, 52053965139, 52300284899, 52495419693 und 52507329989: Konklusion action_required ohne Jobs, ausgelöst vom Bot github-actions auf research/auto-update]
  R1 --> R2[Offen: Läufe im Actions-Tab freigeben, oder den Refresh als eigenen PR einreichen, dessen Build normal läuft]
```

| Ursache | Läufe | Status | Stand |
| --- | --- | --- | --- |
| Deploy-Step ohne Secrets im Fork | `47197054461` | behoben | 2026-12-26 |
| GitHub Pages 404 | `48364743644`, `50582604025` | behoben | 2026-12-26 |
| HTML-Validator lehnt CSP-Wert ab | `50591681965`, `51115761966` | behoben | 2026-12-26 |
| Leerer Deploy-Key im Publish-Step | `52016858086`, `52019285477` | offen | 2026-12-29 |
| Build auf dem Auto-PR läuft nicht an | `52019371446`, `52053965139`, `52300284899`, `52495419693`, `52507329989` | offen | 2026-12-29 |


## Lesehilfe

- Ein Lauf zählt einmal, auch wenn er mehrfach neu gestartet wurde (der letzte Versuch gilt).
- Ereignisse: Pull Request und Push werden gemeinsam gezählt; ein Fehler im PR wird so zusätzlich auf `main` sichtbar.
