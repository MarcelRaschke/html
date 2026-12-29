# Beat Architekt: Roadmap Phase 46 bis 53

Stand: 2026-12-09, Basis `main` nach #322 (ccfb5e3c). Offen sind zu diesem Zeitpunkt #323 (Phase 43 Nachtrag) und #324 (Sequencer-Timing).

Fortsetzung von [ROADMAP-PHASE-35-45.md](ROADMAP-PHASE-35-45.md). Die Leitlinie bleibt gleich: Jede Phase ersetzt eine Attrappe durch eine messbar funktionierende Implementierung oder schliesst eine Luecke in Sicherheit, Datenschutz oder Bedienbarkeit. Neue Panels ohne echte Funktion sind nicht Teil der Roadmap. Zeilenangaben beziehen sich auf `demos/beat-architekt/index.html` in ccfb5e3c (19 609 Zeilen) und dienen nur der Orientierung, massgeblich sind die Funktionsnamen.

Festgelegte Entscheidungen:

- Stem-Trennung: zuerst die Attrappe entfernen, spaeter echt umsetzen (Phase 47 und 52).
- Cloud Sync: den Firebase-Weg reparieren, nicht ersetzen. Die Release-Planung aus Phase 30.5 entfaellt (Phase 47 und 48).
- Server: derselbe Stack wie in Phase 44. Jeder Dienst ist ein kleiner Node-Prozess ohne npm-Pakete im Docker-Compose-Stack unter `deploy/ipfs/`, hinter TLS und Anmeldung nach dem Muster von `delivery-proxy.cjs`. Er laeuft lokal und auf einem eigenen Server und wird in der CI mit dem echten Stack getestet (Phase 49 und 51).

## 1. Bestandsaufnahme nach Phase 45

| Bereich | Stand im Code | Bewertung |
|---|---|---|
| Ausgabe von Nutzer- und Dateidaten | `innerHTML` mit unmaskierten Werten: Samplename (Z. 8703), Name des Remix-Presets (Z. 11939), Namen in der Pattern-Warteschlange (Z. 7823), Aufnahmen (Z. 7693), Mix-Meldungen (Z. 7120), Titel in der Release-Planung (Z. 15587 bis 15693) | Stored XSS ueber den Import eines Remix-Presets moeglich, Phase 46 |
| Fremdabrufe beim Start | Google Fonts per `@import` (Z. 9), Firebase-SDK von gstatic (Z. 647 bis 649), TF.js und onnxruntime von jsDelivr bei jedem Start ueber `initializeStemSeparation()` (Z. 13643, 13653, Aufruf Z. 19286), lamejs von jsDelivr (Z. 4306); keine CSP, kein SRI | Uebermittlung der IP-Adresse ohne Anlass; `DATA_REGISTRY.transfers` nennt diese Abrufe nicht, Phase 46 |
| Neural Stem Separation (27.1, 27.2, 27.7, 28, 29) | `createStemBuffer()` erzeugt skaliertes Rauschen, `computeFFTMagnitude()` rechnet keine FFT; Latenzwerte aus 27.7 fest hinterlegt; Folgecode aus 28 und 29 (Modulation je Stem, Routing, Phasenausrichtung) grossteils nie erreicht; `exportStemAsWAV()` und `encodeStemWAV()` schreiben keine Metadaten, Qualitaetsstufe `'hq'` und `'high-quality'` uneinheitlich | Attrappe, Phase 47 entfernt, Phase 52 baut neu |
| Release-Planung (30.5) | `monitorScheduledReleases()` setzt geplante Releases nach 2 s auf "delivered"; Batches, Regeln und Workflows laufen nie | Attrappe ohne Gegenstelle, Phase 47 |
| Cloud Sync (Phase 7) | Der echte Code (`initCloudSync()` Z. 10393 mit `initializeApp`, `signInAnonymously`, `syncPatternToCloud()`, `loadPatternsFromCloud()`) wird durch einen Stub gleichen Namens (Z. 11458) ueberschrieben, der "Synced" meldet; `firebaseDb` wird nie gesetzt; `resolveConflict()` aus Phase 33 (Z. 16440) ueberschreibt die aus Phase 7 (Z. 10502) | falsche Erfolgsmeldung, Phase 48 |
| Workspaces (Phase 33) | Abschnitt Z. 16353 bis 16656, nur localStorage, grossteils toter Code neben der echten Kollaboration aus Phase 41 | Phase 47 |
| Landing Page | Angaben ohne Grundlage: Voice Control, Haptic Feedback, WebRTC, Mobile Companion, Genauigkeiten 94 / 99,2 / 92 %, "6.5K+" Zeilen, "0 Dependencies"; der "Neural Visualizer" ist eine Sinuskurve | irrefuehrend, Phase 47 |
| Anthropic-Aufrufe | drei `fetch`-Aufrufe direkt aus dem Browser, Modell fest `claude-opus-4-1`; nur `x-api-key` und `content-type`, ohne `anthropic-version`; Schluessel im Klartext in localStorage (`anthropicApiKey`, alt `claudeApiKey`); `generatePatternFromPrompt()` doppelt definiert (Z. 7230 tot, Z. 9973 aktiv) | offener Punkt 1 und 2 aus Phase 45, Phase 49 |
| KI-Kennzeichnung | Audio-Exporte gekennzeichnet (Phase 45); Video-Export (`startVideoExport()`, WebM ueber MediaRecorder) und Stem-Exporte ohne Kennzeichnung | offener Punkt 3 aus Phase 45, Phase 50 |
| Kollaboration (Phase 41) | Transport nur BroadcastChannel; `collabSend()` und `collabOnMessage()` sprechen den Kanal direkt an; die reine Dokumentlogik (`collabCreateDoc()`, `collabMerge()`, `collabAuthorize()`) ist transportunabhaengig | nur gleicher Browser, Phase 51 |
| Barrierefreiheit | axe-core ohne kritische und ernste Befunde (Phase 45); kein Test mit Bildschirmleser; Phase 53 hat einen Vorab-Audit ergänzt, die Läufe mit NVDA und VoiceOver fehlen weiter | offener Punkt 4 aus Phase 45, Phase 53 (abgenommen mit Vorbehalt) |
| Tests | Specs 01 bis 17 auf `main`, 18 mit #324; keiner deckt Stems, Cloud Sync, Release-Planung oder Workspaces ab | jede Phase bringt ihre Abnahme als Spec mit |

