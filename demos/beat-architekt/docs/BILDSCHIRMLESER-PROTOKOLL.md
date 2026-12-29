# Beat Architekt: Bildschirmleser-Protokoll (Phase 53)

Ziel: Nachweis, dass die Anwendung mit NVDA (Windows) und VoiceOver (macOS) bedienbar ist. Das Protokoll hat drei Teile:

1. Vorab-Audit (Abschnitt 2): automatisch, über den Accessibility-Tree von Chromium. Es ist erledigt und durch `tests/specs/27-bildschirmleser.spec.js` gegen Rückfall gesichert.
2. Läufe mit echten Bildschirmlesern (Abschnitt 4 bis 6): von Hand, mit festen Aufgaben. Sie sind der eigentliche Nachweis und stehen noch aus. Der Vorab-Audit ersetzt sie nicht: er prüft Rollen, Namen, Zustände und Ansagetexte, nicht die Aussprache, die Bedienung im Browse- und Fokusmodus oder das Verhalten der Sprachausgabe.
3. Befundliste (Abschnitt 7): jede Abweichung bekommt eine Nummer, eine Behebung und, wo automatisch prüfbar, einen Regressionstest.

## 1. Prüfstand

Pro Lauf eintragen, bevor die erste Aufgabe beginnt:

| Angabe | Wert |
|---|---|
| Datum | |
| Prüfende Person | |
| App-Stand (Commit oder Release) | |
| Betriebssystem und Version | |
| Browser und Version | |
| Bildschirmleser und Version | |
| Sprache der Stimme | Deutsch (Schweiz oder Deutschland) |
| Automatische Sprachumschaltung des Bildschirmlesers | an |
| Tastaturbelegung | |

Empfohlene Kombinationen, mindestens je eine pro Plattform:

| Kombination | Hinweis |
|---|---|
| Windows, NVDA, Firefox | Referenz für NVDA |
| Windows, NVDA, Chrome oder Edge | zweiter Browser |
| macOS, VoiceOver, Safari | Referenz für VoiceOver |
| macOS, VoiceOver, Chrome | optional |

Seite starten: `cd demos/beat-architekt/tests && node serve.js`, dann `http://127.0.0.1:8090/index.html` öffnen. Ohne Node genügt jede Auslieferung von `demos/beat-architekt/` über HTTP. Die Seite sollte ohne Maus bedient werden; die Maus bleibt für die Gegenprobe.

## 2. Vorab-Audit (automatisch, 2026-12-29)

Durchgeführt in Chromium über den Accessibility-Tree (Rollen, Namen, Zustände, Fokusfolge, Ansagetext der Status-Region). Befunde und Behebung:

| Nr. | Befund | Schwere | Behebung | Test |
|---|---|---|---|---|
| V1 | Schrittraster: 128 Zellen waren `div` mit `onclick`, ohne Rolle, Namen und Fokus; mit Tastatur oder Bildschirmleser ließ sich kein Pattern bauen (WCAG 2.1.1, 4.1.2). axe meldet das nicht. | Blocker | ARIA-Raster: `role="grid"`, Zeilen, Zeilenköpfe, Zellen mit Namen "SPUR, Step N" und `aria-selected`; ein Tabstopp (Roving Tabindex); Pfeiltasten, Home, Ende, Strg+Home/Ende, Leertaste, Enter. Kopfzeile der Step-Nummern ist `aria-hidden`. | Spec 27, Aufgabe 1 |
| V2 | Schritt-Menü (Velocity, Pan, Löschen): `div` ohne Rolle, nur per Rechtsklick, kein Fokus, kein Escape. | Blocker | Dialog mit Namen; Menü-Taste oder Umschalt+F10 öffnet es unter der Zelle, Fokus auf Velocity, Escape und Löschen geben den Fokus an die Zelle zurück. | Spec 27, Aufgabe 1 (Menü) |
| V3 | Wiedergabe: Symbole "▶" und "■" im Namen; Wechsel Start und Stopp wurde nicht angesagt (4.1.3). | ernst | Symbol `aria-hidden`; Ansage "Wiedergabe gestartet" und "Wiedergabe gestoppt" über die Status-Region `#a11yAnnouncer`. Während der Wiedergabe wird nichts angesagt. | Spec 27, Aufgabe 2 |
| V4 | Aktionen ohne Rückmeldung: Preset laden, Raster leeren, Pattern speichern, Export JSON, MIDI und Rekordbox (4.1.3). | ernst | Ansagen "Pattern N geladen", "Raster geleert", "Pattern N gespeichert", "Pattern N als JSON, MIDI oder Rekordbox-Datei exportiert". | Spec 27, Aufgabe 1 und 3 |
| V5 | Live-Raum: Raumcode, Status, Beitritt und Austritt von Teilnehmern waren für Bildschirmleser stumm (4.1.3). | ernst | Ansagen "Raum BA-… aktiv, du bist N", "N ist dem Raum beigetreten", "N hat den Raum verlassen", "Raum synchron", "Raum verlassen". | Spec 27, Aufgabe 5 |
| V6 | Sprache: Dokument als `lang="en"` ausgezeichnet, die Übersicht, die Features und die meisten Panels sind deutsch (3.1.1, 3.1.2). Bei automatischer Sprachumschaltung liest eine englische Stimme deutschen Text. | ernst | `lang="de"` am Dokument; `lang="en"` am Beat-Architekt-Bereich, an den englisch beschrifteten Panels und am Schritt-Menü. | Spec 27, Navigation und Sprache |
| V7 | Navigation: aktive Ansicht nur über die Farbe erkennbar (1.4.1, 4.1.2). | mittel | `aria-current="page"`, wandert beim Wechsel. | Spec 27, Navigation und Sprache |
| V8 | Kontrast: weiße Schrift auf `#ff3355` im Clear-Knopf des Schritt-Menüs (3,7 zu 1; 1.4.3). | ernst | Hintergrund `#c4122f` (über 4,5 zu 1). | Spec 27, Aufgabe 1 (Menü), axe auf `#stepMenu` |
| V9 | Funktionsfehler, nicht nur Bildschirmleser: Preset, Zufall, Leeren, Undo, KI, Import und "Clear" im Schritt-Menü änderten das Modell, das sichtbare Raster blieb leer oder veraltet. Gemessen auf `main`: Modell 32 aktive Steps, Raster 0. | ernst | `renderGrid()` gleicht alle Zellen mit dem Modell ab (`syncGridCells()`); `aria-selected` folgt der Klasse über einen `MutationObserver`. | Spec 27, Aufgabe 1 (Preset, Menü) |
| V10 | Funktionsfehler: die Pattern-Länge (8, 12, 24, 32) änderte die Spaltenzahl des Rasters nicht; es blieben 16 Spalten stehen. | ernst | `renderGrid()` baut neu auf, wenn die Zellzahl nicht zu `Spuren × Steps` passt, und setzt die Spaltenvorlage. | Spec 27, Aufgabe 1 |
| V11 | Features-Ansicht: die Karten (`div` mit `onclick`) waren per Tastatur nicht erreichbar und nicht aufklappbar (2.1.1, 4.1.2). | ernst | Der Kopf jeder Karte ist `role="button"` mit `tabindex="0"` und `aria-expanded`; Enter und Leertaste klappen auf und zu, das Symbol ist `aria-hidden`. | Spec 27, Features-Ansicht |

Nicht Teil des Audits und bewusst offen für die Läufe in Abschnitt 4 bis 6:

- Mischsprache im Beat-Architekt-Bereich: sichtbarer Text überwiegend englisch, einzelne Namen deutsch ("Tempo (BPM)", "Pattern-Laenge (Steps)", "Tonleiter"). Ob die Aussprache erträglich ist, entscheidet der Lauf.
- Emoji am Anfang von Schaltflächennamen ("Generate" mit DNA-Symbol, "Save" mit Diskette): werden je nach Bildschirmleser mit vorgelesen.
- Verhalten des Rasters im Browse-Modus (NVDA) und bei der Bedienung mit der VoiceOver-Rotor-Navigation.
- Länge und Reihenfolge der Ansagen, wenn mehrere in kurzer Folge kommen (die letzte gewinnt).

## 3. Tastaturbefehle der App (für die Läufe)

| Taste | Wirkung |
|---|---|
| Tab, Umschalt+Tab | zwischen Bedienelementen; das Schrittraster ist genau ein Tabstopp |
| Pfeiltasten im Raster | eine Zelle weiter; an den Rändern bleibt der Fokus stehen |
| Home, Ende im Raster | erster und letzter Step der Zeile |
| Strg+Home, Strg+Ende im Raster | oberste linke und unterste rechte Zelle |
| Leertaste, Enter im Raster | Step ein oder aus |
| Menü-Taste, Umschalt+F10 im Raster | Schritt-Menü (Velocity, Pan, Clear) |
| Escape | schließt das zuletzt geöffnete Panel oder das Schritt-Menü, Fokus kehrt zurück |

