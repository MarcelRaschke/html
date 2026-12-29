# Beat Architekt: Abnahmetests

Browser-Tests (Playwright, Chromium) fuer die Demo unter `demos/beat-architekt/`. Sie pruefen gemessene Werte, nicht nur, ob Funktionen existieren: Lautheit gegen EBU Tech 3341, True Peak, Limiter, Recorder, Crossfade, KI-Mix jede exportierte Datei mit ffprobe/ffmpeg und das Release-Paket mit xmllint gegen das DDEX-ERN-4.3-Schema sowie Datenschutz, KI-Kennzeichnung und Barrierefreiheit mit axe-core.

## Ausfuehren

```bash
cd demos/beat-architekt/tests
npm ci
npx playwright install chromium   # einmalig; in CI mit --with-deps
npx playwright test               # alle Specs
npx playwright test specs/07-delivery-encoder.spec.js   # einzelne Spec
```

Voraussetzungen: Node 20 oder neuer, fuer `07-delivery-encoder` zusaetzlich `ffmpeg` und `ffprobe` im PATH. Fehlt ffmpeg lokal, wird diese Spec uebersprungen; in CI (`CI=true`) ist es Pflicht. lamejs liegt seit Phase 46 unter `assets/vendor/`; die Tests brauchen dafuer kein Netz.

`13-track-analysis` erzeugt sein Referenzset mit `tests/fixtures/reference-tracks.js` (keine Audiodateien im Repository) und nutzt `tests/fixtures/rekordbox-beispiel.xml` (fiktive Bibliothek).

`09-release-package` braucht fuer die Paket-Tests zusaetzlich `xmllint` (Paket `libxml2-utils`) und `python3`. Das ERN-4.3-Schema und die Allowed-Value-Sets laedt der Test zur Laufzeit von ddex.net und legt sie unter `$TMPDIR/beat-architekt-ddex-ern43` ab; sie liegen bewusst nicht im Repository, weil die DDEX-Standards unter eigener Lizenz stehen.

`15-ipfs-delivery` startet einen echten Kubo-Knoten (IPFS). `kubo.js` laedt dafuer Kubo v0.32.1 von den GitHub-Releases, prueft die SHA-512 gegen den Wert in der Datei und entpackt nach `tests/.cache/` (nicht im Repository). Mit `KUBO_BIN=/pfad/zu/ipfs` laesst sich ein vorhandenes Programm verwenden. Ohne Netz wird die Spec lokal uebersprungen; in CI ist sie Pflicht.

`24-cloud-sync` braucht fuer den Hauptteil den Firebase Local Emulator (Auth 127.0.0.1:9099, Firestore 127.0.0.1:8080, Java 21 oder neuer). Ohne Emulator laufen nur die Pruefungen ohne Firebase; die Emulator-Tests werden uebersprungen. Mit Emulator:

```bash
cd demos/beat-architekt/deploy/firebase
npm ci
npx firebase emulators:exec --project demo-beat-architekt --only auth,firestore \
  "node --test test/rules.test.cjs && cd ../../tests && npx playwright test specs/24-cloud-sync.spec.js"
```

In CI laeuft das im eigenen Job "Cloud Sync (Firebase-Emulator)"; dort schlaegt der Lauf fehl, wenn ein Test uebersprungen wurde.

`26-stems` braucht das Modell und die ONNX Runtime unter `assets/` (nicht im Git-Verlauf): `cd deploy/stems && npm ci && cd ../.. && node tools/stem-assets.cjs --fetch`. Ohne Modell werden die Tests mit echter Inferenz uebersprungen (`STEM_MODEL_REQUIRED` macht es zur Pflicht). Die CI setzt die Variable nur, wenn das Modell geholt und per SHA-256 geprueft wurde; existiert das Release-Asset noch nicht (`--fetch` endet mit Exit 3, HTTP 404), bleibt der Lauf gruen, meldet eine Warnung und einen Hinweis in der Zusammenfassung. Netzfehler, 5xx und eine falsche Pruefsumme bleiben harte Fehler. Der Lauf der 30-s-Referenz dauert auf vier Kernen rund 100 s. `fixtures/stem-reference.js` erzeugt die Mehrspur deterministisch (keine Audiodateien im Repository), `fixtures/wav-io.js` liest und schreibt WAV. Eigene Produktionen misst `tools/stem-sdr.cjs`.