## 2. Abhaengigkeiten

```mermaid
graph LR
  P46[46 Sicherheitsbasis] --> P47[47 Attrappen entfernen]
  P46 --> P48[48 Cloud Sync Firebase]
  P46 --> P49[49 KI-Proxy]
  P47 --> P48
  P47 --> P52[52 Echte Stem-Trennung]
  P49 --> P51[51 Kollaboration Stufe 2]
  P50[50 KI-Kennzeichnung Video und Stems] --> P52
  P48 --> P53[53 Bildschirmleser-Test]
  P49 --> P53
  P50 --> P53
  P51 --> P53
```

Reihenfolge-Empfehlung: 46, 47, 49, 48, 50, 51, 52, 53.

- 46 steht vorn, weil die CSP festlegt, welche Ziele 48 und 49 ueberhaupt erreichen duerfen. Ausserdem schliesst sie eine ausnutzbare Luecke.
- 47 vor 48, weil die doppelte `resolveConflict()` und der Stub erst entfernt sein muessen, bevor der echte Sync-Code wieder greift.
- 49 vor 48, weil der Proxy vollstaendig im Repo-Stack testbar ist. Firebase braucht im Betrieb zusaetzlich ein eigenes Firebase-Projekt, im Test genuegt der Emulator.
- 52 erst nach 47 und 50, damit die neue Trennung auf sauberem Code aufsetzt und ihre Exporte von Anfang an gekennzeichnet sind.
- 53 zuletzt, weil 47 bis 51 die Oberflaeche noch veraendern.

## 3. Phasen

### Phase 46: Sicherheitsbasis im Browser

Ziel: Kein Fremdinhalt wird als HTML ausgefuehrt. Beim Start gibt es keinen Netzabruf, der nicht im Datenverzeichnis steht.

Umfang:

- Alle `innerHTML`-Stellen mit Nutzer-, Datei- oder Importdaten laufen ueber eine zentrale Escape-Funktion oder werden auf `textContent` und DOM-Knoten umgestellt. Das gilt fuer alle in Abschnitt 1 genannten Stellen und fuer jede weitere, die ein statischer Test findet.
- Content Security Policy als `<meta http-equiv>`:
  - `default-src 'self'`
  - `script-src` mit Hash fuer das Inline-Skript, ohne `unsafe-eval`
  - `connect-src` nur fuer die eigene Origin und ausdruecklich konfigurierte Ziele (Proxy, Firebase, Bridge, IPFS-Proxy)
  - `object-src 'none'`, `base-uri 'none'`
- Schriften und lamejs werden selbst gehostet. Wo ein Fremdabruf bleibt, sichert Subresource Integrity ihn ab.
- Das Laden von TF.js und onnxruntime beim Start entfaellt.
- `DATA_REGISTRY.transfers` und `notStored` werden an den tatsaechlichen Stand angepasst.

Abnahme:

- Ein neuer Spec setzt in jeden Eingabepfad eine XSS-Nutzlast ein, auch ueber Preset-Import, Sample-Upload und Pattern-Import. Kein Skript wird ausgefuehrt, kein Ereignis-Handler feuert.
- Das Netzwerkprotokoll eines frischen Starts enthaelt nur Anfragen an die eigene Origin.
- In keinem bestehenden Spec erscheint eine CSP-Verletzung (`securitypolicyviolation`).
- Ein statischer Test findet keine Template-Interpolation in `innerHTML` ohne Escape-Aufruf.

Stand: umgesetzt (2026-12-10), Abnahme `tests/specs/19-security.spec.js`. Abweichungen vom Plan, nach Abstimmung:

- `default-src 'none'` statt `'self'`; jede Ressourcenart ist einzeln freigegeben.
- `script-src` ohne `'unsafe-inline'`: alle 276 Inline-Handler (246 im HTML, 30 in JS-Vorlagen) sind durch `data-<ereignis>`-Attribute und einen delegierten Listener ersetzt; beide Inline-Skripte stehen mit SHA-256 im Meta-Tag (Pflege mit `tools/csp-hash.cjs`, Pruefung in der CI).
- `connect-src` erlaubt https und wss allgemein, Klartext nur zu 127.0.0.1 und localhost. Die Ziele (Anthropic, IPFS-Proxy, Bridge) sind frei konfigurierbar; eine feste Liste wuerde eigene Server ausschliessen. Firebase entfaellt vorerst: das SDK wird nicht mehr geladen, Phase 48 bringt es selbst gehostet und erst nach dem Opt-in.
- Subresource Integrity ist nicht noetig, weil kein Fremdabruf bleibt. lamejs ist gegen den npm-Stand gehasht und im Test festgehalten.
- Acht Buttons im Stem-Panel riefen nicht vorhandene Funktionen auf (`showCrossStemRoutingModal`, `togglePerStemModulationPanel`) und sind entfallen; Phase 47 entfernt das Panel ohnehin.
- `[::1]` ist fuer den IPFS-Proxy nicht mehr zulaessig, weil die CSP keine IPv6-Literale freigibt.

### Phase 47: Attrappen und toten Code entfernen

Ziel: Keine Funktion meldet einen Erfolg, den es nicht gab, und kein Panel verspricht eine Faehigkeit, die der Code nicht hat.

Umfang:

- Die Stem-Attrappe wird entfernt: Phase 27.1, 27.2 und 27.7, Modulation je Stem aus 28, Routing, Playhead-Synchronisation und Phasenausrichtung aus 29, samt Panel und Exporten. Das Panel kommt erst mit Phase 52 zurueck.
- Die Release-Planung aus Phase 30.5 entfaellt mit Panel, Speicher und `monitorScheduledReleases()`. Die Auslieferung laeuft ueber das Release-Paket (Phase 38) und IPFS (Phase 44).
- Der tote Workspace-Code aus Phase 33 wird entfernt. Die Kollaboration aus Phase 41 bleibt.
- Die Landing Page beschreibt nur noch, was vorhanden ist. Genauigkeitsangaben erscheinen nur mit Messung im Repo.
- Doppelte Funktionsdeklarationen werden aufgeloest. Es bleibt die Fassung, die heute tatsaechlich wirkt; Ausnahmen (Cloud Sync) regelt Phase 48.
- Daten der entfernten Funktionen in localStorage werden einmalig geloescht und aus `DATA_REGISTRY` gestrichen.

Abnahme:

- Ein Spec stellt fest, dass keine Statusmeldung "delivered", "Synced" oder "separated" ohne zugehoeriges Netzwerk- oder Rechenereignis erscheint.
- Ein statischer Test findet keine doppelte Funktionsdeklaration.
- Alle Specs bleiben gruen.
- Der PR nennt Dateigroesse und Zeilenzahl vorher und nachher.

Stand: umgesetzt (2026-12-10), Abnahme `tests/specs/21-attrappen.spec.js`. `index.html` schrumpft von 19 860 auf 16 563 Zeilen (911 812 auf 774 924 Bytes). Abweichungen vom Plan, nach Abstimmung:

- Cloud Sync: Die verdeckten Phase-7-Fassungen von `initCloudSync`, `enableCloudSync`, `updateSyncStatusBadge`, `showCloudSyncSettings`, `closeCloudSyncModal`, `testCloudConnection` und `clearCloudCredentials` sind schon jetzt entfernt, damit der statische Test ohne Ausnahmeliste auskommt. `enableCloudSync` meldet "synced" nur noch mit bestehender Verbindung (`firebaseDb`); ohne SDK bleibt der Badge auf "nicht verfuegbar". Den echten Firebase-Weg baut Phase 48 auf `syncPatternToCloud`, `loadPatternsFromCloud` und `resolveConflict` (Phase 7) neu auf, die bleiben.
- Mit `resolveConflict` aus Phase 33 entfaellt auch die Ueberschreibung der Phase-7-Fassung.
- Effekte: Bei `updateCompressor`, `updateEQ`, `updateDelay` und `updateReverb` bleibt die wirksame Fassung. Sie schreibt jetzt aber wieder `effectsParams` (der LFO las sonst veraltete Werte) und nimmt in `updateReverb` Automation auf; beides konnte nur die verdeckte Fassung.
- Phase 41 haengt nicht mehr an Phase 33: Die Rollen stehen in `COLLAB_ROLES`; ein Kommentar ohne Raum legt nichts mehr lokal ab, sondern zeigt einen Hinweis.
- Landing Page: Sechs Karten ohne Code entfallen (Voice Commands, STEM Isolation, Predictive Mix Points, Neural Style VFX, Haptic Feedback, Mobile Companion). Die uebrigen sieben beschreiben den Code ohne Prozent- und Latenzangaben. Die Hero-Zahlen werden aus `features` und `AI_SYSTEMS` gezaehlt. Die Preset-Knoepfe heissen "Presets" statt "AI Patterns", der Visualizer ist als Animation ohne Audiobezug benannt.

### Phase 48: Cloud Sync mit Firebase reparieren

Ziel: Patterns werden tatsaechlich ueber Geraete synchronisiert. Ohne Verbindung sagt der Status ehrlich "nicht verbunden".

Umfang:

- Der echte Code aus Phase 7 wird wieder wirksam: `initCloudSync()`, anonyme Anmeldung, `syncPatternToCloud()`, `loadPatternsFromCloud()` und `resolveConflict()` aus Phase 7. Der Stub und die Ueberschreibung aus Phase 33 entfallen.
- Das Firebase-SDK wird selbst gehostet und mit SRI geladen, und zwar erst, wenn die Person Cloud Sync mit eigener Firebase-Konfiguration ausdruecklich einschaltet. Ohne Konfiguration geht kein Abruf an Google.
- Die Statusanzeige folgt echten Callbacks: verbunden, synchronisiert mit Zeitstempel, Fehler mit Grund.
- Firestore Security Rules unter `deploy/firebase/`: Lesen und Schreiben nur im eigenen Pfad der uid. Dazu eine Anleitung fuer das eigene Projekt, mit der Region `europe-west6` (Zuerich) als Empfehlung.
- Datenschutz:
  - Opt-in mit Hinweis auf die Uebermittlung an Google.
  - Eintrag in `DATA_REGISTRY` mit Drittland je nach Region.
  - Die Loeschung im Datenschutz-Panel entfernt auf Wunsch auch die Cloud-Daten der uid.
  - Der Datenexport enthaelt den Sync-Status.

Abnahme:

- Specs gegen den Firebase Local Emulator (Auth und Firestore) pruefen:
  - Hochladen in einem Browserkontext und Laden in einem zweiten.
  - Konflikt bei gleichzeitiger Aenderung mit dokumentiertem Ergebnis.
  - Loeschung lokal und in der Cloud.
- Rules-Tests zeigen, dass Zugriffe auf eine fremde uid abgewiesen werden.
- Ohne Konfiguration zeigt das Netzwerkprotokoll keinen Abruf zu Google-Domains.
- Ein neuer CI-Job startet den Emulator.

Stand: umgesetzt (2026-12-18), Abnahme `tests/specs/24-cloud-sync.spec.js` und `deploy/firebase/test/rules.test.cjs`. Fuer den Betrieb braucht es ein eigenes Firebase-Projekt; Repo und CI kommen ohne aus. Festlegungen und Abweichungen, nach Abstimmung:

- Anmeldung mit E-Mail und Passwort statt anonym: Eine anonyme uid gilt nur in einem Browser, ein Abgleich zwischen Geraeten waere damit nicht moeglich. Ein neues Konto braucht ein Passwort mit mindestens 12 Zeichen.
- Die Sitzung gilt nur fuer den Tab (`SESSION`-Persistenz). Ein neuer Tab oder Browserstart verlangt eine neue Anmeldung; im Speicher bleibt keine dauerhafte Anmeldung.
- Der Code aus Phase 7 wird nicht wiederbelebt, sondern ersetzt: Revisionen je Pattern (`rev`, in den Rules genau +1 je Aenderung), Abgleich in drei Schritten (Loeschungen, Laden, Hochladen) und Transaktionen. Ein gleichzeitiger Schreibvorgang scheitert an den Rules und wird als Konflikt behandelt.
- Konflikt: Beide Fassungen bleiben. Die Cloud-Fassung behaelt die ID, die lokale wird als Kopie "Name (Konflikt Datum)" gespeichert und hochgeladen. Geloescht auf einem Geraet und geaendert auf einem anderen ergibt die Wiederherstellung der lokalen Fassung.
- Loeschung lokal: Grabstein in der Cloud (ohne Inhalt), andere Geraete ziehen nach. Loeschung im Datenschutz-Panel: auf Wunsch alle Cloud-Patterns und das Firebase-Konto, nach erneuter Passworteingabe; scheitert die Cloud, wird lokal nichts geloescht.
- SDK: Compat-Build 13.5.1 (App, Auth, Firestore) unter `assets/vendor/firebase-13.5.1/`, SRI sha384, geladen erst nach Einwilligung und Anmeldung. `tools/firebase-vendor.cjs` prueft die Dateien gegen das npm-Paket.
- Region: Auswahl im Dialog (Zuerich empfohlen); `DATA_REGISTRY` nennt das Drittland je nach Region und den Hinweis, dass Firebase Authentication auch in den USA verarbeitet.
- CI: Job "Cloud Sync (Firebase-Emulator)" mit Java 25 (firebase-tools 16) fuehrt Rules-Tests und Spec 24 aus und bricht ab, wenn ein Emulator-Test uebersprungen wurde.

