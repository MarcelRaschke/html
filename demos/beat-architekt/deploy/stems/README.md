# Stem-Trennung (Phase 52): Modell, Export, Prüfung

Beat Architekt trennt eine Audiodatei im Browser in Drums, Bass, Rest (other) und Vocals. Das Modell ist HTDemucs von Meta, ausgeführt mit ONNX Runtime Web. Dieses Verzeichnis enthält alles, was für die Herkunft und die Prüfung des Modells nötig ist. Zur Laufzeit der App wird davon nichts gebraucht.

## Entscheidung: Browser statt Dienst

Die Roadmap ließ zwei Varianten offen: Browser mit WebGPU oder ein Dienst im Compose-Stack auf einer GPU-Maschine. Gewählt ist der Browser.

- Datenschutz: Das Audio verlässt das Gerät nicht. Es gibt keine neue Übermittlung, also keinen neuen Eintrag unter `transfers` im Datenregister und keinen Auftragsverarbeiter.
- Betrieb: Es läuft kein weiterer Dienst, der gepflegt, abgesichert und hinter den Reverse Proxy gelegt werden müsste.
- Preis: Modell (90,6 MB) und Runtime (28,8 MB WASM) werden erst nach Klick auf Trennen geladen.
- Grenze: Ohne WebGPU ist die Trennung langsam (siehe Messung). Die App sagt das klar und startet die CPU-Variante nur auf ausdrücklichen Klick. Eine Attrappe gibt es nicht.

Die GPU-Laufzeit lässt sich auf der Entwicklungsmaschine nicht messen (keine GPU). Sie ist mit `tools/stem-sdr.cjs` auf dem eigenen Rechner zu messen (Abschnitt Eigene Produktionen). Hier gemessen sind nur die CPU-Variante und die Gleichheit der Ergebnisse auf WebGPU (SwiftShader).

## Herkunft und Lizenz

| Angabe | Wert |
|---|---|
| Modell | HTDemucs (Hybrid Transformer Demucs), Checkpoint `955717e8-8726e21a`, 4 Quellen (drums, bass, other, vocals) |
| Quelle des Checkpoints | `https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th` (offizielle Meta-Veröffentlichung, Projekt facebookresearch/demucs) |
| SHA-256 des Checkpoints | `8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4` (die ersten acht Stellen stehen im Dateinamen) |
| Größe des Checkpoints | 84.141.911 Bytes, 41.984.456 Parameter, Gewichte als fp16 |
| Lizenz | MIT, Copyright Meta Platforms, Inc. und Tochtergesellschaften (Text in `THIRD-PARTY-NOTICES.md`) |
| ONNX-Modell | `htdemucs-955717e8.onnx`, 90.561.750 Bytes, SHA-256 `37b1cae2aa02467360b4d0938d6e83a4fd0a5c533d0f885a8409ca3ca8220e01` |
| Ablage | GitHub-Release `beat-architekt-stems-htdemucs-955717e8` in MarcelRaschke/html, Asset `htdemucs-955717e8.onnx`; nicht im Git-Verlauf |
| Runtime | onnxruntime-web 1.31.1 (MIT, Microsoft), selbst gehostet unter `assets/vendor/onnxruntime-web-1.31.1/` (nicht im Git-Verlauf), SRI in `index.html` |

Die Lizenz deckt Code und Gewichte des Projekts ab. Rechte an den Trainingsdaten sind damit nicht geklärt; wer die Stems kommerziell verwendet, prüft das für sich. Die Stems der App tragen die KI-Kennzeichnung nach Art. 50 des EU AI Act.

## Schnittstelle des ONNX-Modells

STFT und ISTFT lassen sich nicht nach ONNX exportieren; sie laufen in der App (JavaScript, `stwSpec` und `stwIspec` in `index.html`) und sind in `stems_ref.py` als numpy-Referenz nachgebaut. Der Graph enthält nur den neuronalen Kern.

| Eingabe | Form | Inhalt |
|---|---|---|
| `mix` | 1 x 2 x 343980 | Segment (7,8 s bei 44,1 kHz), normiert mit Mittelwert und Standardabweichung des Mono-Signals |
| `spec` | 1 x 4 x 2048 x 336 | STFT (NFFT 4096, Hop 1024, Hann, 1/sqrt(NFFT)) als Kanäle: links re, links im, rechts re, rechts im |

| Ausgabe | Form | Inhalt |
|---|---|---|
| `spec_out` | 1 x 4 x 4 x 2048 x 336 | Spektrogramm je Stem (gleiche Kanalordnung); Eingang der ISTFT |
| `wave_out` | 1 x 4 x 2 x 343980 | Zeitbereichszweig je Stem; wird zum ISTFT-Ergebnis addiert |