Der Testserver (`serve.js`) liefert das Demo-Verzeichnis auf `http://127.0.0.1:8090/` aus. Der Port laesst sich mit `BA_TEST_PORT` aendern; ein bereits laufender Server wird lokal wiederverwendet.

## Aufbau

| Spec | Prueft |
|---|---|
| `01-loudness` | K-Filter-Koeffizienten, EBU 3341 Faelle 1 bis 5 bei 44,1 und 48 kHz (+/-0,1 LU), Normalisierung, Live-Meter |
| `02-true-peak` | True-Peak-Fehler bis 20 kHz, Inter-Sample-Peaks, Export-Limiter auf -1 dBTP |
| `03-export-worker` | Worker-Ergebnis identisch zum Haupt-Thread, Reaktionszeit der Oberflaeche, Fallback ohne Worker |
| `04-live-meter-limiter` | Live-True-Peak (Halten, Abfall, Clipping), Live-Limiter offline und im Master-Pfad |
| `05-master-path` | Sample-Player ueber Limiter und Meter, Master-Recorder (Worklet und ScriptProcessor), Video-Export |
| `06-crossfade-aimix` | Crossfade-Rampe, Abbruch, MIDI im Fade, KI-Pause, Gain-Trennung, Frequenzbalance und Bass-Toleranz |
| `07-delivery-encoder` | WAV/AIFF/MP3/Opus mit ffprobe und Rueckdecodierung, AAC-Fehlerpfad, M4A-Muxer, Export ueber die Oberflaeche |
| `08-loudness-target` | Lautheitsziel auf 0,15 LU bei PLR 8/14/20 dB, Limiting-Grenze 12 dB, Warnungen, Anzeige in der Export-Queue |
| `09-release-package` | ISRC, UPC/EAN-Pruefziffer, Cover (Groesse, Seitenverhaeltnis, Farbmodell), Pruefliste, ZIP mit CRC-32, SHA-256, ERN-4.3-Schema-Pruefung mit xmllint, Lautheit mit ffmpeg nachgemessen, Resampling 44,1 auf 48 kHz |
| `10-analytics` | kein `Math.random` im Analytics-Code, leerer Zustand ohne Import, Beispiel-CSV mit unabhaengig berechneten Kennzahlen, deutsches CSV-Format, abgelehnte Zeilen, Duplikat-Schutz, Bericht-Export |
| `11-performance` | eine `updatePerformanceMetrics`, kuenstliche Worklet-Last gegen Referenz im Haupt-Thread, UI-Last ohne Einfluss auf die Audio-Last, Long Tasks, Dropout-Zaehler, Sondenlogik mit simulierter Uhr (FIFO-Modell, 1/2/4/8 Quanten je Callback) |
| `12-collab` | Dokument unabhaengig von Reihenfolge und Wiederholung (Eigenschaftstest, Gleichstaende), Rollen je Operation ueber die referenzierte Vergabe (keine nachtraegliche Freigabe durch spaetere Befoerderung), zwei und drei echte Tabs: Beitritt, Praesenz, Viewer-Sperre auch gegen direkt gesendete Operationen, gleichzeitige Bearbeitung desselben Steps, Raumzustand fuer spaet Beitretende nach Herabstufung, Tempo und Swing im laufenden Sequencer des Empfaengers, KI-Herkunft des Patterns im Raum (Beitritt, Bearbeitung, Validierung), gleichzeitige Herabstufung und Rollenvergabe konvergieren, Rueckkehr aus dem Back-Forward-Cache (auch fuer Wartende), Undo nimmt nur eigene Aenderungen zurueck, dupliziertes Tab mit eigener Client-ID |
| `13-track-analysis` | Tonart-Notation (Camelot, Open Key, klassisch), zwei Referenzsets mit je 30 synthetischen Tracks (BPM, Tonart, Beatgrid, Taktanfang), Analyse ueber die Oberflaeche, Kurator auf der Bibliothek, Rekordbox-XML Roundtrip (C14N mit xmllint), Ergaenzen ohne Ueberschreiben, zweite Analyse ohne doppelte TEMPO/Cues, erneuter Import mit Neuzuordnung, Location nur mit Musikordner, analysierte Tracks ausserhalb der XML im Export, Stille ohne Tempo und Tonart, importierte Titel nur als Text, fehlgeschlagene Analyse laesst den Import-Eintrag bestehen (auch bei XML-Wechsel waehrenddessen), M3U8 mit den Pfaden aus der XML ohne Zeileninjektion |
| `14-visuals-bridge` | OSC-Kodierung gegen eigenen Decoder, Token- und Origin-Pruefung der Bridge, Browser bis OSC-Empfaenger: Kick-Onsets, Beat-Ticks, Baender, Lautheit, Ausgabe-Latenz, Latenz unter 20 ms auch bei blockiertem Haupt-Thread, falsches Token, gueltiges JSON ohne Nachricht (null, Zahl, Liste) und Zeitmarken ohne Zahl beenden die Bridge nicht, erster Schlag nach Verbinden vor dem ersten Play, Takt und Schlag bei 8/16/32 Steps, Stereo: Gegenphase wie Gleichphase, Lautheit eines 1-kHz-Sinus nach BS.1770 |
| `15-ipfs-delivery` | CID des Pakets und jeder Datei gleich der von Kubo (dag-pb-Baum), Veroeffentlichen ueber den Auslieferungs-Proxy, Rueckweg ueber das Gateway mit gleicher SHA-256, Range, Pin, Manifest ohne Zugangsdaten; erkannte Abweichungen (andere CID, kein Pin, gekipptes Bit, falsches Passwort/Token, http ohne TLS); Proxy: nur freigegebene Wege, erzwungene Parameter, CORS, Groessenlimit, Sperre nach Fehlversuchen, Startpruefung der Konfiguration; Portscan von der externen Adresse (Kubo-API geschlossen, Proxy offen) |
| `16-compliance-a11y` | Datenverzeichnis vollstaendig (statisch und Laufzeit), JSON-Datenexport mit Schwaerzung und Opt-in, zweistufige Loeschung inkl. IndexedDB und Loeschnachweis, KI-Kennzeichnung in Grid, Bibliothek, JSON, MIDI, Rekordbox-XML, Remix, Mix-Snapshot und M3U8, KI-Kennzeichnung der Audio-Exporte (WAV, AIFF, MP3, Opus, M4A per ffprobe, Release-Datenblatt, menschlicher Take unmarkiert), Herkunft an den exportierten Take gebunden (Take-Wechsel waehrend Export und Release-Paket), keine Herkunft nach der Aufnahmegrenze und aus Patterns, die erst in der Ausklingphase nach Stop geladen werden, axe-core auf Seite und allen Panels, Tastaturbedienung mit Fokus-Rueckgabe, verdeckte Toggles |
| `17-galerie` | Artwork-Galerie: WebP-Dateien ohne EXIF und C2PA der Quelle, Groessen wie angegeben, XMP-KI-Kennzeichnung genau bei belegter Herkunft, sichtbare Herkunft je Bild, Alt-Texte, Grossansicht per Tastatur (Pfeiltasten, Escape, Fokus-Rueckgabe), axe-core |
| `18-sequencer-timing` | Instrumente starten zur geplanten Audio-Zeit: exakter Step-Abstand, Beat-Zeit der Visuals gleich Startzeit, erster Step auch bei belastetem Haupt-Thread mit Startvorlauf, Swing verschiebt die ungeraden Steps, geplanter Start ohne 440-Hz-Klick, wiederverwendeter Pool-Knoten klingt fuer die vorige Stimme normal aus, Stop verwirft vorausgeplante Steps, Vorhoeren klingt sofort |
| `19-security` | Sicherheitsbasis (Phase 46): CSP-Direktiven und Hashes, keine Inline-Handler und keine fremden Ressourcen im Quelltext, jede HTML-Interpolation maskiert (`security-scan.js`, acorn-AST; Escaper ueber ihre Bindung am Aufruf aufgeloest und in einer VM geprueft, mit Selbsttest), Inline-Handler auch gross geschrieben und ohne Anfuehrungszeichen, Lizenzen und lamejs-Hash, frischer Start und Rundgang durch alle Panels (ueber ihre Toggles) nur mit Anfragen an die eigene Origin, CSP-Verletzung in einem Worker wird erkannt, Cloud-Sync-Dialog meldet fehlendes Firebase-SDK, lamejs aus `assets/vendor`, CSP blockiert Inline-Handler, eingeschleuste Skripte, `eval`, `new Function` und Klartext-Abrufe; Dispatcher (Bubbling, `stopPropagation`, `preventDefault`, `this`, Platzhalter, unbekannte Aktion); ohne CSP (nur Escaping): XSS-Nutzlasten ueber Remix-Preset-Import und gespeicherte Presets, Sample-Dateiname, Pattern-Name, KI-Antwort, Live-Raum aus zweitem Tab, Analytics-CSV, Release-Metadaten |
| `20-werkzeug-dock` | Werkzeug-Dock: jeder runde Rand-Button genau einmal im Menue "Werkzeuge", am Rand ausgeblendet, Zaehler und eindeutige, sortierte Beschriftungen; Tastatur (Fokus auf ersten Eintrag, Escape mit Fokus-Rueckgabe), Klick daneben schliesst, axe-core ohne Befunde, Eintrag loest den Original-Button aus; Galerie-Dialog blendet jedes Bild neu ein |
| `21-attrappen` | Keine Attrappen (Phase 47): keine doppelte Funktionsdeklaration auf oberster Ebene beider Inline-Skripte (acorn, mit Selbsttest), entfernte Attrappen (Stem-Trennung, Release-Planung, Phase-33-Workspaces) und unbelegte Angaben (Voice, Haptik, WebRTC, Prozentwerte, "6.5K", "Zero Dependencies") nicht mehr im Quelltext; frischer Start mit allen Panels ohne Netzvorgang zeigt kein "delivered", "Synced" oder "separated"; Hero-Zahlen aus `features` und `AI_SYSTEMS`; Cloud Sync ohne Verbindung bleibt "nicht verfuegbar"; Effekte halten `effectsParams` aktuell und nehmen Reverb-Automation auf; Altdaten der Workspaces werden beim Start geloescht; Kommentar ohne Live-Raum legt nichts ab |
| `22-ki-proxy` | KI-Proxy (Phase 49) mit Attrappe der Messages-API: nur `POST /v1/messages` mit Anmeldung (401, 404, 405, 415), nur `messages`, `max_tokens` und `system` (400 fuer Modell, Stream, Temperatur, Tools, zu grosses `max_tokens`), 413 fuer grosse Bodies; der Proxy setzt Schluessel, `anthropic-version`, Modell und Denkaufwand, mit und ohne Server-Fallbacks; Kontingent je Minute und Tag, Sperre nach 10 Fehlversuchen; Protokoll ohne Prompt, Schluessel, Passwort und IP; unsichere Konfiguration bricht den Start ab. App: Generate und Remix ueber den Proxy (Denkblock vor Text, Herkunft mit Modell aus der Antwort), der Schluessel in keiner Anfrage, keinem Speicher und keinem Export, Anmeldung im Export geschwaerzt; Verweigerung, 401 und ungueltige Adresse verstaendlich gemeldet; alter Schluessel wird einmal geloescht, mit Hinweis |
| `23-ki-kennzeichnung-video` | KI-Kennzeichnung Video und WAV (Phase 50): KI-Pattern ab der Mitte der Video-Aufnahme ergibt Matroska-Tags `COMMENT`, `AI_GENERATED`, `AI_PROVENANCE` (ffprobe und mkvinfo), vollstaendig dekodierbare Datei mit Bild- und Opus-Spur, Einblendung erst ab dem KI-Inhalt und dann in jedem Frame (Pixelpruefung des Streifens); Video ohne KI ohne Tags und Einblendung; Remux einer Live-WebM mit unbekannten Groessen und eigenen Tags (Tags bleiben, Pakete unveraendert); WAV mit KI traegt iXML (wohlgeformt, escaped), ohne KI keinen iXML-Chunk |
| `24-cloud-sync` | Cloud Sync (Phase 48): ohne Einwilligung und Anmeldung kein Abruf an Google und kein Firebase-SDK, ehrlicher Status; veraendertes SDK scheitert an SRI mit klarer Meldung. Gegen den Emulator: Hochladen in einem Browserkontext, Laden in einem zweiten, Anmeldung bleibt nur im Tab (Neuladen ja, neuer Tab nein), Export mit Sync-Status und geschwaerzter Anmeldung; gleichzeitige Aenderung ergibt Konflikt mit beiden Fassungen (Cloud unter der ID, lokale als Kopie); Loeschung als Grabstein, zweites Geraet zieht nach; Datenschutz-Loeschung mit falschem Passwort bricht ab und loescht nichts, mit richtigem Passwort sind Patterns und Konto weg. Rules-Tests (`deploy/firebase/test/rules.test.cjs`): fremde uid, ohne Anmeldung, fremder Pfad, Revisionen, Form und Groesse, ID-Format, Grabstein, gleichzeitige Transaktionen |
| `25-collab-relay` | Collab-Relay (Phase 51): Protokoll im Testprozess — Raum anlegen mit drei Tokens, Doppel-Anlegen abgewiesen, Editor-Operationen verteilt (mit Relay-Verbindungsnummer), Viewer mit manipuliertem Client serverseitig abgewiesen (Grid-Op unter fremder ID), Kommentare fuer jede Rolle, Zustand nur von Editor/Besitzer; falsches und fremdes Token fatal, `/healthz` ohne Inhalt, `/relay` nur per Upgrade, andere Pfade 404; Grenzen: 1009 bei zu grosser Nachricht, 1008 bei Ratenueberschreitung, Raumvoll-Abweisung; Protokoll enthaelt keine Schluessel, Client-IDs oder Tokens. Zwei Geraete im Browser: Konvergenz in beide Richtungen bei abgeklemmtem BroadcastChannel (nur Relay), Rollenvergabe ueber die Anwesenheitsliste, Verbindungsunterbrechung mit Nachlauf gepufferter Operationen |
| `26-stems` | Stem-Trennung (Phase 52): STFT/ISTFT gegen numpy-Referenz und Rundlauf; ohne nutzbares WebGPU (kein `navigator.gpu`, kein Adapter, Software-Adapter, Fallback-Adapter) Hinweis ohne Abruf von Modell oder Runtime, CPU nur auf Klick; fehlendes Modell mit Installationshinweis; veraendertes Modell (SHA-256) und veraenderte Runtime (SRI) werden nicht ausgefuehrt; Abbruch beendet den Worker; die synthetische 30-s-Mehrspur wird ueber die App-Pipeline getrennt, SDR je Stem ueber den Schwellen (Laufzeit in der Ausgabe); Wiedergabe, WAV und ZIP mit KI-Kennzeichnung (INFO, `aipv`, iXML); Dock und axe |
| `27-bildschirmleser` | Bildschirmleser-Aufgaben (Phase 53), nur ueber Tastatur und Accessibility-Tree: Raster mit Rollen, Namen und Zustaenden, Pfeiltasten, Leertaste, ein Tabstopp, Schritt-Menue mit Fokusrueckgabe, Wiedergabe-Ansagen ohne Symbol und ohne Daueransage, Speichern und Export mit Ansage, Datenschutz-Panel (Ueberschriften, Statusregion, zweistufige Loeschung), Live-Raum (Raum, Beitritt, Austritt), `lang` und `aria-current`; Raster, Presets und Pattern-Laenge stimmen mit dem Modell ueberein |

