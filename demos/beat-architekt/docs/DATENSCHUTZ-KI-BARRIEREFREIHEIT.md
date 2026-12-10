# Beat Architekt: Datenschutz, KI-Transparenz, Barrierefreiheit

Stand: 2026-12-06 (Phase 45). Abnahme: `tests/specs/16-compliance-a11y.spec.js`.

Dieses Dokument beschreibt den technischen Stand der Demo. Es ist keine Rechtsberatung; die Einordnung nach DSGVO, revDSG und EU AI Act ist vor einem produktiven Einsatz durch die verantwortliche Stelle zu pruefen.

## 1. Datenschutz (DSGVO, revDSG)

### 1.1 Verzeichnis der lokal gespeicherten Daten

Massgeblich ist die Konstante `DATA_REGISTRY` in `index.html`. Der Test prueft, dass jeder Schluessel, den der Quelltext mit `localStorage.setItem` schreibt, dort eingetragen ist (statisch) und dass nach Nutzung der App keine weiteren Schluessel im Speicher liegen (Laufzeit).

| Speicher | Schluessel / Store | Zweck | Kategorie |
|---|---|---|---|
| localStorage | `beatArchitekt.aiMixBalanceProfile` | Zielprofil der KI-Mix-Frequenzbalance | Einstellung |
| localStorage | `anthropicApiKey` | API-Schluessel fuer KI-Pattern und KI-Remix | Zugangsdaten (geheim) |
| localStorage | `claudeApiKey` | Altbestand, wird nur noch geloescht | Zugangsdaten (geheim) |
| localStorage | `firebaseApiKey` | Schluessel des eigenen Firebase-Projekts | Zugangsdaten (geheim) |
| localStorage | `firebaseProjectId`, `firebaseAuthDomain` | Cloud-Sync-Konfiguration | Konfiguration |
| localStorage | `cloudSyncEnabled` | Cloud Sync ein/aus | Einstellung |
| localStorage | `remixPresets` | Remix-Presets | Inhalt |
| localStorage | `collaborationWorkspaces` | Workspaces mit Mitgliedernamen und Kommentaren | Inhalt, personenbezogen |
| localStorage | `collaborationVersions` | Versionsstaende | Inhalt |
| localStorage | `collaborationActivityLog` | Aktivitaetsprotokoll (Name, Zeitpunkt, Aktion) | Protokoll, personenbezogen |
| localStorage | `phase34Setlist` | letzte KI-Setlist | Inhalt, KI-generiert |
| localStorage | `beatArchitekt.privacyLog` | Loeschnachweis ohne Inhalte | Nachweis |
| sessionStorage | `baCollabIds` | Technische Client-ID je Live-Raum (Phase 41), zufaellig, endet mit dem Tab | Technisch |
| IndexedDB `iVDJBeatArchitekt` | `patterns` | Pattern-Bibliothek inkl. KI-Herkunft | Inhalt |
| IndexedDB `iVDJBeatArchitekt` | `automation` | Automationskurven, Modulationsmatrix | Inhalt |

Nicht verwendet: Cookies, Cache Storage, Tracking oder Analyse durch Dritte (statisch geprueft).

### 1.2 Uebermittlungen an Dritte

| Empfaenger | Daten | Ausloeser |
|---|---|---|
| Anthropic PBC (`api.anthropic.com`, USA) | Prompt-Text, beim Remix zusaetzlich das aktuelle Pattern | nur Klick auf Generate bzw. Remix, nur mit eigenem API-Schluessel |
| Andere Tabs dieses Browsers (BroadcastChannel, gleiche Origin) | Live-Raum: Anzeigename, Rolle, Grid-Aenderungen, Tempo, Swing, KI-Herkunft des Patterns, Kommentare | nur nach Erstellen oder Betreten eines Live-Raums; verlaesst den Browser nicht |
| Google Firebase (eigenes Projekt) | Pattern-Daten | nur bei aktiviertem Cloud Sync mit eigener Konfiguration; seit Phase 46 wird das SDK nicht geladen, bis Phase 48 findet keine Uebermittlung statt |
| Eigener IPFS-Knoten bzw. IPFS-Proxy | Release-Paket (Audio, Cover, Metadaten, ERN-XML) | nur bei Klick auf Veroeffentlichen mit eigener Proxy-Adresse und Zugangsdaten |
| Visuals-Bridge auf diesem Rechner (WebSocket, nur 127.0.0.1 oder localhost) | Audio-Merkmale (Pegel, Baender, Beat, Tempo), keine Audiodaten | nur nach Klick auf Verbinden; die CSP laesst ws nur lokal zu |

