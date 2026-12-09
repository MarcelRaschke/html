# Beat Architekt: Roadmap Phase 35 bis 45

Stand: 2026-11-26, Basis `main` nach #304 und #305.

Diese Roadmap leitet sich aus einer Bestandsaufnahme der Phasen 30 bis 34 ab. Leitlinie: Jede Phase ersetzt eine Attrappe durch eine messbar funktionierende Implementierung oder schliesst eine Luecke, die Auslieferung, Live-Einsatz oder Compliance blockiert. Neue Panels ohne echte Funktion sind ausdruecklich nicht Teil der Roadmap.

## 1. Bestandsaufnahme Phase 30 bis 34

| Bereich | Stand im Code | Bewertung |
|---|---|---|
| 30.1 Metering, Loudness, True Peak | BS.1770-4 mit Gating, True Peak nach Annex 2, Live-Limiter (#289, #292 bis #297) | echt, gegen EBU Tech 3341 geprueft |
| 30.2 Multi-Format-Export | Bis Phase 35: nur WAV echt. MP3 bekam Float- statt Int16-Samples, AIFF war WAV-Inhalt mit FORM-Kopf, Opus ohne Ogg-Container, AAC lieferte WAV unter `.aac`, `embedMetadata()` war leer | Phase 35 behebt das |
| 30.2 Loudness-Ziel | Normalisierung, danach Limiter; bei hohem Crest-Faktor verfehlt der Export das Ziel deutlich (Messung Phase 35: -16,4 statt -14 LUFS bei 11 dB Gain-Reduktion) | Luecke, Phase 37 |
| 30.3 Distribution | `authenticatePlatform()` ist ein Stub, kein Upload. `generateISRCCode()` erzeugt zufaellige ISRCs mit erfundenem Registrant-Code (`US-JJY-..`) | Attrappe, Phase 38; zufaellige ISRCs sind fachlich falsch |
| 30.4 / 32 Analytics | `fetchSpotifyMetrics()` u. a. erzeugen Werte mit `Math.random()` (71 Aufrufe in der Datei) | Attrappe, Phase 39 |
| 31 Performance | "CPU" ist die Bildzeit der UI-Schleife relativ zu 16,67 ms, nicht die Audio-Renderlast; `updatePerformanceMetrics()` ist doppelt definiert | irrefuehrend, Phase 40 |
| 33 Kollaboration | Sitzungen und Praesenz nur im Speicher eines Tabs (`collaborationState.sessions`), kein Transport | Simulation, Phase 41 |
| 34 Setlist | Kurator arbeitet auf einem festen 20-Track-Pool mit hinterlegten BPM/Key-Werten | Heuristik ohne Audioanalyse, Phase 42 |
| Tests | Alle Browser- und Messtests dieser Phasen liegen ausserhalb des Repos; CI prueft nur den HTML-Build | Luecke, Phase 36 |

## 2. Abhaengigkeiten

```mermaid
graph LR
  P35[35 Delivery-Encoder] --> P37[37 Loudness-Ziel]
  P35 --> P38[38 Release-Paket]
  P37 --> P38
  P36[36 Test-Suite und CI] --> P37
  P36 --> P40[40 Performance-Messung]
  P36 --> P41[41 Kollaboration]
  P38 --> P44[44 Selbst gehostete Auslieferung]
  P42[42 Track-Analyse] --> P43[43 Live-Visuals-Bridge]
  P39[39 Ehrliche Analytics]
  P45[45 Compliance und Barrierefreiheit]
  P38 --> P45
  P41 --> P45
```

Reihenfolge-Empfehlung: 35, 36, 37, 38, 42, 40, 39, 41, 43, 44, 45. Phase 36 steht frueh, weil jede weitere Phase ihre Abnahme sonst wieder ausserhalb des Repos fuehrt.

## 3. Phasen

### Phase 35: Delivery-Encoder (in Arbeit)

Ziel: Jede exportierte Datei ist, was ihre Endung verspricht, und traegt die Release-Metadaten.

Umfang: WAV und AIFF mit 16/24 Bit und TPDF-Dither; MP3 ueber lamejs mit ID3v2.4 (inkl. Cover, ISRC); AAC ueber WebCodecs im M4A-Container mit iTunes-Tags und Edit-Liste; Opus ueber WebCodecs im Ogg-Container nach RFC 7845; neues Preset "Web-Stream (Opus)"; keine stille WAV-Ersatzdatei mehr, Fehler mit Grund in der Export-Queue.

Abnahme: ffprobe erkennt Codec, Rate, Kanaele und Tags; Rueckdecodierung mit ffmpeg: PCM maximal 1,6 LSB Abweichung, MP3 und Opus mindestens 25 dB SNR, Opus ohne Versatz und mit exakter Laenge; M4A-Muxer liefert dieselben Samples wie der ADTS-Ausgangsstrom.

### Phase 36: Test-Suite und CI

Ziel: Die Abnahmetests aller Phasen laufen im Repo und bei jedem PR.

Umfang: `demos/beat-architekt/tests/` mit Playwright-Tests (Metering, LUFS nach EBU 3341, True Peak, Limiter, Recorder, Export inkl. ffprobe-Pruefung, Crossfade, KI-Mix); gemeinsamer Test-Server und Helfer; GitHub-Actions-Job nur fuer Aenderungen unter `demos/beat-architekt/`, mit Chromium und ffmpeg.

Abnahme: Job laeuft unter 10 Minuten; ein absichtlich eingebauter Fehler (z. B. falsches Granule in Ogg) laesst ihn rot werden.

### Phase 37: Loudness-Ziel zuverlaessig treffen

Ziel: Exporte treffen das Ziel des Presets auf +/-0,5 LU, ohne die True-Peak-Grenze zu verletzen.

Umfang: Iteration aus Gain, Limiter und Messung (hoechstens 3 Durchlaeufe) im Export-Worker; Warnung, wenn die noetige Gain-Reduktion ueber 6 dB liegt (Material zu dynamisch fuer das Ziel); Anzeige von Ziel, Ist-Wert und Gain-Reduktion je Datei.

Abnahme: Testmaterial mit 6, 12 und 18 dB Crest-Faktor landet bei -14 LUFS auf +/-0,5 LU und unter -1,0 dBTP; Warnung erscheint nur beim 18-dB-Fall.

### Phase 38: Release-Paket statt Upload-Attrappe

Ziel: Ein Paket, das ein Distributor annehmen kann, statt eines simulierten Uploads.

Hintergrund: Spotify, Apple Music und YouTube Music bieten keine oeffentliche Upload-API fuer Kuenstler; die Auslieferung laeuft ueber Distributoren.

Umfang: Export als ZIP mit Audio (WAV 24 Bit), Cover, Metadaten als DDEX-ERN-XML und lesbarem Datenblatt; Validierung: ISRC-Format (CC-XXX-YY-NNNNN) aus Nutzereingabe, UPC/EAN mit Pruefziffer, Cover mindestens 3000 x 3000 px, RGB, JPEG/PNG; `generateISRCCode()` entfaellt (ISRCs vergibt der Registrant); OAuth-Attrappen und Fantasie-Endpunkte werden entfernt.

Abnahme: ZIP besteht ein XML-Schema-Check gegen ERN; fehlerhafte ISRC/UPC und zu kleine Cover werden mit Begruendung abgelehnt.

Stand: umgesetzt, Abnahme in `tests/specs/09-release-package.spec.js` (Schema-Pruefung mit xmllint gegen ERN 4.3 und AVS 12, beide zur Testzeit von ddex.net geladen). Abweichung vom Plan: Der Nachrichtenkopf von ERN verlangt DPIDs von Absender und Empfaenger. Fehlen beide, entsteht das Paket ohne XML (Audio, Cover, Datenblatt) und die Pruefliste sagt das; eine ungueltige DPID blockiert das Paket. Das Paket wird zusaetzlich auf 48 kHz gewandelt und mit dem Lautheitsziel aus Phase 37 gemastert. Fuer den produktiven Einsatz von ERN-Nachrichten verlangt DDEX eine Implementierungslizenz.

### Phase 39: Ehrliche Analytics

Ziel: Keine erfundenen Zahlen mehr.

Umfang: Zufallsdaten in 30.4/32 entfernen; Import von CSV-Berichten aus Distributor-Dashboards mit Spaltenzuordnung; Diagramme nur aus importierten Daten; ohne Import ein leerer Zustand mit Hinweis statt Demo-Zahlen.

Abnahme: `Math.random()` kommt in Analytics-Code nicht mehr vor; ein Beispiel-CSV ergibt reproduzierbare Kennzahlen.

Stand: umgesetzt, Abnahme in `tests/specs/10-analytics.spec.js`. Das Panel aus Phase 32 liest CSV-Berichte (Komma, Semikolon, Tab; UTF-8, UTF-16, Windows-1252), schlaegt die Spaltenzuordnung anhand der Kopfzeile vor und laesst sie aendern, erkennt Dezimal- und Datumsformat und lehnt fehlerhafte Zeilen mit Zeilennummer und Grund ab. Kennzahlen: Streams, Einnahmen je Waehrung (keine Umrechnung), Zeitraum, Verteilung nach Plattform, Titel, Land und Monat, Monatsdiagramm, Auswertung als Saetze aus den Zahlen, Export als CSV. Dieselbe Datei wird nicht doppelt gezaehlt. Die Daten bleiben im Speicher der Sitzung. In 30.4 zeigt die Durchschnittszeit gemessene Dauern der Release-Pakete statt fester 0,5 s. Beispiel: `docs/beispiel-vertriebsbericht.csv` (fiktive Daten, 36 Zeilen, 64'053 Streams, 268,56 USD).

### Phase 40: Echte Performance-Messung

Ziel: Die Anzeige misst die Audio-Last, nicht die Bildwiederholrate.

Umfang: Renderzeit je Quantum im AudioWorklet relativ zum Budget (128 Samples bei 48 kHz = 2,67 ms); Dropout-Zaehler; Long Tasks ueber `PerformanceObserver`; doppelte `updatePerformanceMetrics()` zusammenfuehren.

Abnahme: Kuenstliche Last im Worklet erhoeht die Anzeige nachvollziehbar; UI-Last allein veraendert die Audio-Last-Anzeige nicht.

Stand: umgesetzt, Abnahme in `tests/specs/11-performance.spec.js`. Eine Messsonde im AudioWorklet (ohne Ausgang, daher nach dem Ziel-Graphen gerendert) misst die Renderzeit je Quantum aus dem Abstand aufeinanderfolgender Quanten innerhalb eines Geraete-Callbacks; Pausen zwischen Callbacks zaehlen nicht. Im Worklet gibt es nur `Date.now()` mit 1 ms Aufloesung; gemittelt ueber viele Quanten ist der Wert erwartungstreu. Grenzen: Rendert das Geraet je Callback nur ein Quantum, zeigt die Anzeige "nicht messbar"; oberhalb von etwa 50 bis 80 % Last ueberschaetzt sie Richtung 100 %, sie unterschaetzt nicht. Dropouts erkennt die Sonde, wenn die Audio-Uhr gegenueber der Wanduhr zurueckfaellt. Long Tasks zaehlt ein `PerformanceObserver` getrennt. Die doppelte `updatePerformanceMetrics()` (Phase 14 und 31, die spaetere hatte die fruehere ueberdeckt) ist zu einer Funktion zusammengefuehrt; die Phase-14-Anzeige und die adaptive Vorausplanung lesen jetzt die gemessene Audio-Last. Entfernt: CPU aus dem Abstand zweier Timer-Aufrufe, Stimmenzahl als "CPU / 10", fester Cache-Trefferwert 95 %, ein neuer WebGL-Kontext alle 500 ms. Messung in Chromium: 60'000 Sinus-Aufrufe je Quantum ergeben 1,7 bis 2,0 ms zusaetzliche Renderzeit, dieselbe Schleife im Haupt-Thread 1,6 bis 2,1 ms.

### Phase 41: Kollaboration ueber Tabs und Geraete

Ziel: Zwei Instanzen teilen Pattern, Kommentare und Praesenz.

Umfang: Stufe 1 `BroadcastChannel` zwischen Tabs; Stufe 2 CRDT-Dokument (Yjs) mit WebSocket-Relay hinter Reverse Proxy mit Authentifizierung; Rollenpruefung aus Phase 33 auf echte Operationen anwenden.

Abnahme: Gleichzeitige Bearbeitung desselben Steps in zwei Tabs konvergiert ohne Datenverlust; ein Viewer kann nichts schreiben.

Stand: Stufe 1 umgesetzt, Abnahme in `tests/specs/12-collab.spec.js`. Gemeinsames Dokument aus Registern (jedes Feld jedes Steps, Tempo, Laenge, Swing, Besitzer, Rollen, Kommentare); Konflikte loest die hoehere Lamport-Uhr, bei Gleichstand die hoehere Client-ID. Gleichzeitige Aenderungen an verschiedenen Feldern desselben Steps bleiben beide erhalten; bei demselben Feld gewinnt in allen Tabs derselbe Wert. Lokale Aenderungen werden ueber einen Abgleich des Grids erkannt, egal ueber welchen Weg sie entstehen (Klick, Menue, Undo, Pattern laden, Generator). Rollen aus Phase 33 prueft jede Instanz beim Empfang jeder Operation; ein Viewer kann Pattern, Tempo und Rollen nicht aendern (Kommentieren erlaubt die Rollentabelle aus Phase 33). Neue Teilnehmer sind Viewer, bis Besitzer oder Admin eine Rolle vergeben. Praesenz mit Cursor auf dem Grid, Kommentare im Dokument. Offen: Stufe 2 (Yjs ueber WebSocket-Relay hinter Reverse Proxy mit Anmeldung) braucht Server, Domain und eine Entscheidung zur Anmeldung; der Transport ist dafuer austauschbar. Innerhalb eines Browsers ist die Rollenpruefung eine Korrektheitspruefung, keine Sicherheitsgrenze; die liefert erst der Server in Stufe 2.

### Phase 42: Track-Analyse fuer Setlists

Ziel: Der Kurator arbeitet mit gemessenen BPM- und Tonartwerten.

Umfang: Analyse importierter Audiodateien im Worker (Onset-Funktion und Autokorrelation fuer BPM, Chroma mit Tonartprofilen fuer Key); Ergebnis in Camelot-Notation; Rekordbox-XML lesen und schreiben (BPM, Key, Cue-Punkte).

Abnahme: Referenzset mit bekannten Werten: BPM auf +/-0,5 genau bei mindestens 90 % der Tracks, Tonart inkl. relativer Moll/Dur bei mindestens 75 %; Rekordbox-Roundtrip ohne Verlust.

Stand: umgesetzt, Abnahme in `tests/specs/13-track-analysis.spec.js`. Analyse im Worker auf 11'025 Hz: Tempo aus spektralem Fluss und Autokorrelation mit Feinabgleich ueber bis zu 32 Schlaege, Oktave ueber einen BPM-Bereich wie in Rekordbox (Standard 88-175); Beatgrid aus dem Fluss, Offbeat-Pruefung ueber Kick-Energie, Taktanfang ueber Akkordwechsel; Tonart aus Spitzen-Chroma mit Profilen nach Albrecht & Shanahan und Bass-Gewicht. Referenzset: 30 synthetische Tracks mit bekanntem Tempo und bekannter Tonart (acht Stile, Dur und Moll, Intros, Swing, Verstimmung), dazu ein zweites Set mit anderen Seeds, das nicht zur Abstimmung verwendet wurde. Ergebnis Set 1: BPM 29/30 (97 %), Tonart 27/30 (90 %); Set 2: BPM 29/30, Tonart 23/30 (77 %); Schlaege im Median 1 ms, hoechstens 10 ms daneben, Taktanfang 29/29. Grenzen: Der einzige BPM-Fehler ist Hip-Hop mit 86 BPM, der im Bereich 88-175 als 172 erscheint (Bereich 78-155 waehlen); die Tonart-Fehler sind Moll-Stuecke, die als Paralleltonart in Dur erkannt werden. Das Referenzset ist synthetisch; ein lizenziertes Set echter Tracks steht aus. Rekordbox-XML: Das importierte Dokument bleibt erhalten (Roundtrip kanonisch identisch); BPM und Tonart werden nur ergaenzt, wenn sie fehlen, oder auf Wunsch ueberschrieben; Beatgrids und Cues bleiben unveraendert, Tracks ohne Beatgrid erhalten TEMPO und einen Memory-Cue am ersten Taktanfang. Der Kurator arbeitet auf der eigenen Bibliothek; der bisherige Pool ist als fiktives Beispiel gekennzeichnet.

### Phase 43: Live-Visuals-Bridge

Ziel: Audioreaktive Daten fuer TouchDesigner und Resolume.

Umfang: Kleine lokale Bridge (Node) von WebSocket auf OSC/UDP; gesendet werden Baender, Onsets, Beat-Phase und Lautheit mit Zeitstempel; Latenzmessung Browser zu Bridge.

Abnahme: TouchDesigner-Beispiel-TOX reagiert auf Kick-Onsets; End-zu-End-Latenz unter 20 ms im lokalen Netz.

Stand: umgesetzt, Abnahme in `tests/specs/14-visuals-bridge.spec.js`, Anleitung in `bridge/README.md`. Merkmale im AudioWorklet je Render-Quantum: vier Baender, Onsets (Kick, Snare, Hi-Hat), Beat-Phase aus den Zeiten des Sequencers, momentane Lautheit (K-gewichtet, 400 ms), Ausgabe-Latenz. Versand vom Worklet ueber einen Worker mit eigenem WebSocket, nicht ueber den Haupt-Thread. Bridge `bridge/visuals-bridge.cjs` ohne Abhaengigkeiten: WebSocket (RFC 6455) nur auf 127.0.0.1, Token und Origin-Pruefung, OSC 1.0 als Bundles, Latenzstatistik mit Uhrenabgleich. Gemessen im Test (gleicher Rechner): Erkennung bis Ankunft beim OSC-Empfaenger hoechstens 4 ms, auch bei blockiertem Haupt-Thread; 8 von 8 Kicks in 4 s erkannt, Abstaende auf 25 ms genau, keine Kick-Onsets bei reinem Hi-Hat-Pattern. Abweichung: Ein fertiges `.tox` liegt nicht im Repository (binaeres Format, nur in TouchDesigner erzeugbar); stattdessen baut `bridge/touchdesigner/build_beat_architekt_osc.py` das Beispielnetz im TouchDesigner-Textport auf. Dass es in TouchDesigner auf Kicks reagiert, ist hier nicht geprueft; geprueft sind dieselben OSC-Nachrichten mit einem eigenen Empfaenger.

### Phase 44: Selbst gehostete Auslieferung

Ziel: Release-Pakete auf eigener Infrastruktur bereitstellen.

Umfang: Pinning ueber einen eigenen IPFS-Knoten; die API (Port 5001) ist nie oeffentlich, Zugriff nur ueber Reverse Proxy mit Authentifizierung; Content-Hash und Pruefsumme im Release-Paket; optional Zugangskontrolle ueber Token.

Abnahme: Paket ist ueber das Gateway abrufbar, Hash stimmt; ein Portscan zeigt 5001 geschlossen.

Stand: umgesetzt, Abnahme in `tests/specs/15-ipfs-delivery.spec.js` (echter Kubo v0.32.1, SHA-512 geprueft) und im CI-Job `ipfs-deploy` (Docker-Compose-Stack, Portscan von der Host-Adresse, Paket ueber Proxy und Gateway). `deploy/ipfs/`: Kubo ohne veroeffentlichte Ports im internen Docker-Netz, davor `delivery-proxy.cjs` (Node ohne Pakete) als einziger Zugang: TLS, Basic-Auth fuer das Veroeffentlichen, optional Bearer-Token fuer das Lesen, nur `add`, `pin/ls`, `/ipfs/<cid>` und `/healthz`, Sperre nach Fehlversuchen, Protokoll ohne Personendaten; Kubo verlangt zusaetzlich selbst ein Token und gibt nur diese zwei API-Pfade frei, das Gateway liefert nur eigene Inhalte. Der Proxy startet nicht mit naheliegendem Benutzernamen, kurzem Passwort oder Klartext-HTTP auf einer oeffentlichen Adresse. Das Release-Paket traegt im Datenblatt SHA-256 und IPFS-CID je Datei; die App berechnet die CID des ganzen Pakets selbst (UnixFS wie `ipfs add --cid-version=1 --raw-leaves`, geprueft gegen Kubo bis zu zweistufigen Baeumen mit 91 MB), bricht bei abweichender CID ab, prueft den Pin, liest ueber das Gateway zurueck und vergleicht die SHA-256. Ergebnis ist ein Manifest `<UPC>_<ISRC>.ipfs.json` ohne Zugangsdaten. Abweichung vom Plan: kein nginx/Caddy, sondern ein eigener kleiner Proxy, weil er die Parameter fuer `add` erzwingen muss (sonst stimmt die vorab berechnete CID nicht) und mit demselben Code in Test und Betrieb laeuft. Standard ist ein privater Knoten ohne Swarm; Verbindung ins IPFS-Netz optional.

### Phase 45: Compliance und Barrierefreiheit

Ziel: Datenschutz, KI-Transparenz und Bedienbarkeit dokumentiert und umgesetzt.

Umfang: DSGVO/revDSG: Verzeichnis der lokal gespeicherten Daten (localStorage, IndexedDB), Export und Loeschung auf Knopfdruck; EU AI Act Art. 50: einheitliche Kennzeichnung KI-erzeugter Inhalte (Setlist, KI-Mix-Empfehlungen, Muster) auch in Exportdateien; Barrierefreiheit der Panels (Tastatur, Fokus, ARIA-Labels).

Abnahme: Datenexport und Loeschung vollstaendig nachweisbar; axe-core ohne kritische Befunde auf allen Panels.

Stand: umgesetzt, Abnahme in `tests/specs/16-compliance-a11y.spec.js`, Dokumentation in `docs/DATENSCHUTZ-KI-BARRIEREFREIHEIT.md`. Datenverzeichnis `DATA_REGISTRY` (13 localStorage-Schluessel, IndexedDB mit zwei Stores, zwei Uebermittlungswege); der Test prueft statisch und zur Laufzeit, dass kein Schluessel ausserhalb des Verzeichnisses geschrieben wird. Panel "Datenschutz & KI-Transparenz" mit JSON-Export (Schema `beat-architekt/datenexport@1`, Zugangsdaten standardmaessig geschwaerzt) und zweistufiger Loeschung mit Loeschnachweis; fremde Schluessel derselben Origin bleiben erhalten. KI-Kennzeichnung ueber `aiProvenance()` fuer Pattern, Remix, KI-Mix und Setlist, sichtbar als Badge und maschinenlesbar in JSON, MIDI (Text-Metaereignis), Rekordbox-XML, Mix-Snapshot und M3U8; manuelle Bearbeitung wird als `editedByUser` vermerkt. Barrierefreiheit: Dialogrollen, `aria-controls`/`aria-expanded`, Fokus ins Panel und zurueck, Escape, 47 Bedienelemente ohne zugaenglichen Namen beschriftet, Kontrast-Tokens angehoben, `prefers-reduced-motion`; axe-core 4.14.1 ohne kritische und ernste Befunde auf beiden Ansichten und allen 19 Panels. Nebenbei behoben: `applyRemix` rief das nicht definierte `recordUndo()` auf (Remix uebernehmen brach immer ab), der Batch-Remix schrieb ein undefiniertes Feld, der Rekordbox-Export warf wegen `grid[0]`, nach dem Speichern zeigte die Bibliothek einen veralteten Stand, zwei Toggle-Buttons lagen verdeckt uebereinander. Audio-Exporte des Master-Takes tragen die Kennzeichnung, sobald waehrend des Takes ein KI-Pattern oder KI-Remix aktiv war: Klartext und JSON in WAV (`aipv`-Chunk, ICMT), AIFF (ANNO), MP3 (COMM, TXXX), Opus (Vorbis-Kommentare), M4A (`©cmt`, Freeform-Atome) und im Datenblatt des Release-Pakets. Offen: Audio-Wasserzeichen, Kennzeichnung des Video-Exports, API-Aufrufe ueber Proxy statt Schluessel im Browser; die "Neural Stem Separation" erzeugt nur Rauschen.

## 4. Arbeitsweise

- Jede Phase als eigener Draft-PR gegen `main`, Commits mit Sign-off (DCO).
- Gestapelte PRs nur, wenn eine Phase den Code der vorigen braucht; nach jedem Merge wird die Basis des naechsten PRs auf `main` umgestellt, bevor er gemergt wird.
- Abnahmekriterien werden ab Phase 36 als Tests im Repo umgesetzt.

Fortsetzung: [ROADMAP-PHASE-46-53.md](ROADMAP-PHASE-46-53.md).