Jeder Test schlaegt zusaetzlich fehl, wenn auf der Seite unerwartete Fehler oder Konsolenfehler auftreten (Fixture `app` in `helpers.js`). Erwartete Fehler meldet ein Test ausdruecklich mit `app.allowErrors(/.../)`. Da der Browser jede CSP-Verletzung als Konsolenfehler meldet, ist damit jeder Spec zugleich ein Test auf "keine CSP-Verletzung". Die Fixture setzt dazu fuer den ganzen Browser-Kontext einen `securitypolicyviolation`-Listener (auch zweite Tabs) und stellt ihn dem Quelltext von Worker- und Worklet-Blobs voran.

Seit Phase 46 gilt eine strenge Content Security Policy. Test-Skripte (axe-core, Generatoren) werden mit `injectScript(page, datei)` aus `helpers.js` eingespielt: eine Route liefert die Datei unter `/__test__/` der eigenen Origin aus. `page.addScriptTag({ path })` setzt den Inhalt inline ein und wuerde blockiert. Nach einer Aenderung an einem Inline-Skript in `index.html` muessen die Hashes erneuert werden: `node ../tools/csp-hash.cjs --write` (die CI prueft mit `--check`).

Die runden Rand-Buttons sind seit dem Werkzeug-Dock ausgeblendet. Specs oeffnen ein Werkzeug mit `openTool(page, '#buttonId')` aus `helpers.js`: das Menue "Werkzeuge" oeffnen und den Eintrag mit `data-tool-for="buttonId"` waehlen.