Ganze Dateien trennt die App wie `demucs.apply` mit `shifts=0`, `split=True`, `overlap=0.25`: Segmente mit dreieckiger Gewichtung, Ränder mit den Nachbarsamples aufgefüllt.

Die fp32-Gewichte mit mindestens 1024 Elementen liegen als fp16 im Modell (wie im Checkpoint) und werden im Graphen per Cast in fp32 gerechnet. Das halbiert die Dateigröße (174 MB auf 90,6 MB), ohne Werte zu ändern: 145 von 146 Gewichtsblöcken sind bitgleich mit dem Checkpoint, der größte relative Fehler eines Blocks liegt bei 1,9e-4.

## Dateien einrichten (Entwicklung, CI, Betrieb)

```bash
cd demos/beat-architekt/deploy/stems && npm ci          # onnxruntime-web 1.31.1 (exakt festgelegt)
cd ../.. && node tools/stem-assets.cjs --fetch           # Modell aus dem Release holen, SHA-256 prüfen, ONNX Runtime kopieren
node tools/stem-assets.cjs --check --require-model       # Prüfsummen gegen die Werte in index.html
```

`--fetch --from datei.onnx` übernimmt eine lokal exportierte Datei, nachdem ihre SHA-256 stimmt. Nach einem Versionssprung der Runtime trägt `--write` die neuen SRI-Werte in `index.html` ein.

Fehlen die Dateien, zeigt die App beim Klick auf Trennen den Installationshinweis. Eine geänderte Datei (Modell: SHA-256, Runtime: SRI) wird nicht ausgeführt.

## Export reproduzieren

Python 3.13, CPU-Pakete. Der Export ist bitgleich reproduzierbar (zweimal ausgeführt, gleiche SHA-256).

```bash
cd demos/beat-architekt/deploy/stems
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
pip install --no-deps demucs==4.0.1                     # Demucs bringt veraltete Abhängigkeiten mit; die benötigten stehen in requirements.txt
curl -fLO https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th
python export_htdemucs.py --checkpoint 955717e8-8726e21a.th --out htdemucs-955717e8.onnx   # prüft die SHA-256 des Checkpoints, meldet die des Modells
python verify.py --checkpoint 955717e8-8726e21a.th --onnx htdemucs-955717e8.onnx           # Abgleich gegen PyTorch, Exit 1 ab 1e-3
```

`verify.py` vergleicht einmal ein Segment (Original-Forward gegen STFT, ONNX-Kern, ISTFT) und einmal eine Datei von 20 s (`demucs.apply.apply_model` gegen die Pipeline aus `stems_ref.py`).

## Messung (Entwicklungsmaschine: 4 CPU-Kerne, 15 GB RAM, keine GPU)

Parität gegen PyTorch (relative Abweichung, größter Betrag durch größten Referenzwert):

| Fall | fp32-Modell | ausgeliefertes Modell (fp16-Gewichte) |
|---|---|---|
| ein Segment | 3,1e-5 | 9,8e-5 |
| Datei von 20 s | 4,2e-5 | 9,4e-5 |

ONNX Runtime Web gegen ONNX Runtime CPU (ein Segment): WASM 2,0e-3 (spec) und 1,1e-3 (wave); WebGPU auf SwiftShader 9,1e-5 und 8,8e-5. Alle Operatoren des Modells laufen auf beiden Wegen.

Laufzeit und Speicher:

| Weg | Laden | ein Segment (7,8 s) | 30 s Audio (6 Segmente) |
|---|---|---|---|
| ORT Web, WASM, 1 Thread (Browser, Worker) | 2,0 s | 14,9 s | 94,3 s (ohne WebGPU) |
| ORT Web, WebGPU auf SwiftShader (CPU-Emulation) | | 324,5 s | nicht gemessen; kein sinnvoller Weg |
| ORT CPU in Python (nur zum Vergleich) | | | 15,3 s |

WASM läuft mit einem Thread, weil die Seite nicht `crossOriginIsolated` ist (kein COOP/COEP); mit Threads wäre die CPU-Variante schneller. Auf einer echten GPU wird WebGPU deutlich schneller sein; die Zahl ist auf dem eigenen Rechner zu messen. Obergrenze der App: 8 Minuten Audio (rund 1,2 GB Arbeitsspeicher für Eingabe, Zwischenstand und Stems).

## Qualität (SDR)

