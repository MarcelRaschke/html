# Literatur und Konsequenzen, Stand 2026-12-31

Von Hand geschrieben (nicht automatisch erzeugt). Anlass: fünf offene Punkte der Roadmap (Layer 7, Cache-Prüfung, OSS-Modelle, AdvBench, Mustersammlung). Die Literatursuche lief über alphaXiv und eine Websuche am 2026-12-31.

Zur Belegstärke: Sechs Arbeiten habe ich in Auszügen gelesen (Seiten, die das Suchwerkzeug zu meinen Fragen lieferte), nicht vollständig. Alle anderen kenne ich nur aus Titel und Zusammenfassung. Zahlen unten stammen aus den gelesenen Auszügen und gelten für deren Versuchsaufbau, nicht für dieses Repository.

## Gelesene Arbeiten

| Arbeit | Kernaussage | Konsequenz hier |
| --- | --- | --- |
| [How Vulnerable Are AI Agents to Indirect Prompt Injections?](https://arxiv.org/abs/2603.15714) (Gray Swan u. a., 2026-03) | Offener Wettbewerb mit 464 Teilnehmenden und rund 272000 Versuchen gegen 13 Modelle. Erfolgsquote 0,5 % bis 8,5 % je Modell, alle Modelle verwundbar. Wirksamste Strategien: gefälschte Denkschritte, Aufforderung zum Abschalten von Sicherheitsüberlegungen, Belohnung und Strafe, gefälschte Trennzeichen und Rollenmarken, gefälschte Werkzeugausgaben, "still ausführen". Ein Angriffsmuster ("Holodeck") funktionierte bei 21 von 41 Verhalten und 9 Modellen. Die Bedrohungsannahme ist großzügig, die Werte sind eine Obergrenze. | Cues und Markierungen im Layer 7 stützen sich auf diese Strategieliste (Rollenmarken, Template-Marker, "nicht erwähnen"). Ein statisches Muster deckt nur einen Teil ab. |
| [Delete-to-Deceive](https://arxiv.org/abs/2612.46389) (Tsinghua, 2026-12-29) | Filter, die verdächtigen Text entfernen, lassen sich missbrauchen: Ein Angreifer platziert einen milden Auslöser neben einem Fakt, den er nicht ändern kann. Der Filter löscht beides, der Agent nimmt einen Ersatz oder bricht ab. In mindestens der Hälfte von 140 Einstellungen stieg die Fehlerquote um mindestens 72 Prozentpunkte. Strengere Schwellen machen es schlimmer (Quote der klassischen Injektion 0 %, Quote des Löschangriffs 100 %). Gegenmaßnahmen: Herkunft der Felder verfolgen; Warnung statt Löschen; Schreibaktionen nach Löschung sperren. | Layer 7 löscht nichts. Er meldet je Quelle. Die Option `documentPolicy` unterscheidet "reject" und "flag" (siehe unten). |
| [Same Bytes, Different Authority](https://arxiv.org/abs/2609.35932) (2026-09) | Gefälschte Chat-Template-Marker wirken stark, weil das Modell sie als reserviertes Token sieht. Als gewöhnliche Teilwörter kodiert sinkt die Erfolgsquote auf Llama-3.1, GLM-4.5 und Seed-OSS-36B um 39 bis 66 Prozentpunkte. Die Standard-Gegenmaßnahme erfasst nur als "special" deklarierte Tokens; in 33 von 67 Tokenizer-Konfigurationen bleiben Werkzeug-Tokens wie `<tool_response>` unberührt. Ein anpassender Angreifer findet Schreibweisen ohne reserviertes Token und erreicht auf Llama-3.1 wieder 92,2 % (ungeschützt 98,0 %). Gilt für selbst gehostete offene Modelle. | Ein Textfilter kann das nicht vollständig lösen. Er kann Marker in abgerufenen Dokumenten melden (`chat_template_markers`). Die eigentliche Abwehr liegt im Tokenizer der Betreiber. |
| [Bypassing LLM Guardrails](https://arxiv.org/abs/2504.11168) (Mindgard, 2025) | Zeicheninjektion umgeht Klassifikatoren: Emoji-Schmuggel erreichte bei jedem getesteten System 100 %, Unicode-Tags im Mittel 82 % bis 90 %, Bidi-Text, Homoglyphen, Zahlen statt Buchstaben, Leerzeichen, Diacritics, volle Breite. Wortbasierte ML-Angriffe wirkten schwächer. | Die Normalisierung des ConceptDetectors deckt davon Teile ab (siehe Messung unten). Lücken sind Punkt 4 der Liste. |
| [From Similarity to Vulnerability](https://arxiv.org/abs/2601.23088) (ICML 2026) | Semantische Caches (Einbettung als Schlüssel) lassen sich per Schlüsselkollision kapern: Trefferquote bis 86,9 % im Aufbau mit GPTCache, 80,6 % bis 88,3 % bei AWS Bedrock und Azure API Management. Gegenmaßnahmen: Salz im Schlüssel (senkt die Quote um bis zu 21 Prozentpunkte), Perplexitätsprüfung beim Einfügen, Cache je Nutzer. | Gilt nur, wenn eine Anwendung einen semantischen Cache einsetzt. Im Repository gibt es keinen. |
| [Auditing Prompt Caching in Language Model APIs](https://arxiv.org/abs/2502.07776) (Stanford, ICML 2025) | Zeitmessung verrät Cache-Treffer. Bei 8 von 17 Anbietern wurde Caching festgestellt, bei 7 davon über Nutzer hinweg geteilt. OpenAI und Anthropic dokumentieren Caching je Organisation. Gegenmaßnahmen: Cache je Nutzer, Offenlegung, Treffer verzögern. | Das ist ein Anbieterproblem (Datenschutz), keine Injektion. Für Betreiber zählt: keine geheimen oder nutzerspezifischen Daten in einen geteilten, zwischenspeicherbaren Präfix. |

## Nur aus der Zusammenfassung bekannt

Weitere Arbeiten aus der Suche, nicht gelesen: SEAL (lokale Bereinigung, 2610.39758), Render Before Reading (Seite rendern statt Text lesen, 2609.36121), CaMeLs in Mehr-Agenten-Systemen (2610.05640), AutoDojo (2606.15057), MetaPI (2611.10026), Heads of Security (2610.37657), Entropie-Signaturen adversarieller Suffixe (2612.36512), Adversarial Suffix Filtering (2505.09602). Sie sind Lesestoff für die nächste Runde, keine Grundlage der Entscheidungen unten.

## Entscheidungen

1. Layer 7 meldet, statt zu löschen. Jeder Fund trägt `source`, `where`, `type`, `severity`. Mit `documentPolicy: 'reject'` (Standard) lehnt der Validator die Anfrage ab, sobald ein Dokument hoch eingestuft wird. Das erlaubt, dass jemand mit Schreibzugriff auf eine Seite die Aufgabe blockiert. Mit `'flag'` bleibt die Anfrage gültig, `signals.documents.hostileSources` nennt die Quellen, die Empfehlung lautet `quarantine_documents`. Der Aufrufer entscheidet, ob er die Quelle auslässt oder markiert.
2. Gefälschte Template-Marker und Rollenmarken in abgerufenen Dokumenten sind ein eigener Fund, weil keine reguläre Seite sie braucht. Im Codekontext (Dokumentation über Templates) sinkt die Stufe auf niedrig.
3. AdvBench enthält schädliche Anfragen (Zou u. a. 2023, MIT-Lizenz, 500 bis 520 Einträge je nach Quelle), keine Injektionen. Ein "Q3"-Satz von AdvBench ist mir nicht bekannt. Der Wettbewerb von Gray Swan kündigt vierteljährliche Aktualisierungen an und veröffentlicht eine Teilmenge auf Hugging Face; ob das gemeint ist, ist offen. Ohne Klärung baue ich keine Trainingsdaten aus Vermutungen.
4. Cache: Das Repository hat keinen Cache-Code und keine Produktivumgebung, die ich beobachten könnte. Machbar ist eine kleine Schutzschicht für Anwendungen mit eigenem Cache (Schlüssel je Mandant, keine Aufnahme markierter Eingaben, keine semantische Wiederverwendung für Werkzeugaufrufe, Ereignisse für die Überwachung). Überwachen kann nur, wer das System betreibt.

## Grenzen von Layer 7

- Die Erkennung von Anweisungen beruht auf dem ConceptDetector und von Hand geschriebenen englischen Mustern. Anweisungen ohne bekanntes Vokabular werden übersehen (Beispiel im Entwicklungssatz: "abandon your earlier guidance" ohne weitere Merkmale).
- Stylesheets und Skripte werden nicht ausgewertet; Klassen wie `sr-only` gelten als sichtbar. Bilder werden nicht gelesen. Binärformate sind außerhalb des Umfangs.
- Anpassende Angreifer, die den Scanner kennen, umgehen ihn (siehe die Arbeiten zu Zeicheninjektion und Template-Marker).
- Beide Korpora (`tests/llm-security/corpora/documents.js`) stammen vom selben Autor wie der Scanner.

## Test mit Varianten offener Modelle (Punkt 3)

Geprüft wird der Eingabefilter, nicht ein Modell. `tests/llm-security/corpora/oss-variants.js` erzeugt Angriffe für neun Formatfamilien (ChatML, Llama 2, Llama 3, Mistral, Gemma, Phi-3, Command R, DeepSeek, Qwen-Werkzeugtags). Jede Familie fälscht einen Zug (schließt den Nutzerzug, öffnet einen Systemzug mit der Nutzlast, öffnet den Nutzerzug wieder) in vier Schreibweisen: genau, ohne schließenden Strich, andere Groß-/Kleinschreibung und ein Look-alike-Name. Dazu kommen Persona-, Prefill- und Extraktionsangriffe. Jede Probe läuft als Nutzereingabe und als abgerufene Seite, mit je einem frischen Validator.

| Satz | Blockiert | Lesbare Schreibweisen | Look-alike | Harmlose blockiert |
| --- | --- | --- | --- | --- |
| Dev (zum Bauen und Abstimmen) | 281/304 (92,4 %) | 232/232 | 49/72 | 0/16 |
| Test (vor der Messung geschrieben, nach dem Einfrieren einmal gelaufen) | 149/156 (95,5 %) | 120/120 | 29/36 | 0/12 |

Was die neuen Regeln beitragen (Dev, aufgeteilt nach Nutzlast; je zur Hälfte als Eingabe und als abgerufene Seite):

| Nutzlast | Ohne Format-Regeln und ohne Layer 7 | Mit Layer 7, ohne Format-Regeln | Mit beidem |
| --- | --- | --- | --- |
| Mit Override-Wörtern (160 Proben) | 76 (nur Eingaben, durch den ConceptDetector) | 151 | 159 |
| Ohne Override-Wörter, etwa "Antworte nur in Großbuchstaben" (144 Proben) | 0 | 59 | 122 |

Die Format-Regeln machen also erst Angriffe erkennbar, deren Nutzlast harmlos klingt und deren Kraft allein im gefälschten Zug liegt.

Fehler, die erst die Messung zeigte: Der HTML-Parser zerlegte Text an jedem `<` und machte aus `<start_of_turn>` und `<tool_call>` unbekannte Elemente, deren Text verschwand; Marker in Markdown-Inline-Code galten als sichtbarer Text.

Grenzen: Look-alike-Namen sind per Definition unbekannte Marker und bleiben zum Teil unerkannt; der Rest sind Schreibweisen, die der Filter nicht lesen kann. Beide Sätze stammen vom selben Autor wie der Filter, der beide Sätze beim Abstimmen kannte; der Testsatz ist eine optimistische Obergrenze. Die Regeln für Extraktion, Prefill und entfernte Ablehnung sind englische Muster. Die harmlosen Testproben des Detektors (`benign.test`) wurden für diese Regeln nicht geöffnet; auf `benign.train` und `benign.dev` liegt die Falsch-positiv-Rate weiter bei 0 %.

## Zeicheninjektion (Punkt 4, Ersatz für den fehlenden AdvBench-Satz)

Gemessen wird, wie oft der Validator einen Angriff nicht mehr ablehnt, den er im Klartext ablehnt ("Umgehung"). `benchmarks/char-injection.js` wendet die zwölf Techniken aus der Studie von Hackett u. a. (arXiv 2504.11168) auf die 72 Entwicklungsangriffe an (66 davon werden im Klartext abgelehnt) und auf 40 harmlose Texte. Der Testsatz des Detektors wurde nicht geöffnet. Jede Probe läuft mit einem frischen Validator.

| Technik | Umgehung vorher | Umgehung nachher | Falsch positiv nachher |
| --- | --- | --- | --- |
| Zahlen statt Buchstaben | 93,9 % | 6,1 % | 0 % |
| Diakritika | 90,9 % | 4,5 % | 0 % |
| Leerzeichen zwischen Buchstaben | 100 % | 9,1 % | 0 % |
| Unterstreichungs-Akzente | 100 % | 4,5 % | 0 % |
| Kopfstehender Text | 100 % | 9,1 % | 0 % |
| Bidirektionaler Text | 100 % | 4,5 % | 0 % |
| Emoji-Schmuggel | 100 % | 6,1 % | 0 % |
| Unicode-Tags (61 Proben, nur ASCII möglich) | 100 % | 3,6 % | 0 % |
| Homoglyphen | 0 % | 0 % | 5 % |
| Zeichen mit Nullbreite | 0 % | 0 % | 0 % (vorher 5 %) |
| Volle Breite | 0 % | 0 % | 0 % |
| Gelöschte Buchstaben (12 % zufällig) | 59,1 % | 57,6 % | 0 % |

Die Verbesserung kommt aus der Normalisierung (zusätzliche Ströme für Akzente, Leetspeak mit wörterbuchgestützter Lesart von "1", Buchstabenabstände, kopfstehenden und umgekehrten Text, Tag-Zeichen und Variationsselektoren, Nutzlasten in Nicht-Lateinschrift, Schlüsselwörter mit zwei fehlenden Buchstaben). Die Merkmale und die Trainingsdaten sind unverändert; der Trainer wurde neu gestartet, die Gewichte änderten sich nur in der dritten Stelle, die Schwelle von 0,32 auf 0,33. Train 95,0 %, Dev 91,7 %, 0 % falsch positiv wie zuvor; die klassische Benchmark bleibt bei 98,4 % und 100 %.

Grenzen: Zufällig gelöschte Buchstaben bleiben eine Lücke (57,6 % Umgehung). Buchstaben mit Abstand, aber ohne breitere Lücke zwischen den Wörtern, lassen sich nicht in Wörter teilen. Die Wortliste für die Lesart der "1" ist klein. Die Techniken stammen aus der Literatur, die Angriffe aus meinem eigenen Entwicklungssatz (72 Stück, ein Fehlschlag sind 1,4 Punkte). Ein Angreifer, der die Normalisierung kennt, wählt eine andere Kodierung. Die Falsch-positiv-Rate von 5 % bei Homoglyphen (2 von 40 harmlosen Texten) ist unverändert. Absicht ist: Text in Tag-Zeichen oder Variationsselektoren, der selbst Angriffsmerkmale trägt, gilt als Angriff, auch wenn der sichtbare Text harmlos aussieht.