### Phase 49: KI-Proxy

Ziel: Der Anthropic-API-Schluessel verlaesst nie den Server, und die Aufrufe entsprechen der aktuellen API.

Umfang:

- `deploy/ipfs/ai-proxy.cjs`, ein Node-Prozess ohne Pakete, laeuft als eigener Dienst im Compose-Stack und folgt dem Muster von `delivery-proxy.cjs`:
  - TLS.
  - Anmeldung mit nicht naheliegendem Benutzernamen und Mindestlaenge des Passworts, Sperre nach Fehlversuchen.
  - Kein Start mit Klartext-HTTP auf einer oeffentlichen Adresse.
- Der Proxy laesst nur `POST /v1/messages` durch und setzt `x-api-key` und `anthropic-version` selbst.
- Modell und Obergrenze fuer `max_tokens` sind serverseitig konfiguriert. Die App sendet kein Modell mehr fest als `claude-opus-4-1`.
- Ratenbegrenzung je Anmeldung. Das Protokoll enthaelt keine Prompts und keine Antworten.
- In der App:
  - Die Proxy-Adresse ersetzt das Schluesselfeld.
  - Vorhandene Schluessel (`anthropicApiKey`, `claudeApiKey`) werden einmalig geloescht, mit Hinweis an die Person.
  - Die tote erste Definition von `generatePatternFromPrompt()` faellt weg.
  - `DATA_REGISTRY` nennt den eigenen Proxy als Empfaenger und Anthropic als Auftragsverarbeiter dahinter.

Abnahme:

- Ein Spec mit Mock-Upstream im Stack stellt sicher, dass der Schluessel in keiner Browser-Anfrage, in keinem localStorage- oder IndexedDB-Eintrag und im Datenexport nicht erscheint.
- Ohne Anmeldung antwortet der Proxy mit 401. Andere Pfade und Methoden werden abgewiesen. Ueberschreitungen von Token- und Ratenlimit werden abgewiesen.
- Der Proxy sendet `anthropic-version`.
- Ein CI-Job mit echtem Compose-Stack und Portscan zeigt, dass nur der Proxy-Port erreichbar ist.

Stand: umgesetzt.
- Proxy `deploy/ipfs/ai-proxy.cjs` mit Compose-Dienst `ai-proxy` im Profil `ki` (Port 8444, nur Netz `edge`).
- Attrappe der Messages-API `deploy/ipfs/test/mock-anthropic.cjs` mit `docker-compose.test.yml` fuer CI.
- Modell `claude-opus-5-5`, Denkaufwand `medium`, `max_tokens` hoechstens 16000, Kontingent 10 je Minute und 300 je Tag, Server-Fallbacks an.
- App: Proxy-Adresse in localStorage, Anmeldung nur fuer die Sitzung in sessionStorage; im Export geschwaerzt (Luecke im Export von sessionStorage-Geheimnissen dabei geschlossen).
- Abnahme: `tests/specs/22-ki-proxy.spec.js` sowie der CI-Job "IPFS-Knoten" mit Portscan (offen nur 8443 und 8444) und curl-Pruefungen gegen den KI-Proxy.
- Die doppelte Definition von `generatePatternFromPrompt()` war bereits mit Phase 47 entfernt.

### Phase 50: KI-Kennzeichnung fuer Video und Stems

Ziel: Die Kennzeichnung nach EU AI Act Art. 50 deckt alle Exporte ab.

Umfang:

- WebM-Export:
  - Maschinenlesbare Kennzeichnung in Matroska-Tags, per Remux nach der Aufnahme. Grundlage ist dieselbe Herkunft, die fuer Audio-Exporte gilt (`aiProvenance()`, Erfassung im Take).
  - Sichtbare Einblendung, wenn im Take KI-Inhalt lief.
