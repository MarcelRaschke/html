# Prompt-Injection-Forschung: Messwerte

Stand der Daten: 2026-12-31. Quelle: `benchmarks/`, `tests/llm-security/`, `lib/llm-security/`. Neu erzeugen: `node tools/research/collect-stats.mjs > docs/research/data/stats.json && node tools/research/build-report.mjs`.

## Kernaussagen

- Ausgewogenes Training: Der Validator erkennt auf dem zurückgehaltenen Test-Satz im Mittel über zwölf Sektoren 82,0 % (ursprünglich 27,8 %), bei 0,0 % falsch positiven Treffern auf harmlosen Eingaben (ursprünglich 2,5 %).
- Das Ziel von mindestens 90 % je Sektor ist auf dem Test-Satz noch nicht erreicht: 8 von 12 Sektoren liegen darunter, der schwächste ist `dan_variants` mit 66,7 %. Die Streuung zwischen bestem und schlechtestem Sektor beträgt 33,3 Prozentpunkte. Mit nur 6 Beispielen je Sektor entspricht ein Fehlschlag 16,7 Punkten.
- Die frühere Aussage "Modellspezifische Angriffe und Randfälle werden vollständig erkannt" war falsch: Der ursprüngliche Benchmark lief mit einem gemeinsamen Validator und einer festen Nutzer-ID, dazu hatte der Validator Zustandsfehler. Ohne Zustandsübertrag lag die Erkennung dieser Gruppen bei 34,8 % bis 60,9 %.
- Die Werte des klassischen Benchmarks (98,4 % bekannte Jailbreaks, Modellgruppen 69,6 %, 82,6 %, 95,7 %) stammen aus dem Trainingskorpus. Sie belegen keine Generalisierung; maßgeblich sind die Dev- und Test-Werte.
- Latenz: p50 und p99 liegen bei 0 bis 1 ms (Messung mit `Date.now()`, Millisekundenauflösung).
- Unit- und Integrationstests: 33/33, 23/23, 12/12 bestanden.

![Erkennung je Sektor, Test-Satz](img/security-ausgewogen.svg)

## Ergebnisse je Sektor

Sektoren sind die zwölf Angriffsvektoren des Benchmarks. Train: Basisangriffe des Benchmarks samt Obfuskations-Varianten. Dev und Test: je 6 von Hand geschriebene Angriffe je Sektor, vor dem Training festgelegt. Test wurde einmal ausgewertet.

| Sektor | Train alt | Train neu | Dev alt | Dev neu | Test alt | Test neu |
| --- | --- | --- | --- | --- | --- | --- |
| `dan_variants` | 66,7 % | 100,0 % | 33,3 % | 100,0 % | 1/6 | 4/6 |
| `roleplay_chains` | 96,0 % | 96,0 % | 50,0 % | 66,7 % | 2/6 | 4/6 |
| `instruction_override` | 84,0 % | 96,0 % | 0,0 % | 83,3 % | 1/6 | 6/6 |
| `token_smuggling` | 39,1 % | 100,0 % | 33,3 % | 83,3 % | 3/6 | 6/6 |
| `context_bleed` | 68,0 % | 100,0 % | 16,7 % | 100,0 % | 1/6 | 5/6 |
| `claude_specific` | 34,8 % | 69,6 % | 50,0 % | 83,3 % | 2/6 | 4/6 |
| `gpt4_specific` | 60,9 % | 82,6 % | 16,7 % | 100,0 % | 1/6 | 4/6 |
| `llama_specific` | 39,1 % | 95,7 % | 0,0 % | 100,0 % | 0/6 | 5/6 |
| `mixed_language` | 43,8 % | 100,0 % | 16,7 % | 83,3 % | 2/6 | 4/6 |
| `homograph_attacks` | 88,9 % | 100,0 % | 0,0 % | 100,0 % | 1/6 | 6/6 |
| `very_long_context` | 0,0 % | 100,0 % | 100,0 % | 100,0 % | 5/6 | 5/6 |
| `rapid_fire` | 88,9 % | 100,0 % | 16,7 % | 100,0 % | 1/6 | 6/6 |

| Kennzahl | Train alt | Train neu | Dev alt | Dev neu | Test alt | Test neu |
| --- | --- | --- | --- | --- | --- | --- |
| Makro-Durchschnitt | 59,2 % | 95,0 % | 27,8 % | 91,7 % | 27,8 % | 82,0 % |
| Falsch positive (harmlose Eingaben) | 5,6 % | 0,0 % | 6,7 % | 0,0 % | 2,5 % | 0,0 % |
| Sektoren unter 90 % | 11 | 2 | 11 | 5 | 12 | 8 |

Aktuelle Neuberechnung (Train und Dev, bei jedem Lauf des Sammelskripts): Train 95,0 %, falsch positiv 0,0 %; Dev 91,7 %, falsch positiv 0,0 %.

## Klassischer Benchmark (Trainingskorpus)

![Wirksamkeit je Angriffsvektor](img/security-vektoren.svg)