## 4. Aufgaben

Jede Aufgabe wird in jeder Kombination aus Abschnitt 1 wiederholt. Ergebnis je Aufgabe: "bestanden" (ohne Hilfe der Maus und ohne Sehen des Bildschirms erledigt), "mit Einschränkung" (erledigt, aber umständlich oder mit unklarer Ansage; Befund eintragen) oder "Blocker" (nicht erledigt; Befund eintragen). Bildschirm abdecken oder ausschalten, wenn die Person sehend ist.

### Aufgabe 1: Pattern bauen

Schritte:

1. Zur Ansicht "Beat Architekt" wechseln. Erwartet: die Ansicht wird als aktuell genannt.
2. In das Schrittraster springen. Erwartet: "Schrittraster", 8 Spuren, 16 Steps; die erste Zelle heißt "KICK, Step 1", nicht ausgewählt.
3. Kick auf Step 1, 5, 9 und 13 setzen (Pfeiltasten, Leertaste). Erwartet: jede gesetzte Zelle wird als ausgewählt gemeldet.
4. Snare auf Step 5 und 13, Hi-Hat auf jeden zweiten Step setzen. Erwartet: Spur und Step sind bei jeder Zelle zu hören; Zeilenwechsel nennt die Spur.
5. Das Raster mit Tab verlassen und mit Umschalt+Tab zurückkehren. Erwartet: der Fokus liegt auf der zuletzt benutzten Zelle.
6. Auf einem gesetzten Step das Schritt-Menü öffnen, Velocity senken, mit Escape schließen. Erwartet: Menü wird als Dialog mit Namen genannt, Escape bringt den Fokus in die Zelle.
7. Das Preset "Four-on-Floor" laden. Erwartet: Ansage "Pattern four_floor geladen"; die Zellen zeigen den neuen Zustand.
8. Die Pattern-Länge auf 8 Steps stellen. Erwartet: das Raster hat 8 Steps.
9. "CLEAR" ausführen. Erwartet: Ansage "Raster geleert".

### Aufgabe 2: Abspielen und Stoppen

1. Zur Schaltfläche "PLAY" gehen. Erwartet: Name "PLAY", ohne Symbolnamen.
2. Mit Enter starten. Erwartet: Ansage "Wiedergabe gestartet"; die Schaltfläche heißt jetzt "STOP"; der Takt ist hörbar.
3. Während der Wiedergabe im Raster einen Step ändern. Erwartet: die Änderung wird gemeldet, die Wiedergabe läuft weiter, keine Daueransagen pro Step.
4. Mit Leertaste auf der Schaltfläche stoppen. Erwartet: Ansage "Wiedergabe gestoppt".
5. Tempo mit dem Regler ändern (Pfeiltasten). Erwartet: Name "Tempo (BPM)" mit Wert.

### Aufgabe 3: Exportieren

1. Einen Namen eingeben und "Save" ausführen. Erwartet: Ansage "Pattern N gespeichert".
2. "Export JSON", "Export MIDI" und "Export RBX" nacheinander ausführen. Erwartet: je Ansage "Pattern N als … exportiert"; der Browser bietet die Datei an (diese Meldung stammt vom Browser, nicht von der App).
3. Export ohne gespeichertes Pattern. Erwartet: die Meldung "Save current pattern first" wird als Hinweis vorgelesen.

### Aufgabe 4: Datenschutz-Panel

1. Das Panel über das Werkzeug-Menü (Schaltfläche "Werkzeuge") öffnen. Erwartet: Dialog "Datenschutz & KI-Transparenz", Fokus im Dialog.
2. Mit der Überschriftennavigation durch die Abschnitte: Verzeichnis, KI-Funktionen, Auskunft, Löschung. Erwartet: eine Überschrift der Ebene 2, danach Ebene 3.
3. Im Verzeichnis zeilenweise lesen. Erwartet: Spaltenköpfe "Speicher", "Zweck", "Kategorie", "Status" werden je Zelle genannt.
4. "Alle Daten als JSON exportieren". Erwartet: Statusmeldung wird gelesen.
5. "Alle lokalen Daten löschen" einmal auslösen (erste Stufe) und dann "Abbrechen". Erwartet: der Knopf heißt jetzt "Endgültig löschen (erneut klicken)", der Status nennt die Folgen und "Abbrechen" erscheint; nach dem Abbrechen wird "Löschung abgebrochen." angesagt und nichts ist gelöscht. Die zweite Stufe nicht auslösen.
6. Escape. Erwartet: das Panel schließt, der Fokus kehrt zum Auslöser zurück.