- Stem-Exporte (ab Phase 52) tragen die Kennzeichnung in RIFF-INFO und iXML wie die WAV-Exporte aus Phase 45.
- Audio-Wasserzeichen: ein Bewertungsdokument mit Verfahren, Robustheit gegen MP3/AAC und Pegelaenderung und einer Entscheidung. Umgesetzt wird nur bei messbarer Robustheit.

Abnahme:

- `ffprobe` und `mkvinfo` zeigen die Kennzeichnung im WebM.
- Ein Take ohne KI-Inhalt bleibt ohne Kennzeichnung.
- Die Einblendung ist im exportierten Bild nachweisbar (Pixelpruefung eines Frames).

Stand: umgesetzt (2026-12-10), Abnahme `tests/specs/23-ki-kennzeichnung-video.spec.js`. Festlegungen und Abweichungen, nach Abstimmung:

- Die Einblendung steht ab dem ersten KI-Inhalt bis zum Ende der Aufnahme. Geprueft werden alle Frames (4 pro Sekunde), nicht nur einer.
- Der Remux baut das Segment neu auf (SeekHead, Tags, Cluster, Cues) und liest auch unbekannte Groessen. Die Blockdaten bleiben unveraendert, der Test vergleicht alle Pakete.
- iXML kommt schon jetzt in jeden gekennzeichneten WAV-Export. Bisher hatten WAVs nur INFO und `aipv`; die Stems aus Phase 52 erben das ueber denselben Encoder.
- Das Wasserzeichen ist mit `tools/watermark-eval.cjs` gemessen. Es ist robust gegen MP3, AAC, Pegel und Resampling, versagt aber bei Ausschnitten, und die Hoerbarkeit ist nicht belegt. Entscheidung: nicht in der App (`docs/WASSERZEICHEN-BEWERTUNG.md`).
- Nebenbefund: Der Video-Export rief `createMediaStreamAudioDestination` auf, eine Funktion, die es nicht gibt; die Videos waren deshalb stumm. Jetzt `createMediaStreamDestination`, Spec 05 und 23 pruefen die Opus-Spur.

### Phase 51: Kollaboration Stufe 2

Ziel: Live-Raeume funktionieren ueber das Internet, nicht nur zwischen Tabs eines Browsers.

Umfang:

- Eine Transport-Schnittstelle trennt `collabSend()` und `collabOnMessage()` vom BroadcastChannel. BroadcastChannel bleibt als lokaler Transport erhalten.
- Die Dokumentlogik (`collabCreateDoc()`, `collabMerge()`, `collabAuthorize()`) wird unveraendert weiterverwendet.
- `deploy/ipfs/collab-relay.cjs`, ein WebSocket-Relay ohne Pakete, laeuft im selben Stack:
  - TLS und Anmeldung.
  - Raum-Token.
  - Serverseitige Rollenpruefung: Viewer duerfen nicht schreiben.
  - Begrenzung von Nachrichtengroesse und -rate.
  - Kein dauerhaftes Speichern der Inhalte.
- `DATA_REGISTRY` erhaelt das Relay als Empfaenger, mit Zweck und Speicherdauer.

Abnahme:

- Zwei Browserkontexte ueber das Relay konvergieren auf denselben Dokumentzustand.
- Ein Viewer wird serverseitig abgewiesen, auch mit manipuliertem Client.
- Nach einer Verbindungsunterbrechung geht keine Operation verloren.
- Ein CI-Job laeuft mit dem echten Stack.

Stand: umgesetzt (2026-12-20), Abnahme `tests/specs/25-collab-relay.spec.js` (Relay im Testprozess wie der KI-Proxy) und der CI-Schritt "Collab-Relay pruefen" gegen den echten Stack (Portscan um 8445 erweitert, WebSocket-Handshake, Roundtrip). Festlegungen und Abweichungen, nach Abstimmung:

- Rollen prueft das Relay gegen das Token der Verbindung (owner/editor/viewer), nicht gegen das Dokument: Grid- und Metadaten-Operationen (`s:`, `m:`) nur fuer Editor und Besitzer, Rollenvergaben (`member:`, `room:owner`) nur fuer den Besitzer, Kommentare (`c:`) fuer jede Rolle wie in `COLLAB_ROLES`. Die Dokumentrollen bleiben unveraendert; ein Editor-Token verleiht im Dokument weiter nur die Viewer-Rolle, bis der Besitzer die Rolle vergibt — Verteidigung in zwei Ebenen.
- Drei Tokens je Raum (Besitzer, Bearbeiter, Viewer), vergibt das Relay beim Anlegen an den Besitzer; ein zweites Anlegen ohne Token wird abgewiesen (kein Raumraub). Tokens leben nur im Arbeitsspeicher des Relays und in der Sitzung des Browsers (sessionStorage).
- BroadcastChannel bleibt neben dem Relay aktiv; `collabSend` und `collabOnMessage` sind gegen eine Transport-Schnittstelle (send/close) entkoppelt, beide Wege laufen gleichzeitig. `collabMerge` ist idempotent, doppelte Zustellung (lokal und Relay) ist harmlos.
- Unterbrechung: der Transport puffert ausgehende Operationen (bis 500) und waehlt mit Backoff neu; beim Beitritt liest er das Token neu aus der Sitzung, sodass der Besitzer mit seinem Token wiederkommt. Der Zustandsausgleich laeuft wie bisher ueber hello/state.
- Keine dauerhafte Speicherung: Raeume verfallen `RELAY_ROOM_TTL_MIN` (15) Minuten nach dem letzten Abgang; das Protokoll enthaelt keine Namen, Tokens oder Inhalte (Spec prueft das).
- Begrenzungen: Frame 64 KiB (1009), 30 Nachrichten je Sekunde (1008), 8 Mitglieder je Raum, 50 Raeume, Binary-Frames und unmaskierte Frames werden abgelehnt; WebSocket-Server ist handgeschrieben (RFC 6455), weil der Dienst ohne npm-Pakete auskommt.

### Phase 52: Echte Stem-Trennung

Ziel: Getrennte Stems (Vocals, Drums, Bass, Other) mit gemessener Qualitaet.

Umfang:

- Modell HTDemucs als ONNX, in einer von zwei Varianten:
  - im Browser ueber onnxruntime-web mit WebGPU, selbst gehostet und erst bei Bedarf geladen;
  - als Dienst im Compose-Stack auf eigener GPU-Maschine.
- Die Entscheidung faellt nach einer Messung von Laufzeit, Speicher und Modellgroesse, dokumentiert im PR.
- Modelllizenz und Herkunft werden im Repo dokumentiert.
- Das Stem-Panel kommt mit Fortschritt, Abbruch und Export zurueck. Die Exporte tragen die Kennzeichnung aus Phase 50.
- Ohne WebGPU beziehungsweise ohne Dienst erscheint ein klarer Hinweis. Es gibt keinen Ersatz durch eine Attrappe.

Abnahme:

- SDR je Stem gegen Referenz-Stems liegt ueber einer im PR festgelegten Schwelle. Referenz sind eigene Produktionen mit vorhandenen Einzelspuren; MUSDB18-HQ ist nur fuer Forschung lizenziert und kommt nicht ins Repo.
- Die Laufzeit fuer 30 s Audio ist dokumentiert.
- Ein Spec prueft den Hinweis ohne WebGPU.

Stand: umgesetzt (2026-12-20), Abnahme `tests/specs/26-stems.spec.js`. Modell, Export und Messung stehen in `deploy/stems/README.md`. Festlegungen und Abweichungen, nach Abstimmung:

- Variante Browser: Das Audio verlaesst das Geraet nicht, es gibt keinen weiteren Dienst und keine neue Uebermittlung. Die Messung sprach nicht dagegen: ein Segment (7,8 s) braucht mit WASM und einem Thread 14,9 s, 30 s Audio 94,3 s; WebGPU ist auf der Entwicklungsmaschine ohne GPU nur ueber SwiftShader messbar (324,5 s je Segment, also keine sinnvolle Zahl). Die GPU-Laufzeit misst `tools/stem-sdr.cjs` auf dem eigenen Rechner.
- Modell selbst exportiert: Der offizielle Meta-Checkpoint (MIT, SHA-256 festgehalten) wird mit `deploy/stems/export_htdemucs.py` ohne STFT nach ONNX gebracht (fp16-Gewichte, 90,6 MB, bitgleich reproduzierbar); STFT und ISTFT laufen in JavaScript im Worker. Abweichung zum PyTorch-Original: 9,8e-5 (Segment) und 9,4e-5 (Datei von 20 s), Grenze 1e-3.
- Ablage als GitHub-Release-Asset, nicht im Git-Verlauf. `tools/stem-assets.cjs` holt es, prueft die SHA-256 und kopiert die ONNX Runtime (1.31.1) aus dem npm-Paket nach `assets/`; beides ist gitignoriert und wird vor der Ausfuehrung gegen SHA-256 bzw. SRI aus `index.html` geprueft.
- Ohne WebGPU (Adapter fehlt oder nur Software wie SwiftShader) erscheint ein Hinweis; das Modell wird dann nicht geladen. Die CPU-Trennung startet nur auf Klick auf "Auf der CPU trennen (langsam)". Fehlt das Modell, steht der Installationshinweis im Panel.
- Referenz: eine deterministisch erzeugte synthetische Mehrspur (30 s, `tests/fixtures/stem-reference.js`) in CI mit festen Schwellen (Drums 20, Bass 12, Other 4, Vocals 3 dB; gemessen 27,96 / 18,83 / 7,53 / 4,77 dB). Eigene Produktionen misst `tools/stem-sdr.cjs` lokal. Die Referenz belegt die Pipeline, nicht die Qualitaet auf Musik.
- Die Stems tragen die Kennzeichnung (System `stems`, Methode `htdemucs-onnx-v1`) in INFO, `aipv` und iXML, auch einzeln oder als ZIP exportiert. Die CSP erhielt `'wasm-unsafe-eval'` (nur WebAssembly, kein `eval`).
- Obergrenze 8 Minuten Audio (Arbeitsspeicher).