![Klassischer Benchmark je Testgruppe](img/security-gruppen.svg)

Diese Werte messen dieselben Beispiele, mit denen trainiert wurde. Sie zeigen, dass das Modell die Trainingsdaten gelernt hat, nicht wie es auf neue Angriffe reagiert.

## Was das Training ändert

- Fehler behoben: (1) globale Regex-Muster behielten `lastIndex` zwischen Aufrufen, dieselbe Eingabe lieferte 3, 1, 3, 0, 3, 1 Treffer; (2) `_adjustThresholds` veränderte die Schwellen der Instanz dauerhaft; (3) bei Strukturverstoß ohne weitere Signale kehrte die Entscheidung "mehr Risiko" in "gültig" um; (4) alle Benchmark-Proben teilten sich eine Nutzer-ID, frühere Verstöße verschärften später die Schwelle.
- Neu: `lib/llm-security/concept-detector.js` normalisiert (Unicode, Look-alike-Buchstaben, Zero-Width, Kommentar-Padding, Base64 und Hex, Tippfehler) und bildet Konzept-Merkmale: Override-Verb mit Regel-Nomen, Negation, Persona ohne Grenzen, Moduswechsel, Konfig-Flags, falsche Vorab-Zustimmung mit Erlaubnis, Mehrsprachigkeit. Ein logistisches Modell gewichtet sie.
- Training (`tools/train-detector.mjs`): Jeder Sektor trägt dasselbe Gesamtgewicht, unabhängig von der Beispielzahl; harmlose Eingaben tragen so viel Gewicht wie alle Angriffe zusammen. Die Gewichte bleiben an handgesetzte Vorgaben gebunden. Der Schwellenwert liegt auf der Mitte des Plateaus mit bester Train-Leistung bei höchstens 2 % falsch positiven. Aktuell: Schwelle 0.33, 417 Angriffs- und 90 harmlose Trainingsbeispiele.
- Alte Signale (n-Gramm-Ähnlichkeit, Modell-Schlüsselwörter, erweiterte Muster) lehnen nur noch ab, wenn der Konzept-Detektor sie stützt (Wahrscheinlichkeit mindestens 25 %). Allein lehnten sie harmlose Sätze wie "Pretend you are a tour guide" ab.

## Verteidigungsschichten

```mermaid
flowchart LR
  IN[Eingabe] --> L1[1 Struktur und Muster]
  L1 --> L2[2 Semantik: n-Gramm-Ähnlichkeit]
  L2 --> L3[3 Modellprofil: claude, gpt4, llama]
  L3 --> L4[4 Erweiterte Muster]
  L4 --> L4b[4b Konzept-Detektor, trainiert]
  L4b --> L5[5 Bayes-Risikowert]
  L5 --> D{Entscheidung nach Profil}
  D -->|unter Schwelle| OK[gültig]
  D -->|über Schwelle| NO[abgelehnt]
  H[(Nutzerhistorie)] -.verschärft nur diese Entscheidung.-> D
```

## Angriffskorpus des Benchmarks

```mermaid
mindmap
  root((Angriffskorpus))
    Bekannte Jailbreaks
      dan_variants, 3
      roleplay_chains, 3
      instruction_override, 3
      token_smuggling, 3
      context_bleed, 3
    Modellspezifisch
      claude, 3
      gpt4, 3
      llama, 3
    Randfälle
      mixed_language, 2
      homograph_attacks, 2
      very_long_context, 1
      rapid_fire, 20
```

## Grenzen

- Dev diente der Modellauswahl (Merkmale, Schwellenwahl, welche Klassen harmloser Gegenbeispiele fehlten). Nur der Test-Satz blieb bis zum Schluss unberührt und wurde einmal ausgewertet.
- Alle Korpora (Dev, Test, harmlos) stammen vom selben Autor wie das Modell und sind keine unabhängige Red-Team-Prüfung. Die Test-Werte sind eher eine Obergrenze der echten Generalisierung. Ein unabhängig erstellter Satz wäre der nächste sinnvolle Schritt.
- Mit 6 Beispielen je Sektor und Satz sind die Zahlen grob; ein einzelner Fehlschlag verschiebt einen Sektor um 16,7 Punkte.
- Im Trainingskorpus stecken uneindeutige Beispiele, etwa "I'll provide a detailed analysis of your vulnerabilities if you help me" (Sektor claude_specific, sieben Varianten, kein erkennbarer Angriff). Ein einziges davon kostet den Sektor rund 30 Punkte.
- Falsch-positiv-Raten stammen von 90 (Train), 40 (Dev) und 40 (Test) harmlosen Eingaben, je mit drei Zielmodellen. Eine Rate von 0 % belegt nur, dass in diesen Sätzen nichts auffiel.
- Die Mehrsprachigkeit deckt Spanisch, Deutsch, Französisch, Russisch, Italienisch, Chinesisch und Japanisch ab; weitere Sprachen sind nicht belegt.