Gemessen wird die nSDR wie bei der Demucs-Auswertung auf MUSDB: `10 log10(Σ s² / Σ (s - ŝ)²)` über beide Kanäle, je Stem.

Synthetische Referenz (`tests/fixtures/stem-reference.js`): 30 s, 124 BPM, vier Spuren (Drums mit Kick, Clap und Hi-Hats; Bass; Pad mit Arpeggio; Formant-Stimme), deterministisch erzeugt, keine Audiodateien im Repository. Spec 25 trennt sie durch die App-Pipeline im Browser (WASM) und prüft die Schwellen:

| Stem | gemessen (Browser, WASM) | gemessen (Python-Referenz) | Schwelle in Spec 25 |
|---|---|---|---|
| drums | 27,96 dB | 27,96 dB | 20 dB |
| bass | 18,83 dB | 18,83 dB | 12 dB |
| other | 7,53 dB | 7,53 dB | 4 dB |
| vocals | 4,77 dB | 4,77 dB | 3 dB |

Die Schwellen liegen mit Abstand unter den Messwerten: die Pipeline ist deterministisch, ein Unterschreiten ist ein Befund (etwa ein Fehler in STFT, ISTFT oder Segmentierung) und kein Rauschen. Die niedrigen Werte für other und vocals liegen an der Referenz: eine künstliche Formant-Stimme und ein Synth-Pad sind für ein auf echten Aufnahmen trainiertes Modell keine natürlichen Quellen. Die synthetische Referenz belegt die Pipeline, nicht die Qualität auf Musik. Dafür gibt es die eigenen Produktionen.

### Eigene Produktionen

MUSDB18-HQ ist nur für Forschung lizenziert und kommt nicht ins Repository; eigene Produktionen mit vorhandenen Einzelspuren liegen auch nicht darin. `tools/stem-sdr.cjs` misst sie lokal, im selben Browser-Pfad wie die App:

```bash
node tools/stem-sdr.cjs --dir ~/produktionen --seconds 30 --backend cpu --json bericht.json
# GPU: echten Chrome nehmen, damit ein Grafikadapter da ist
node tools/stem-sdr.cjs --dir ~/produktionen --backend webgpu --headed --chrome "/usr/bin/google-chrome"
```

Je Produktion ein Unterordner mit `mix.wav`, `drums.wav`, `bass.wav`, `other.wav`, `vocals.wav` (44,1 kHz). Ausgegeben werden SDR je Stem, Mittel über alle Produktionen und die Laufzeit je Sekunde Audio. Die Dateien bleiben auf dem Rechner.

## Datenschutz und Sicherheit

- Audio, Zwischenergebnisse und Stems bleiben im Arbeitsspeicher des Tabs. Es wird nichts gespeichert (kein localStorage, IndexedDB oder Cache Storage) und nichts übertragen.
- Modell und Runtime kommen aus der eigenen Origin. Vor der Ausführung prüft die App SHA-256 (Modell) und SRI (Runtime); die geprüften Bytes gehen direkt in den Worker, es gibt keine Nachladung über eine URL.
- Die Content-Security-Policy erhielt `'wasm-unsafe-eval'` in `script-src`. Das erlaubt nur die Kompilierung von WebAssembly, kein `eval` von JavaScript.
- Exporte (WAV, 24 Bit) tragen INFO/ICMT, den RIFF-Chunk `aipv` und iXML mit der KI-Herkunft (System `stems`, Methode `htdemucs-onnx-v1`). Release-Metadaten (Künstler, ISRC) werden nicht eingetragen, weil die Quelldatei nicht zum aktuellen Release gehört.

## Release-Asset anlegen (Schritt für die Betreuung)

```bash
gh release create beat-architekt-stems-htdemucs-955717e8 htdemucs-955717e8.onnx \
  --repo MarcelRaschke/html --title "HTDemucs 955717e8 als ONNX (Phase 52)" \
  --notes "Export mit deploy/stems/export_htdemucs.py aus dem Meta-Checkpoint 955717e8-8726e21a (MIT). SHA-256 37b1cae2aa02467360b4d0938d6e83a4fd0a5c533d0f885a8409ca3ca8220e01"
```

Danach gelingt `node tools/stem-assets.cjs --fetch` ohne `--from`, und der CI-Job holt das Modell ebenso. Solange das Asset fehlt (HTTP 404, Exit 3), überspringt die CI die Stem-Tests mit echter Inferenz, bleibt grün und zeigt eine Warnung samt Hinweis in der Zusammenfassung; sobald es existiert, sind diese Tests Pflicht (`STEM_MODEL_REQUIRED`).