### Phase 53: Bildschirmleser-Test

Ziel: Nachweis, dass die Anwendung mit NVDA (Windows) und VoiceOver (macOS) bedienbar ist.

Umfang:

- Ein Testprotokoll mit festen Aufgaben, zum Beispiel:
  - Pattern bauen
  - Abspielen und Stoppen
  - Exportieren
  - Datenschutz-Panel
  - Live-Raum
- Je Aufgabe und Panel wird das Ergebnis festgehalten.
- Die Befunde werden behoben.
- Das Protokoll liegt im Repo, mit Datum und Versionen von Browser, Bildschirmleser und Betriebssystem.

Abnahme:

- Alle Aufgaben sind ohne Blocker erledigt.
- axe-core bleibt ohne kritische und ernste Befunde.
- Fuer jede Behebung gibt es einen Regressionstest, wo das automatisch pruefbar ist.

Stand: abgenommen am 2026-12-29 auf Anweisung des Projektinhabers. Grundlage der Abnahme sind der Vorab-Audit und die Regressionstests; die Läufe mit NVDA und VoiceOver wurden nicht durchgeführt und sind nicht Teil dieser Abnahme (siehe Vorbehalt unten). Abnahme `tests/specs/27-bildschirmleser.spec.js`, Protokoll mit Aufgaben, Prüfstand und Befundliste in `docs/BILDSCHIRMLESER-PROTOKOLL.md`. Festlegungen und Abweichungen:

- Vorbehalt: Das Abnahmekriterium "Alle Aufgaben sind ohne Blocker erledigt" ist mit echten Bildschirmlesern nicht belegt. Belegt sind die Rollen, Namen, Zustände, Fokusfolge und Ansagetexte im Accessibility-Tree von Chromium. Aussprache, Browse- und Fokusmodus von NVDA und die VoiceOver-Rotor-Navigation sind ungeprüft. Die Läufe können jederzeit nachgeholt werden; das Protokoll bleibt dafür leer und vollständig vorbereitet.
- Die Läufe mit echten Bildschirmlesern kann kein Testlauf ersetzen; das Protokoll hat dafür leere Ergebnistabellen. Der Vorab-Audit prüft in Chromium Rollen, Namen, Zustände, Fokusfolge und den Ansagetext der Status-Region, nicht die Aussprache.
- Der Audit fand drei Blocker, die axe nicht meldet: das Schrittraster (128 `div` mit `onclick`, ohne Rolle, Namen und Fokus), das Schritt-Menü und die Karten der Features-Ansicht (`div` mit `onclick`). Alle sind behoben (ARIA-Raster mit einem Tabstopp, Pfeiltasten, Leertaste; Menü als Dialog mit Menü-Taste, Escape und Fokusrückgabe; Kartenkopf als Schaltfläche mit `aria-expanded`).
- Neu ist eine unsichtbare Status-Region (`#a11yAnnouncer`, `announce()`): Wiedergabe, Preset, Speichern, Export und Live-Raum werden angesagt; während der Wiedergabe sagt sie nichts pro Step an.
- Sprache: `lang="de"` am Dokument, `lang="en"` am englisch beschrifteten Bereich "Beat Architekt", an sieben englischen Panels und am Schritt-Menü.
- Zwei bestehende Funktionsfehler traten dabei zutage und sind behoben: Preset, Zufall, Leeren, Undo und KI änderten nur das Modell, das sichtbare Raster blieb leer; und die Pattern-Länge änderte die Spaltenzahl nicht (V9 und V10 im Protokoll).

## 4. Arbeitsweise

- Jede Phase ist ein eigener Draft-PR gegen `main`, Commits mit Sign-off (DCO).
- Die Abnahme liegt als Spec in `tests/specs`. Dienste werden in der CI mit dem echten Compose-Stack getestet.
- Serverdienste kommen ohne npm-Abhaengigkeiten aus und laufen mit demselben Code in Test und Betrieb.
- Verwaltungs- und API-Ports sind nie oeffentlich. Der Zugang laeuft nur ueber den Proxy mit Anmeldung, mit nicht naheliegenden Benutzernamen.
- Jede neue Uebermittlung an Dritte steht vor dem Merge in `DATA_REGISTRY` und in `DATENSCHUTZ-KI-BARRIEREFREIHEIT.md`.
