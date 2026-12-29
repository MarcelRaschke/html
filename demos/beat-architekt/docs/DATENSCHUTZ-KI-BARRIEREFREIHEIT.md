# Beat Architekt: Datenschutz, KI-Transparenz, Barrierefreiheit

Stand: 2026-12-18 (Phase 48). Abnahme: `tests/specs/16-compliance-a11y.spec.js`, Video und iXML `tests/specs/23-ki-kennzeichnung-video.spec.js`, Sicherheit `tests/specs/19-security.spec.js`, Cloud Sync `tests/specs/24-cloud-sync.spec.js`.

Dieses Dokument beschreibt den technischen Stand der Demo. Es ist keine Rechtsberatung; die Einordnung nach DSGVO, revDSG und EU AI Act ist vor einem produktiven Einsatz durch die verantwortliche Stelle zu pruefen.

## 1. Datenschutz (DSGVO, revDSG)

### 1.1 Verzeichnis der lokal gespeicherten Daten

Massgeblich ist die Konstante `DATA_REGISTRY` in `index.html`. Der Test prueft, dass jeder Schluessel, den der Quelltext mit `localStorage.setItem` schreibt, dort eingetragen ist (statisch) und dass nach Nutzung der App keine weiteren Schluessel im Speicher liegen (Laufzeit).

| Speicher | Schluessel / Store | Zweck | Kategorie |
|---|---|---|---|
| localStorage | `beatArchitekt.aiMixBalanceProfile` | Zielprofil der KI-Mix-Frequenzbalance | Einstellung |
| localStorage | `aiProxyUrl` | Adresse des eigenen KI-Proxys (Phase 49) | Konfiguration |
| localStorage | `firebaseApiKey` | Schluessel des eigenen Firebase-Projekts | Zugangsdaten (geheim) |
| localStorage | `firebaseProjectId`, `firebaseAuthDomain` | Cloud-Sync-Konfiguration | Konfiguration |
| localStorage | `firebaseRegion` | Region der eigenen Firestore-Datenbank, Grundlage der Drittland-Angabe (Phase 48) | Konfiguration |
| localStorage | `firebaseEmulatorHost` | lokaler Firebase-Emulator fuer die Entwicklung, nur 127.0.0.1 oder localhost (Phase 48) | Konfiguration |
| localStorage | `cloudSyncEnabled` | Einwilligung in Cloud Sync | Einstellung |
| localStorage | `cloudSyncDeletes` | geloeschte Patterns, deren Loeschung noch in die Cloud muss (nur ID und Revision) | Technisch |
| localStorage | `remixPresets` | Remix-Presets | Inhalt |
| localStorage | `phase34Setlist` | letzte KI-Setlist | Inhalt, KI-generiert |
| localStorage | `beatArchitekt.privacyLog` | Loeschnachweis ohne Inhalte | Nachweis |
| sessionStorage | `baCollabIds` | Technische Client-ID je Live-Raum (Phase 41), zufaellig, endet mit dem Tab | Technisch |
| sessionStorage | `aiProxyAuth` | Anmeldung am eigenen KI-Proxy (Basic-Auth), endet mit dem Tab | Zugangsdaten (geheim) |
| sessionStorage | `firebase:authUser:*` | Anmeldung am eigenen Firebase-Projekt (E-Mail, uid, ID- und Refresh-Token), vom SDK geschrieben, endet mit dem Tab (Phase 48) | Zugangsdaten (geheim) |
| IndexedDB `iVDJBeatArchitekt` | `patterns` | Pattern-Bibliothek inkl. KI-Herkunft | Inhalt |
| IndexedDB `iVDJBeatArchitekt` | `automation` | Automationskurven, Modulationsmatrix | Inhalt |
| IndexedDB `firebase-heartbeat-database` | (SDK) | Datum der letzten Nutzung je Tag, als Header an Firebase; nur nach Anmeldung (Phase 48) | Technisch |
| IndexedDB `firebaseLocalStorageDb` | (SDK) | Anmeldespeicher des SDK; bei Persistenz `SESSION` leer (Phase 48) | Technisch |

Seit Phase 47 entfallen die Workspaces aus Phase 33. Ihre Schluessel `collaborationWorkspaces`, `collaborationVersions` und `collaborationActivityLog` (Mitgliedernamen, Kommentare, Aktivitaetsprotokoll) loescht die Anwendung beim naechsten Start einmalig (`RETIRED_STORAGE_KEYS`); sie stehen nicht mehr im Verzeichnis.