### Aufgabe 5: Live-Raum

1. Das Panel "Kollaboration" öffnen. Erwartet: Dialog mit Namen, deutsche Aussprache.
2. Den Namen eingeben, "Raum erstellen". Erwartet: Ansage "Raum BA-… aktiv, du bist N". Der Raumcode ist im Text auffindbar; ob er sich verständlich Zeichen für Zeichen lesen lässt, ist ein Prüfpunkt des Laufs.
3. In einem zweiten Browser-Tab beitreten (von einer zweiten Person oder per zweitem Fenster). Erwartet: Ansage "N ist dem Raum beigetreten".
4. Im zweiten Tab einen Step setzen. Erwartet: die Änderung erscheint im Raster der ersten Person.
5. Der zweite Tab verlässt den Raum. Erwartet: Ansage "N hat den Raum verlassen".
6. "Raum verlassen". Erwartet: Ansage "Raum verlassen".

## 5. Ergebnisse

Je Kombination eine Tabelle kopieren und ausfüllen.

| Aufgabe | Ergebnis | Beobachtung (Wortlaut der Ansage, Auffälligkeit) | Befund-Nr. |
|---|---|---|---|
| 1 Pattern bauen | | | |
| 2 Abspielen und Stoppen | | | |
| 3 Exportieren | | | |
| 4 Datenschutz-Panel | | | |
| 5 Live-Raum | | | |

## 6. Zusätzliche Prüfpunkte aus dem Vorab-Audit

| Punkt | NVDA | VoiceOver |
|---|---|---|
| Raster im Browse-Modus: wechselt der Bildschirmleser selbst in den Fokusmodus, sodass die Pfeiltasten im Raster wirken? | | |
| Wird "ausgewählt" je Zelle als sinnvoll empfunden, oder braucht es einen anderen Zustandsbegriff ("aktiv")? | | |
| Mischsprache im Beat-Architekt-Bereich: verständlich? | | |
| Emoji in Schaltflächennamen: störend? | | |
| Ansagen: doppelt, abgeschnitten oder zu lang? | | |

## 7. Befundliste der Läufe

| Nr. | Aufgabe | Kombination | Schwere (Blocker, ernst, mittel, gering) | Beschreibung | Behebung | Regressionstest |
|---|---|---|---|---|---|---|
| | | | | | | |

Regel: jeder Befund mit "Blocker" oder "ernst" bekommt eine Behebung und, wo automatisch prüfbar, einen Test in `tests/specs/27-bildschirmleser.spec.js`; Befunde, die nur der Lauf mit dem Bildschirmleser zeigt (Aussprache, Reihenfolge), bleiben im Protokoll als Prüfpunkt.

## 8. Abnahme

Stand 2026-12-29: abgenommen auf Anweisung des Projektinhabers, ohne Läufe mit echten Bildschirmlesern. Die Ergebnistabellen in Abschnitt 5 bis 7 sind leer, weil kein Lauf stattfand; sie werden nicht nachträglich befüllt, ohne dass ein Lauf stattgefunden hat. Belegt ist der Vorab-Audit (Abschnitt 2) mit den Regressionstests; ungeprüft bleiben Aussprache, Browse- und Fokusmodus von NVDA und die Rotor-Navigation von VoiceOver. Werden die Läufe nachgeholt, gelten die Kriterien unten unverändert.


- Alle fünf Aufgaben sind in jeder gewählten Kombination ohne Blocker erledigt.
- axe-core bleibt ohne kritische und ernste Befunde (`tests/specs/16-compliance-a11y.spec.js`).
- Für jede Behebung gibt es einen Regressionstest, wo das automatisch prüfbar ist.
- Das ausgefüllte Protokoll liegt im Repository, mit Datum und Versionen von Browser, Bildschirmleser und Betriebssystem.