## Grundsaetze

- Ein Worker, keine automatischen Wiederholungen: Die Tests messen Zeitverlaeufe; ein roter Test ist ein Befund.
- Toleranzen stammen aus Normen (EBU 3341: +/-0,1 LU) oder aus dokumentierten Eigenschaften (MP3-Encoderverzoegerung 1105 Samples, Dither hoechstens 1,6 LSB).
- Neue Phasen bringen ihre Abnahmekriterien als Spec in diesem Verzeichnis mit.

## CI-Artefakte

Der Workflow `.github/workflows/beat-architekt-tests.yml` laedt je Lauf hoch (Actions-Seite des Laufs, Abschnitt "Artifacts"):

| Artefakt | Wann | Inhalt | Aufbewahrung |
| --- | --- | --- | --- |
| `beat-architekt-demo-<sha>` | nur bei gruenem Lauf | `index.html`, `assets/`, `docs/`, `BUILD-INFO.txt` (Commit, Lauf, SHA-256 je Datei) | 30 Tage |
| `beat-architekt-release-paket-beispiel-<sha>` | nur bei gruenem Lauf | Release-Paket (ZIP) aus `09-release-package`, ERN-XML schema-geprueft | 30 Tage |
| `beat-architekt-testbericht-<run>-<versuch>` | immer | Playwright-HTML-Bericht, `reports/junit.xml`, Testausgaben | 14 Tage |

Die Job-Zusammenfassung zeigt die Testzahlen aus dem JUnit-Bericht und die Namen der Artefakte. Pruefen eines heruntergeladenen Demo-Pakets: im entpackten Ordner `grep -E '^[0-9a-f]{64}' BUILD-INFO.txt | sha256sum -c`.