Patterns tragen seit Phase 48 das Feld `cloud` (`rev`, `lastModified` der zuletzt abgeglichenen Fassung); daran erkennt der Abgleich lokale Aenderungen und Konflikte.

Seit Phase 49 liegt kein Anthropic-Schluessel mehr im Browser. Frueher gespeicherte Schluessel (`anthropicApiKey`, `claudeApiKey`) loescht die Anwendung beim naechsten Start einmalig und weist sichtbar darauf hin (Statusmeldung, `role="status"`). Der Schluessel liegt nur noch auf dem eigenen KI-Proxy (`deploy/ipfs/ai-proxy.cjs`, Abnahme `tests/specs/22-ki-proxy.spec.js`).

Nicht verwendet: Cookies, Cache Storage, Tracking oder Analyse durch Dritte (statisch geprueft), Abrufe fremder Server beim Start (seit Phase 46; Schriften und Bibliotheken liegen bei der Anwendung, Netzwerkprotokoll im Test geprueft).

### 1.2 Uebermittlungen an Dritte

| Empfaenger | Daten | Ausloeser |
|---|---|---|
| Eigener KI-Proxy (Phase 49); dahinter Anthropic PBC (`api.anthropic.com`, USA) als Auftragsverarbeiter | Prompt-Text, beim Remix zusaetzlich das aktuelle Pattern; der Proxy protokolliert nur Zeit, Status, Modell und Token-Zahlen | nur Klick auf Generate bzw. Remix mit eigener Proxy-Adresse und Anmeldung; nur https, http nur zu 127.0.0.1 und localhost |
| Andere Tabs dieses Browsers (BroadcastChannel, gleiche Origin) | Live-Raum: Anzeigename, Rolle, Grid-Aenderungen, Tempo, Swing, KI-Herkunft des Patterns, Kommentare | nur nach Erstellen oder Betreten eines Live-Raums; verlaesst den Browser nicht |
| Eigenes Collab-Relay (`deploy/ipfs/collab-relay.cjs`, Phase 51) | dieselben Live-Raum-Daten (Anzeigename, Rolle, Grid-Aenderungen, Tempo, Swing, KI-Herkunft, Kommentare) | nur nach Klick auf Relay verbinden bzw. Raum im Relay anlegen, mit eigener Adresse und eigenem Raum-Token; nur wss, ws nur zu 127.0.0.1 und localhost |
| Google Firebase (eigenes Projekt: Firestore und Firebase Authentication, Phase 48) | Patterns (Grid, Tempo, Swing, Name, KI-Herkunft), E-Mail-Adresse und Passwort zur Anmeldung, technische Angaben des SDK (Version, Heartbeat) | nur nach Einwilligung im Cloud-Sync-Dialog und Anmeldung mit eigener Konfiguration; vorher laedt die Seite das SDK nicht und sendet nichts an Google (im Test geprueft) |
| Eigener IPFS-Proxy (Kubo hinter Reverse Proxy mit Anmeldung, Phase 44) | Release-Paket: Audio, Cover, Metadaten (Titel, Kuenstlername, ISRC), Pruefsummen | nur Klick auf Veroeffentlichen mit eigener Adresse und eigenen Zugangsdaten; nur https, http nur zu 127.0.0.1 und localhost |
| Live-Visuals-Bridge (eigener Rechner, Phase 43) | Beat-Zeiten, Onsets, Pegel, Tempo; keine Personendaten | nur nach Verbinden mit Token; ws:// nur zu 127.0.0.1 und localhost, entfernt nur wss:// |

