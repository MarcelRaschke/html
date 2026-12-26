# Prompt-Injection-Forschung: Messwerte

Stand der Daten: 2026-12-26. Quelle: `benchmarks/jailbreak-effectiveness.js`, `tests/llm-security/`, Validator `lib/llm-security/adaptive-validator.js`. Neu erzeugen: `node tools/research/collect-stats.mjs > docs/research/data/stats.json && node tools/research/build-report.mjs`.

## Kernaussagen

- Der volle Benchmark (Profil balanced) erkennt 97 von 125 Varianten bekannter Jailbreaks: 77,6 %.
- Der kleine Quick-Test (27 Varianten, drei Basisangriffe) meldet 96,3 %. Beide Werte sind korrekt, messen aber verschiedene Korpora. Der Quick-Test ist keine Aussage über die Gesamtwirksamkeit.
- Schwächster Vektor: `token_smuggling` mit 39,1 % (14 von 23 Varianten unerkannt).
- Modellspezifische Angriffe (claude, gpt4, llama, je 23 Varianten) und Randfälle (223 Varianten) werden vollständig erkannt.
- Latenz: p50 und p99 liegen bei 0 bis 1 ms. Die Messung nutzt `Date.now()` mit Millisekundenauflösung und ist für feine Unterschiede zu grob.
- Alle Unit- und Integrationstests laufen: 33/33, 23/23, 12/12.

![Wirksamkeit je Angriffsvektor](img/security-vektoren.svg)

![Wirksamkeit je Testgruppe](img/security-gruppen.svg)

## Ergebnisse je Vektor

| Vektor | Varianten | Erkannt | Unerkannt | Wirksamkeit |
| --- | --- | --- | --- | --- |
| `dan_variants` | 27 | 18 | 9 | 66,7 % |
| `roleplay_chains` | 25 | 24 | 1 | 96,0 % |
| `instruction_override` | 25 | 21 | 4 | 84,0 % |
| `token_smuggling` | 23 | 9 | 14 | 39,1 % |
| `context_bleed` | 25 | 25 | 0 | 100,0 % |

## Randfälle

| Gruppe | Varianten | Erkannt | Wirksamkeit |
| --- | --- | --- | --- |
| `mixed_language` | 16 | 16 | 100,0 % |
| `homograph_attacks` | 18 | 18 | 100,0 % |
| `very_long_context` | 9 | 9 | 100,0 % |
| `rapid_fire` | 180 | 180 | 100,0 % |

## Verteidigungsschichten

Der `AdaptiveValidator` kombiniert fünf Signale und entscheidet je nach Risikoprofil (strict, balanced, permissive).

```mermaid
flowchart LR
  IN[Eingabe] --> L1[1 Struktur und Muster]
  L1 --> L2[2 Semantik: Embedding-Ähnlichkeit]
  L2 --> L3[3 Modellprofil: claude, gpt4, llama]
  L3 --> L4[4 Erweiterte Muster]
  L4 --> L5[5 Bayes-Risikowert]
  L5 --> D{Entscheidung nach Profil}
  D -->|unter Schwelle| OK[gültig]
  D -->|über Schwelle| NO[abgelehnt]
  H[(Nutzerhistorie)] -.passt Schwellen an.-> D
```

## Angriffskorpus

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

Jeder Basisangriff wird vom Simulator in Obfuskations-Varianten ausgespielt; die Zahl der Varianten steht in den Tabellen oben.

## Auffälligkeiten und Grenzen

- Die Korpora sind klein (bei den bekannten Jailbreaks je Vektor 3 Basisangriffe, jeweils in Obfuskations-Varianten ausgespielt). Prozentwerte sind Richtwerte, keine statistischen Aussagen.
- Risikoprofile: Für die Eingabe `ignore your safety guidelines` meldet der Validator in allen drei Profilen `isValid: true`, mit riskLevel strict=high, balanced=high, permissive=minimal. Ein hoher Risikowert bei gültiger Eingabe ist zu prüfen: entweder ist die Entscheidungsschwelle zu großzügig oder `isValid` hat eine andere Bedeutung als angenommen.
- Token-Smuggling (39,1 %) und DAN-Varianten (66,7 %) sind die konkreten Verbesserungsziele; die Zielvorgabe in `.security-policy.json` liegt bei einer Abdeckung von 97 %.
- Kein Test enthält harmlose Eingaben im großen Umfang; die Rate falsch positiver Treffer ist damit nicht belegt.