Abrufe beim Start (seit Phase 46): nur die eigene Origin. Schriften (JetBrains Mono, Outfit; SIL OFL 1.1) liegen in `assets/fonts/`, der MP3-Encoder lamejs 1.2.1 (LGPL-3.0) in `assets/vendor/` und wird erst beim ersten MP3-Export mit Subresource Integrity geladen. Google Fonts, jsDelivr (lamejs, TF.js, onnxruntime) und gstatic (Firebase) werden nicht mehr angefragt. Die Content Security Policy (Meta-Tag) erzwingt das: `script-src 'self' blob:` plus SHA-256 der beiden Inline-Skripte, `connect-src` nur eigene Origin, HTTPS-Ziele sowie http/ws auf 127.0.0.1 und localhost.

Drittlanduebermittlung in die USA: Art. 44 ff. DSGVO bzw. Art. 16 revDSG sind von der verantwortlichen Stelle zu pruefen. Daten im eigenen Firebase-Projekt werden durch die lokale Loeschung nicht entfernt.

### 1.3 Auskunft und Datenuebertragbarkeit (Art. 15 und 20 DSGVO, Art. 25 und 28 revDSG)

Panel "Datenschutz & KI-Transparenz" (Schild-Symbol, rechte Leiste), Schaltflaeche "Alle Daten als JSON exportieren". Datei `beat-architekt-datenexport-JJJJ-MM-TT.json`, Schema `beat-architekt/datenexport@1`:

- `localStorage[]`: je registriertem Schluessel Zweck, Kategorie, `present`, Laenge und Wert (JSON-Werte geparst).
- `sessionStorage[]`: wie `localStorage[]`, fuer den aktuellen Tab.
- `indexedDB[].stores[]`: alle Datensaetze je Store mit Anzahl.
- `foreignLocalStorageKeys`: Schluessel anderer Anwendungen derselben Origin (nur Namen, keine Werte).
- `transfers`, `notStored`, `aiTransparency` (Systeme und Herkunft des aktuellen Patterns).

Zugangsdaten werden standardmaessig geschwaerzt (`[geschwaerzt: N Zeichen]`). Im Klartext nur nach Aktivieren der Option "Zugangsdaten ... mitexportieren"; die Datei ist dann wie ein Passwort zu behandeln.

### 1.4 Loeschung (Art. 17 DSGVO, Art. 32 revDSG)

Schaltflaeche "Alle lokalen Daten loeschen", zweistufig im Panel (kein Browser-Dialog). Ablauf von `privacyDelete()`:

1. Alle registrierten localStorage-Schluessel entfernen; fremde Schluessel derselben Origin bleiben unberuehrt. Einen offenen Live-Raum verlassen und die Raum-ID aus der Adresse nehmen (sonst tritt die Seite nach dem Neuladen wieder bei), dann die registrierten sessionStorage-Schluessel dieses Tabs entfernen.
2. IndexedDB-Verbindung schliessen und `iVDJBeatArchitekt` mit `indexedDB.deleteDatabase` loeschen. Offene Verbindungen in anderen Tabs blockieren das; der Nachweis vermerkt dann `blocked`/`deleted: false` und `complete: false`.
3. Loeschnachweis `beatArchitekt.privacyLog` schreiben: Zeitpunkt, entfernte Schluessel, Ergebnis je Datenbank, keine Inhalte.
4. Seite neu laden, damit kein Zustand im Speicher zurueckgeschrieben wird.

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
| WAV | INFO/ICMT (nach der ISRC, getrennt mit " \| ") | eigener RIFF-Chunk `aipv` mit JSON |
| AIFF | ANNO (letzter ANNO-Chunk, ffmpeg liest ihn als `comment`) | ANNO `AI-PROVENANCE {JSON}` |
| MP3 (ID3v2.4) | COMM, Sprache `deu` | TXXX `AI_GENERATED` = `true`, TXXX `AI_PROVENANCE` = JSON |
| Opus (Vorbis-Kommentare) | `COMMENT` | `AI_GENERATED`, `AI_PROVENANCE` |
| M4A (ilst) | `©cmt` | Freeform `----:com.apple.iTunes:AI_GENERATED` und `:AI_PROVENANCE` |
| Release-Paket | Datenblatt, Abschnitt "KI-HERKUNFT (EU AI Act Art. 50)" | WAV im Paket mit `aipv` und ICMT; `summary.ai` |