Das Collab-Relay (Phase 51) speichert nichts dauerhaft: Raeume, Verbindungen und Tokens leben nur im Arbeitsspeicher und verfallen nach `RELAY_ROOM_TTL_MIN` Minuten ohne Teilnehmer. Das Protokoll des Relays enthaelt keine Namen, Tokens oder Inhalte (im Test geprueft); es prueft die Rolle serverseitig gegen die Verbindung und weist Grid-Aenderungen von Viewern ab. Das Raum-Token liegt nur in der Sitzung (sessionStorage), die Relay-Adresse im Browser (localStorage). Drittlanduebermittlung in die USA: Art. 44 ff. DSGVO bzw. Art. 16 revDSG sind von der verantwortlichen Stelle zu pruefen. Fuer den KI-Proxy ist Anthropic Auftragsverarbeiter (Art. 28 DSGVO / Art. 9 revDSG); der Vertrag dazu ist Sache der Betreiberin des Proxys. Modell (Standard `claude-opus-5-5`), Denkaufwand und Token-Obergrenze setzt der Proxy. Mit eingeschalteten Server-Fallbacks (Standard) kann Anthropic bei Ueberlast ein anderes Claude-Modell verwenden; die Herkunftsangabe eines Patterns nennt das Modell aus der Antwort. Firebase (Phase 48): Rechtsgrundlage ist die Einwilligung (Art. 6 Abs. 1 lit. a DSGVO), Google ist Auftragsverarbeiter des eigenen Projekts. Das Drittland haengt von der Region der Firestore-Datenbank ab: `europe-west6` (Zuerich, empfohlen) keines, EU-Regionen EU/EWR (aus Schweizer Sicht angemessen nach Anhang 1 DSV), US-Regionen USA. Firebase Authentication (E-Mail-Adresse, Passwort-Hash) verarbeitet Google unabhaengig von der Region auch in den USA. Das Datenregister setzt die Angabe aus der im Dialog gewaehlten Region; Einrichtung und Rules in `deploy/firebase/README.md`. Inhalte im IPFS-Netz sind oeffentlich abrufbar, solange ein Knoten sie bereithaelt; die lokale Loeschung entfernt sie nicht.

Bis Phase 45 gingen bei jedem Start ohne Anlass Anfragen und damit die IP-Adresse an Google Fonts (fonts.googleapis.com, fonts.gstatic.com), gstatic.com (Firebase-SDK) und jsDelivr (TF.js, onnxruntime), beim MP3-Export zusaetzlich an jsDelivr (lamejs). Seit Phase 46 entfallen alle diese Abrufe.

### 1.3 Auskunft und Datenuebertragbarkeit (Art. 15 und 20 DSGVO, Art. 25 und 28 revDSG)

Panel "Datenschutz & KI-Transparenz" (Schild-Symbol, rechte Leiste), Schaltflaeche "Alle Daten als JSON exportieren". Datei `beat-architekt-datenexport-JJJJ-MM-TT.json`, Schema `beat-architekt/datenexport@1`:

- `localStorage[]`: je registriertem Schluessel Zweck, Kategorie, `present`, Laenge und Wert (JSON-Werte geparst).
- `sessionStorage[]`: wie `localStorage[]`, fuer den aktuellen Tab.
- `indexedDB[].stores[]`: alle Datensaetze je Store mit Anzahl.
- `foreignLocalStorageKeys`: Schluessel anderer Anwendungen derselben Origin (nur Namen, keine Werte).
- `sdkIndexedDB[]`: ob die Datenbanken des Firebase-SDK vorhanden sind (Phase 48).
- `cloudSync`: Einwilligung, angemeldetes Konto, Region, Drittland, letzter Abgleich, Status, Anzahl abgeglichener Patterns und offener Loeschungen (Phase 48).
- `transfers`, `notStored`, `aiTransparency` (Systeme und Herkunft des aktuellen Patterns).

Zugangsdaten werden standardmaessig geschwaerzt (`[geschwaerzt: N Zeichen]`). Im Klartext nur nach Aktivieren der Option "Zugangsdaten ... mitexportieren"; die Datei ist dann wie ein Passwort zu behandeln.

### 1.4 Loeschung (Art. 17 DSGVO, Art. 32 revDSG)

Schaltflaeche "Alle lokalen Daten loeschen", zweistufig im Panel (kein Browser-Dialog). Ablauf von `privacyDelete()`:

1. Nur wenn "Auch Cloud-Daten loeschen" gewaehlt ist (Phase 48), zuerst die Cloud-Loeschung: erneute Anmeldung mit Passwort, alle Dokumente unter `users/{uid}/patterns` loeschen, dann das Konto. Scheitert das (falsches Passwort, keine Verbindung), wird auch lokal nichts geloescht und die Meldung nennt den Grund. Danach wird das SDK beendet, `firebase:authUser:*` entfernt und die SDK-Datenbanken geloescht; solange das geladene SDK sie offen haelt, schliesst der naechste Seitenstart die Loeschung ab (`sdkCleanupPending`).
2. Alle registrierten localStorage-Schluessel entfernen; fremde Schluessel derselben Origin bleiben unberuehrt. Einen offenen Live-Raum verlassen und die Raum-ID aus der Adresse nehmen (sonst tritt die Seite nach dem Neuladen wieder bei), dann die registrierten sessionStorage-Schluessel dieses Tabs entfernen.
3. IndexedDB-Verbindung schliessen und `iVDJBeatArchitekt` mit `indexedDB.deleteDatabase` loeschen. Offene Verbindungen in anderen Tabs blockieren das; der Nachweis vermerkt dann `blocked`/`deleted: false` und `complete: false`.
4. Loeschnachweis `beatArchitekt.privacyLog` schreiben: Zeitpunkt, entfernte Schluessel, Ergebnis je Datenbank, Ergebnis der Cloud-Loeschung (Anzahl Patterns, Konto), keine Inhalte.
5. Seite neu laden, damit kein Zustand im Speicher zurueckgeschrieben wird.

Der Test belegt: Nach dem Neuladen liegen nur der Nachweis und der fremde Schluessel im Speicher, die neu angelegte Datenbank ist leer, der Nachweis enthaelt keinen Schluesselwert.

## 2. KI-Transparenz (EU AI Act Art. 50)

Art. 50 gilt seit dem 2. August 2026. Abs. 2 verlangt fuer Systeme, die synthetische Audio-, Bild-, Video- oder Textinhalte erzeugen, eine maschinenlesbare Kennzeichnung der Ausgabe. Die KI-Funktionen der Demo sind nach eigener Einschaetzung keine Hochrisiko-Systeme (Anhang III nicht einschlaegig); eine Konformitaetsbewertung nach Art. 43 entfaellt damit, die Transparenzpflicht bleibt.

### 2.1 KI-Register

| System | Generator | Methode | Modell / Ort | Uebermittlung |
|---|---|---|---|---|
| `pattern` | Beat Architekt KI-Pattern-Generator | `llm-prompt-v1` | `claude-opus-4-1`, Anthropic | Prompt |
| `remix` | Beat Architekt KI-Remix | `llm-remix-v1` | `claude-opus-4-1`, Anthropic | Prompt und Pattern |
| `mix` | Beat Architekt KI-Mix-Analyse | `rule-based-spectral-v1` | lokal | keine |
| `setlist` | Beat Architekt KI-Setlist-Kurator | `heuristic-camelot-v1` | lokal | keine |
| `stems` | Beat Architekt Stem-Trennung | `htdemucs-onnx-v1` | `htdemucs` (Meta, MIT), lokal im Browser | keine |

Einheitlicher Hinweis (`AI_NOTICE`): "KI-generierter Inhalt — Transparenz gemäss EU AI Act Art. 50". In MIDI-Dateien die ASCII-Variante `AI_NOTICE_ASCII`.

### 2.2 Herkunftsnachweis

`aiProvenance(kind)` erzeugt `{ aiGenerated, notice, system, generator, method, model, provider, createdAt, editedByUser }`. Das aktuelle Grid traegt `gridProvenance`; sie wird gesetzt beim Anwenden eines KI-Patterns oder Remixes, beim Laden eines gespeicherten Patterns uebernommen, mit Undo/Redo mitgefuehrt und beim Leeren des Grids oder Laden eines Genre-Patterns entfernt. Eine manuelle Aenderung setzt `editedByUser: true`; die Kennzeichnung bleibt bestehen.

### 2.3 Kennzeichnung je Ausgabe

| Ausgabe | Sichtbar | Maschinenlesbar |
|---|---|---|
| Pattern im Grid | Badge neben "Pattern Library" | `gridProvenance` |
| Pattern-Bibliothek | Badge "KI" je Eintrag | Feld `provenance` im IndexedDB-Datensatz |
| Pattern-Export JSON | – | Feld `provenance` |
| Pattern-Export MIDI | – | Text-Metaereignisse (FF 01) am Anfang der ersten Spur: Hinweis und Generator |
| Pattern-Export Rekordbox-XML | – | XML-Kommentar vor `PRODUCT` und Element `AI_PROVENANCE` |
| Remix-Vergleich | Badge "KI-Remix" | `provenance` beim Uebernehmen, auch im Batch-Remix |
| KI-Mix-Empfehlungen | Badge "KI-Empfehlung" | Mix-Snapshot: `provenance`, Export: `aiTransparency` |
| Setlist | Hinweis im Panel | M3U8: Kommentarzeilen 2 und 3 |
| Artwork-Galerie | Badge "KI-generiert" mit Generator und Beleg je Bild; ohne Beleg "Herkunft nicht angegeben" | WebP-Datei: XMP `Iptc4xmpExt:DigitalSourceType` = `trainedAlgorithmicMedia`; Seite: `data-ai-generated` |
| Datenexport | – | `aiTransparency` |

