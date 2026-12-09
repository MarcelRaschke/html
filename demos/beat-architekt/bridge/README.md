# Visuals-Bridge (Phase 43)

Die Bridge nimmt die audioreaktiven Daten des Beat Architekt per WebSocket entgegen und sendet sie als OSC/UDP an TouchDesigner, Resolume oder andere OSC-Empfaenger. Sie braucht nur Node (ab Version 18), keine Pakete.

```
Browser (AudioWorklet -> Worker)  --WebSocket-->  visuals-bridge.cjs  --OSC/UDP-->  TouchDesigner / Resolume
```

## Start

```bash
node demos/beat-architekt/bridge/visuals-bridge.cjs
# Visuals-Bridge: ws://127.0.0.1:9030/?token=3f9c...  ->  OSC 127.0.0.1:7000
```

Im Beat Architekt den Knopf mit der Antenne oeffnen, Adresse `ws://127.0.0.1:9030/` und das Token aus der Ausgabe eintragen, "Verbinden", dann Play. Die Merkmale starten mit dem ersten Play.

| Option | Standard | Bedeutung |
| --- | --- | --- |
| `--ws-port` | 9030 | Port fuer den Browser |
| `--host` | 127.0.0.1 | Adresse, auf der die Bridge lauscht |
| `--osc-host` | 127.0.0.1 | Ziel der OSC-Pakete (Rechner mit TouchDesigner/Resolume) |
| `--osc-port` | 7000 | Ziel-Port |
| `--token` | zufaellig (128 Bit) | Zugangs-Token; ohne Angabe bei jedem Start neu |
| `--allow-origin` | `http://localhost:*,http://127.0.0.1:*` | erlaubte Herkunft der Seite (`*` steht fuer den Port) |
| `--allow-file-origin` | aus | Seite direkt als Datei geoeffnet (Origin `null`) zulassen |

## Sicherheit

- Die Bridge lauscht nur auf 127.0.0.1. Fuer ein zweites Geraet (z. B. Laptop mit Browser, Rechner mit TouchDesigner) reicht es meist, nur `--osc-host` auf die Adresse des Visual-Rechners zu setzen; die Bridge bleibt lokal.
- Jede WebSocket-Verbindung braucht das Token (Vergleich in konstanter Zeit) und eine erlaubte Herkunft; sonst Antwort 401 bzw. 403.
- Nur unmaskierte Server- und maskierte Client-Frames, hoechstens 64 KiB je Nachricht, keine Fragmentierung. Unbekannte oder fehlerhafte Nachrichten werden ignoriert.
- Die Bridge liefert keine Dateien aus und speichert nichts.

## OSC-Adressen

Jede Nachricht des Browsers wird zu einem OSC-Bundle (Zeitmarke "sofort").

| Adresse | Argumente | Wann |
| --- | --- | --- |
| `/ba/bands` | f f f f | ca. 100 je Sekunde; Pegel 0..1 je Band: tief < 150 Hz, tiefe Mitten 150-800 Hz, hohe Mitten 800 Hz-5 kHz, Hoehen > 5 kHz; je Kanal gefiltert, Effektivwert ueber L und R (gegenphasige Anteile bleiben erhalten) |
| `/ba/loudness` | f | mit den Baendern; momentane Lautheit (400 ms, K-gewichtet, Kanalleistungen addiert nach BS.1770) in LUFS |
| `/ba/beat` | i i f | mit den Baendern; Takt (ab 1 seit Play), Schlag im Takt (0-3), Phase im Schlag (0..1), aus den Zeiten des Sequencers; vier Schlaege je Takt unabhaengig von der Pattern-Laenge (8, 16, 32 Steps) |
| `/ba/bpm` | f | mit den Baendern |
| `/ba/audio-latency` | f | mit den Baendern; Ausgabe-Latenz des Browsers in ms |
| `/ba/onset/kick`, `/ba/onset/snare`, `/ba/onset/hat` | f | sofort beim Onset; Staerke (Verhaeltnis schnelle/langsame Huellkurve) |
| `/ba/beat/tick` | i i | bei jedem neuen Schlag; Takt, Schlag. Ist die Bridge vor dem ersten Play verbunden, kommt auch der erste Schlag (Takt 1, Schlag 0) an. Der Tick kommt, wenn der Schlag tatsaechlich erklingt (Instrumente starten sofort beim Planen, Slices zur geplanten Zeit), also gleichzeitig mit dem zugehoerigen Onset |
| `/ba/ts` | s | in jedem Bundle; Erfassungszeit im Browser (Unix-Millisekunden als Text; leer, wenn der Browser keine Zahl geschickt hat) |
| `/ba/latency` | f | in jedem Bundle; Erfassung bis Versand an der Bridge in ms |

## Latenz

- Gemessen wird von der Erkennung im AudioWorklet bis zum Versand an der Bridge (Statistik im Panel: Median, 95 %, Maximum). Laufen Browser und Bridge auf verschiedenen Rechnern, gleicht ein Ping alle Sekunde die Uhren ab (NTP-Formel).
- Die Daten laufen vom Worklet ueber einen Worker direkt zum WebSocket, nicht ueber den Haupt-Thread. Ruckeln der Oberflaeche verzoegert die Visuals nicht. Achtung: Der Sequencer selbst plant im Haupt-Thread; blockiert dieser, klingen die Steps spaeter, und die Visuals folgen dem tatsaechlichen Klang.
- Die Merkmale entstehen beim Rendern, also bevor der Ton hoerbar ist. `/ba/audio-latency` sagt, um wie viel frueher; in TouchDesigner z. B. mit einem Delay CHOP angleichen.
- In den Tests (gleicher Rechner) liegt die Zeit von der Erkennung bis zur Ankunft beim OSC-Empfaenger bei hoechstens wenigen Millisekunden, auch wenn der Haupt-Thread blockiert ist. Im LAN kommt die Netzlaufzeit dazu (typisch unter 2 ms im kabelgebundenen Netz).

## TouchDesigner

`touchdesigner/build_beat_architekt_osc.py` baut ein Beispielnetz: OSC In DAT auf Port 7000, Callback, der die Werte in einen Constant CHOP schreibt, Lag CHOP fuer das Abklingen des Kicks und einen Circle TOP, dessen Radius auf Kick-Onsets springt und dessen Farbe den Baendern folgt.

1. TouchDesigner oeffnen, Textport (Alt+T).
2. `exec(open(r'<Pfad>/build_beat_architekt_osc.py').read())`
3. Den neuen Base COMP `/project1/beat_architekt_osc` mit Rechtsklick > "Save Component .tox" als `beat_architekt_osc.tox` speichern.

Meldet das Skript Parameter, die es nicht setzen konnte (Namen koennen sich zwischen TouchDesigner-Versionen unterscheiden), diese von Hand setzen. Ein fertiges `.tox` liegt nicht im Repository: Das Format ist binaer und laesst sich nur in TouchDesigner erzeugen.

## Resolume

Resolume Arena/Avenue: Einstellungen > OSC > "OSC Input" aktivieren und Port 7000 eintragen. Im Shortcut-Editor (Edit OSC) einen Parameter waehlen und die gewuenschte Adresse zuweisen, z. B. `/ba/onset/kick` fuer einen Effekt-Trigger oder `/ba/bands` fuer eine Deckkraft.