Die Aufnahme-Anzeige meldet "enthaelt KI-generierte Inhalte", die Export-Queue "KI-gekennzeichnet". Das ERN-XML im Release-Paket bleibt unveraendert, weil ERN 4.3 kein Feld fuer KI-Herkunft vorsieht und das Schema geprueft wird. Der Test liest jede Datei mit ffprobe bzw. byteweise (WAV-Chunk, AIFF-ANNO) zurueck und prueft, dass ein menschlicher Take unmarkiert bleibt.

Grenzen: Metadaten lassen sich beim Umkodieren entfernen. Ein robustes Audio-Wasserzeichen ist nicht umgesetzt.

## 3. Barrierefreiheit (WCAG 2.2, Stufe AA als Ziel)

- Alle schwebenden Panels und Modals erhalten `role="dialog"`, einen zugaenglichen Namen aus der Ueberschrift und `tabindex="-1"` (`initA11yPanels()`).
- Toggle-Buttons erhalten `aria-controls` und `aria-expanded` (per MutationObserver synchron mit der Sichtbarkeit); reine Emoji-Buttons den `title` als `aria-label`.
- Oeffnen per Tastatur verschiebt den Fokus ins Panel; Escape schliesst das zuletzt geoeffnete Panel und gibt den Fokus an den ausloesenden Button zurueck.
- Alle Formularfelder ohne sichtbares Label haben ein `aria-label`; scrollbare Bereiche mit Inhalt sind fokussierbar.
- Kontrast mindestens 4,5:1 (Tokens `--text-secondary`, `--text-dim`, `--purple` und einzelne Plattformfarben angepasst).
- Fokusindikator per `:focus-visible`; `prefers-reduced-motion` schaltet Animationen ab.
- Zwei Toggle-Buttons lagen exakt uebereinander (Cross-Stem auf KI-Mix, Collaboration auf Scheduling) und waren per Maus nicht erreichbar; sie liegen jetzt in der zweiten Spalte. Der Test prueft fuer jeden Toggle, dass er an seinem Mittelpunkt nicht verdeckt ist.

Pruefung: axe-core 4.14.1 (alle Regeln inkl. Best Practices) auf der Startansicht, der Beat-Architekt-Ansicht und jedem Panel, jeweils per Tastatur ueber den echten Toggle geoeffnet. Abnahme: keine kritischen und keine ernsten Befunde. Moderate Befunde (Ueberschriftenreihenfolge) sind nicht Teil der Abnahme.

## 4. Offene Punkte

1. API-Schluessel liegen im Klartext im localStorage. Produktiv: Aufruf ueber einen eigenen Proxy mit Authentifizierung, Schluessel nur serverseitig. Umsetzung: Phase 49 ([Roadmap](ROADMAP-PHASE-46-53.md)).
2. Die direkten Browser-Aufrufe an `api.anthropic.com` senden die Header `anthropic-version` und `anthropic-dangerous-direct-browser-access` nicht; gegen die echte API schlagen sie fehl. Behebung zusammen mit Punkt 1 in Phase 49.
3. Audio: kein Wasserzeichen (siehe 2.4). Video-Export (WebM ueber MediaRecorder) traegt keine Kennzeichnung. Die Funktion "Neural Stem Separation" (`separateSampleToStems`, `createStemBuffer`) trennt nicht, sondern erzeugt skaliertes Rauschen; sie ist weder KI noch gekennzeichnet, ihre Stem-Exporte nutzen einen eigenen WAV-Schreiber ohne Metadaten. Die Bezeichnung ist irrefuehrend und sollte bis zu einer echten Umsetzung geaendert werden. Umsetzung: Phase 47 entfernt die Attrappe, Phase 50 kennzeichnet Video und Stems, Phase 52 baut die Trennung echt.
4. Bildschirmleser-Test mit NVDA/VoiceOver steht aus; axe deckt nur automatisch pruefbare Kriterien ab. Umsetzung: Phase 53.