### 2.4 Audio-Exporte des Master-Takes

Ein Take entsteht zwischen Play und Stop (plus 1 s Effektausklang). Waehrend der Aufnahme sammelt `takeNoteProvenance()` jede KI-Herkunft, die im Grid aktiv ist oder waehrend des Takes aktiv wird (Pattern, Remix, auch nach manueller Bearbeitung). Beim Abschluss erzeugt `buildTakeProvenance()` einen Herkunftsnachweis fuer den ganzen Take: `{ aiGenerated, notice, scope: 'Master-Take', systems, generator, method, model, editedByUser, createdAt }`. Der Nachweis ist an genau diesen AudioBuffer gebunden (`currentTakeProvenance()`); ein anders erzeugter Buffer erbt ihn nicht. Ein Take ohne KI-Inhalt traegt keine Kennzeichnung.

Die KI-Mix-Analyse (`mix`) wird auf Audio nicht gekennzeichnet: Sie schlaegt EQ-Einstellungen vor und erzeugt keinen Inhalt; Art. 50 Abs. 2 nimmt unterstuetzende Standardbearbeitung aus.

| Format | Klartext-Hinweis | Maschinenlesbar |
|---|---|---|
| WAV | INFO/ICMT (nach der ISRC, getrennt mit " \| "); iXML `NOTE` (Phase 50) | eigener RIFF-Chunk `aipv` mit JSON; iXML `USER` mit `AI_GENERATED=true` und `AI_PROVENANCE=` JSON (Phase 50) |
| AIFF | ANNO (letzter ANNO-Chunk, ffmpeg liest ihn als `comment`) | ANNO `AI-PROVENANCE {JSON}` |
| MP3 (ID3v2.4) | COMM, Sprache `deu` | TXXX `AI_GENERATED` = `true`, TXXX `AI_PROVENANCE` = JSON |
| Opus (Vorbis-Kommentare) | `COMMENT` | `AI_GENERATED`, `AI_PROVENANCE` |
| M4A (ilst) | `©cmt` | Freeform `----:com.apple.iTunes:AI_GENERATED` und `:AI_PROVENANCE` |
| Release-Paket | Datenblatt, Abschnitt "KI-HERKUNFT (EU AI Act Art. 50)" | WAV im Paket mit `aipv` und ICMT; `summary.ai` |

Die Aufnahme-Anzeige meldet "enthaelt KI-generierte Inhalte", die Export-Queue "KI-gekennzeichnet". Das ERN-XML im Release-Paket bleibt unveraendert, weil ERN 4.3 kein Feld fuer KI-Herkunft vorsieht und das Schema geprueft wird. Der Test liest jede Datei mit ffprobe bzw. byteweise (WAV-Chunk, AIFF-ANNO) zurueck und prueft, dass ein menschlicher Take unmarkiert bleibt.

Grenzen: Metadaten lassen sich beim Umkodieren entfernen. Ein Audio-Wasserzeichen ist bewertet und gemessen, aber bewusst nicht umgesetzt (siehe 2.6 und [WASSERZEICHEN-BEWERTUNG.md](WASSERZEICHEN-BEWERTUNG.md)).

Stem-Exporte (ab Phase 52) laufen ueber denselben WAV-Encoder. Sie tragen die Kennzeichnung immer, nicht nur bei KI-Inhalt im Take (2.7).

### 2.7 Stem-Trennung (Phase 52)

Die Trennung ist eine KI-Verarbeitung eigener Audiodateien (Modell HTDemucs, MIT-Lizenz) und keine Erzeugung neuer Inhalte; die Stems sind trotzdem KI-verarbeitet und tragen deshalb dieselbe Kennzeichnung. Jeder Export (WAV 24 Bit einzeln oder als ZIP) enthaelt INFO/ICMT mit dem Hinweis, den RIFF-Chunk `aipv` (System `stems`, Methode `htdemucs-onnx-v1`, Modell `htdemucs (Meta, Checkpoint 955717e8)`, Geltungsbereich `Stem-Trennung`) und iXML mit `AI_GENERATED=true`. Release-Metadaten (Kuenstler, ISRC) werden nicht eingetragen, weil die Quelldatei nicht zum aktuellen Release gehoert. Der Test liest die Chunks aus der heruntergeladenen Datei zurueck.

Datenschutz: Die Datei verlaesst das Geraet nicht. Audio, Zwischenergebnisse und Stems liegen nur im Arbeitsspeicher des Tabs; es gibt keinen Speicher- und keinen Uebermittlungseintrag im Datenregister (`notStored` nennt das). Modell und ONNX Runtime kommen erst nach Klick auf Trennen aus der eigenen Origin und werden gegen SHA-256 bzw. SRI geprueft. Herkunft, Lizenz, Messwerte und Export: `deploy/stems/README.md`.

### 2.5 Video-Export (Phase 50)

Der Video-Export nimmt das Visualizer-Bild (1280 x 720, 30 fps) und den Master-Ausgang als Opus-Tonspur auf (WebM ueber MediaRecorder). Bis Phase 50 waren die Videos stumm, weil die App eine nicht existierende Funktion aufrief; sie nutzt jetzt `createMediaStreamDestination`.

- Herkunft: Waehrend der Video-Aufnahme sammelt `takeNoteProvenance()` dieselben KI-Quellen wie fuer den Master-Take, also jedes KI-Pattern oder jeden Remix, den der Sequencer waehrend der Aufnahme spielt. Beim Stopp entsteht `buildTakeProvenance(..., 'Video-Export')`.
- Sichtbar: Ab dem ersten KI-Inhalt steht bis zum Ende der Aufnahme ein Streifen am unteren Bildrand im Bild: schwarz, weisse Schrift, Hinweis und Generator. Er liegt ueber allen Visualizer-Ebenen und haengt nicht von deren Schaltern ab.
- Maschinenlesbar: Nach der Aufnahme baut `webmAddTags()` das WebM ohne Neukodierung neu auf und legt ein Matroska-Tags-Element vor die Cluster. Es enthaelt einen Tag fuer das ganze Segment mit `COMMENT` (Klartext), `AI_GENERATED` = `true` und `AI_PROVENANCE` (JSON); die Namen sind dieselben wie bei MP3, Opus und M4A.
- Umbau der Datei: SeekHead und Cues-Positionen werden neu berechnet, vorhandene Tags bleiben erhalten. Unbekannte Segment- und Cluster-Groessen (Firefox, Live-Muxer) werden gelesen und als bekannte Groessen geschrieben. Die Blockdaten bleiben byte-identisch.
- Fehlerfall: Scheitert der Umbau, wird das Original ausgeliefert. Der Status meldet dann ausdruecklich, dass nur die Einblendung kennzeichnet.
- Ohne KI-Inhalt: keine Einblendung, kein Umbau, die Datei bleibt so, wie MediaRecorder sie schreibt.

Der Test prueft die Tags mit ffprobe und mkvinfo, dekodiert die ganze Datei und wertet den Einblendungsstreifen aller Frames pixelweise aus. Dabei gilt: vor dem KI-Inhalt keine Einblendung, danach in jedem Frame.

### 2.6 Audio-Wasserzeichen

Ein Spread-Spectrum-Wasserzeichen ist mit `tools/watermark-eval.cjs` gemessen. Es ist robust gegen MP3 und AAC bis 64 kbit/s, Pegelaenderung, Clipping und Resampling, versagt aber bei Ausschnitten. Die Hoerbarkeit ist nicht belegt. Entscheidung: nicht in der App, Wiedervorlage unter festen Bedingungen (siehe [WASSERZEICHEN-BEWERTUNG.md](WASSERZEICHEN-BEWERTUNG.md)).

## 3. Barrierefreiheit (WCAG 2.2, Stufe AA als Ziel)

- Alle schwebenden Panels und Modals erhalten `role="dialog"`, einen zugaenglichen Namen aus der Ueberschrift und `tabindex="-1"` (`initA11yPanels()`).
- Toggle-Buttons erhalten `aria-controls` und `aria-expanded` (per MutationObserver synchron mit der Sichtbarkeit); reine Emoji-Buttons den `title` als `aria-label`.
- Oeffnen per Tastatur verschiebt den Fokus ins Panel; Escape schliesst das zuletzt geoeffnete Panel und gibt den Fokus an den ausloesenden Button zurueck.
- Alle Formularfelder ohne sichtbares Label haben ein `aria-label`; scrollbare Bereiche mit Inhalt sind fokussierbar.
- Kontrast mindestens 4,5:1 (Tokens `--text-secondary`, `--text-dim`, `--purple` und einzelne Plattformfarben angepasst).
- Fokusindikator per `:focus-visible`; `prefers-reduced-motion` schaltet Animationen ab.
- Phase 53 (Bildschirmleser): Das Schrittraster ist ein ARIA-Raster (`role="grid"`, Zeilen mit Zeilenkopf, Zellen mit Namen "SPUR, Step N" und `aria-selected`), genau ein Tabstopp, Pfeiltasten, Home, Ende, Strg+Home/Ende, Leertaste und Enter; Menue-Taste oder Umschalt+F10 oeffnen das Schritt-Menue (Dialog, Fokus hinein, Escape gibt ihn zurueck). Eine unsichtbare Status-Region (`#a11yAnnouncer`, `announce()`) sagt Wiedergabe, Preset, Speichern, Export und Live-Raum an. Das Dokument ist `lang="de"`, englisch beschriftete Bereiche tragen `lang="en"`; die aktuelle Ansicht hat `aria-current`. Aufgaben, Prueflaeufe mit NVDA und VoiceOver und Befunde: `BILDSCHIRMLESER-PROTOKOLL.md`.
- Zwei Toggle-Buttons lagen exakt uebereinander (Cross-Stem auf KI-Mix, Collaboration auf Scheduling) und waren per Maus nicht erreichbar; sie liegen jetzt in der zweiten Spalte. Der Test prueft fuer jeden Toggle, dass er an seinem Mittelpunkt nicht verdeckt ist.

Pruefung: axe-core 4.14.1 (alle Regeln inkl. Best Practices) auf der Startansicht, der Beat-Architekt-Ansicht und jedem Panel, jeweils per Tastatur ueber den echten Toggle geoeffnet. Abnahme: keine kritischen und keine ernsten Befunde. Moderate Befunde (Ueberschriftenreihenfolge) sind nicht Teil der Abnahme.

## 4. Sicherheit im Browser (Phase 46)

Zwei voneinander unabhaengige Schichten. Jede wird im Test fuer sich geprueft.

1. Escaping. Jede Ausgabe von Nutzer-, Datei-, Import-, Netz- oder KI-Daten in HTML laeuft ueber `escapeHtml()`, Argumente in Attributen ueber `attrJson()`. Ein statischer Test (`tests/security-scan.js`, acorn-AST) prueft jede `${}`-Interpolation in HTML-Vorlagen; eine neue unmaskierte Stelle laesst den Test fehlschlagen. Dazu setzt Spec 19 in einem Kontext ohne CSP XSS-Nutzlasten in die Eingangspfade ein: Remix-Preset-Import und gespeicherter Bestand (vorher Stored XSS), Sample-Dateiname, Pattern-Name, KI-Antwort, Live-Raum (Name und Kommentar aus einem zweiten Tab), Analytics-CSV, Release-Planung. Rekordbox-XML prueft Spec 13.
2. Content Security Policy, als Meta-Tag eingefuegt von einem ersten Lade-Skript (`<script data-csp-loader>`) am Anfang von `<head>`:

```
default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval' 'sha256-…' 'sha256-…'; worker-src blob:;
style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:;
connect-src 'self' https: wss: ws://localhost:* ws://127.0.0.1:* http://localhost:* http://127.0.0.1:*;
manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'
```

- Skripte: nur die beiden Inline-Skripte ueber ihren SHA-256 (das Lade-Skript ausgenommen), Dateien der eigenen Origin (lamejs) und `blob:` fuer die AudioWorklets. Kein `'unsafe-inline'`, kein `'unsafe-eval'`. Inline-Handler (`onclick` usw.) sind damit gesperrt; alle 276 wurden durch `data-<ereignis>`-Attribute und einen delegierten Listener ersetzt (`uiDispatch()`). Er ruft nur Funktionen auf `window` auf, Argumente sind JSON mit Platzhaltern (`$value`, `$checked`, `$event` …), Bubbling und `stopPropagation()` verhalten sich wie bei Inline-Handlern.
- Warum per Skript: der HTML-Validator der Spezifikations-Pipeline (vnu bis mindestens 23.4.11) kennt `'wasm-unsafe-eval'` nicht und bricht den Build ab, wenn der Wert in einem statischen Meta-Tag steht. Das Lade-Skript ist das erste Element nach `<meta charset>`; was danach geladen oder ausgefuehrt wird, steht unter der Policy. Es hat selbst keinen Hash, weil es vor der Policy laeuft; ein statischer Meta-Tag daneben ist per Test ausgeschlossen. `'wasm-unsafe-eval'` (Phase 52) erlaubt nur das Kompilieren von WebAssembly fuer die ONNX Runtime, kein `eval` von JavaScript.
- Hash-Pflege: nach jeder Aenderung an einem Inline-Skript `node demos/beat-architekt/tools/csp-hash.cjs --write`. Die CI prueft mit `--check` vor den Tests; ein veralteter Hash wuerde die Seite im Browser stilllegen.
- `connect-src`: https und wss frei, weil die Ziele frei konfigurierbar sind (Anthropic, eigener IPFS-Proxy, entfernte Bridge). Klartext (http, ws) nur zu diesem Rechner. Die App prueft dieselbe Regel vor dem Verbinden und meldet sie verstaendlich.
- `style-src 'unsafe-inline'` bleibt: die Oberflaeche nutzt rund 1 200 style-Attribute. Styles fuehren keinen Code aus.
- Grenzen der Meta-CSP: kein `frame-ancestors`, kein `report-to`, kein `Trusted Types`. Diese gehoeren in den HTTP-Header des Servers, der die Seite ausliefert. Der Compose-Stack aus Phase 44 und 49 liefert die Seite nicht aus; offen.

Selbst gehostete Dateien:

| Datei | Herkunft | Lizenz |
|---|---|---|
| `assets/fonts/jetbrains-mono-latin-wght-normal.woff2` | npm `@fontsource-variable/jetbrains-mono@5.3.1` (Latin, variabel 100 bis 800) | SIL OFL 1.1, `assets/fonts/LICENSE-JetBrains-Mono-OFL.txt` |
| `assets/fonts/outfit-latin-wght-normal.woff2` | npm `@fontsource-variable/outfit@5.3.1` (Latin, variabel 100 bis 900) | SIL OFL 1.1, `assets/fonts/LICENSE-Outfit-OFL.txt` |
| `assets/vendor/lamejs-1.2.1.min.js` | npm `lamejs@1.2.1`, SHA-256 `15d285e2…c348ec6df4`, identisch mit jsDelivr; im Test festgehalten | LGPL Version 2 oder spaeter laut Quellkoepfen (npm-Metadaten: LGPL-3.0); beigelegt LGPL-2.0 aus dem Paket, LGPL-3.0, GPL-3.0, Nutzungshinweise und `assets/vendor/NOTICE-lamejs.txt` mit allen Copyright-Vermerken der Quelldateien |

## 5. Offene Punkte

1. Erledigt mit Phase 49: Der Anthropic-Schluessel liegt nur noch auf dem eigenen KI-Proxy; im Browser stehen Adresse (localStorage) und Anmeldung fuer die Sitzung (sessionStorage, im Export geschwaerzt). Der Firebase-API-Schluessel liegt im localStorage; er identifiziert nur das Projekt, den Zugriff regeln Anmeldung und Rules (Phase 48, Beschraenkung auf HTTP-Referrer in `deploy/firebase/README.md`).
2. Erledigt mit Phase 49: Der Proxy sendet `anthropic-version: 2026-10-21`; der Browser spricht Anthropic nicht mehr direkt an.
3. Erledigt mit Phase 50: Der Video-Export traegt Einblendung und Matroska-Tags (2.5), WAV zusaetzlich iXML. Das Audio-Wasserzeichen ist bewertet und bewusst nicht umgesetzt (2.6). Die Stem-Trennung baut Phase 52 neu; ihre Exporte laufen ueber denselben gekennzeichneten WAV-Encoder.
4. Bildschirmleser-Test mit NVDA/VoiceOver: Vorab-Audit und Regressionstests erledigt mit Phase 53 (`tests/specs/27-bildschirmleser.spec.js`); Phase 53 ist am 2026-12-29 auf Anweisung des Projektinhabers abgenommen; die Laeufe mit echten Bildschirmlesern wurden nicht durchgefuehrt und bleiben ein offener Vorbehalt (Protokoll vorbereitet in `BILDSCHIRMLESER-PROTOKOLL.md`). axe deckt nur automatisch pruefbare Kriterien ab.
