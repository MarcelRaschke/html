# Cloud Sync mit eigenem Firebase-Projekt (Phase 48)

Cloud Sync gleicht die Pattern-Bibliothek zwischen Geraeten ueber ein Firebase-Projekt ab, das die Person selbst betreibt. Das Repository und die CI brauchen kein Projekt: Tests laufen gegen den Firebase Local Emulator.

```mermaid
flowchart LR
  A["Browser A: Beat Architekt<br/>IndexedDB patterns"] -- "E-Mail + Passwort<br/>(Sitzung nur im Tab)" --> AU["Firebase Authentication"]
  B["Browser B"] --> AU
  A -- "Transaktion: rev+1" --> FS["Firestore<br/>users/{uid}/patterns/{id}<br/>Region frei waehlbar, empfohlen europe-west6"]
  B -- "Laden, Konflikt: beide behalten" --> FS
  R["firestore.rules"] -. "nur eigene uid,<br/>rev genau +1,<br/>Form und Groesse" .-> FS
```

| Schicht | Schutz |
| --- | --- |
| App | Das SDK (Compat-Build 13.5.1: App, Auth, Firestore) liegt unter `assets/vendor/firebase-13.5.1/` und wird mit SRI (sha384) geladen, erst nach Einwilligung und Anmeldung. Ohne Konfiguration geht kein Abruf an Google. Die Anmeldung gilt nur fuer den Tab (`SESSION`-Persistenz in sessionStorage). |
| Rules | Lesen und Schreiben nur unter `users/{eigene uid}/patterns`. Anlegen nur mit `rev == 1`, Aendern nur mit `rev == alt + 1`; damit scheitert ein gleichzeitiger Schreibvorgang eines zweiten Geraets, und die App behandelt ihn als Konflikt. Feste Feldliste mit Typen, `data` hoechstens 900 000 Zeichen, Pattern-ID `[A-Za-z0-9_.-]{1,100}`. Alles andere ist gesperrt. |
| Konto | E-Mail und Passwort (neues Konto: mindestens 12 Zeichen). Loeschen im Datenschutz-Panel entfernt nach erneuter Passworteingabe alle Patterns und das Konto. |

## Datenmodell

`users/{uid}/patterns/{patternId}`:

| Feld | Typ | Inhalt |
| --- | --- | --- |
| `name` | string | Pattern-Name; leer bei Grabsteinen |
| `data` | string | das Pattern als JSON (Grid, Tempo, Swing, KI-Herkunft ...); leer bei Grabsteinen |
| `rev` | int | Revision, 1 beim Anlegen, danach genau +1 |
| `lastModified` | string | Aenderungszeit auf dem Geraet (ISO 8601) |
| `deleted` | bool | `true`: auf einem Geraet geloescht; andere Geraete entfernen das Pattern beim naechsten Abgleich |
| `updatedAt` | timestamp | Serverzeit (`request.time`) |

## Abgleich

Ein Durchlauf (`cloudSyncNow()`, nach jedem Speichern, Loeschen, Import und auf Knopfdruck):

1. Offene Loeschungen hochladen (Grabstein mit `rev + 1`). Die Liste steht bis dahin in localStorage `cloudSyncDeletes` (nur ID und Revision).
2. Laden: neue und geaenderte Cloud-Fassungen uebernehmen, Grabsteine lokal loeschen.
3. Lokal geaenderte Patterns hochladen, jedes in einer Transaktion.

Konflikt (lokal geaendert und in der Cloud seit dem letzten Abgleich ebenfalls): Die Cloud-Fassung bleibt unter der ID, die lokale Fassung wird als Kopie `Name (Konflikt TT.MM.JJJJ, HH:MM)` gespeichert und hochgeladen. Nichts geht verloren. Wurde das Pattern auf einem anderen Geraet geloescht und hier geaendert, wird die lokale Fassung wiederhergestellt.

## Eigenes Projekt einrichten

1. In der [Firebase-Konsole](https://console.firebase.google.com/) ein Projekt anlegen; Google Analytics wird nicht gebraucht.
2. Firestore-Datenbank anlegen, Modus "Production". Region `europe-west6` (Zuerich) waehlen. Die Region laesst sich spaeter nicht aendern.
3. Authentication, Anbieter "E-Mail/Passwort" aktivieren (ohne "E-Mail-Link"). Unter "Einstellungen" die autorisierten Domains auf die Domain der App beschraenken und den Schutz vor E-Mail-Aufzaehlung eingeschaltet lassen.
4. Eine Web-App registrieren und daraus `apiKey`, `projectId` und `authDomain` notieren.
5. Rules einspielen:

   ```bash
   cd demos/beat-architekt/deploy/firebase
   npm ci
   npx firebase login
   npx firebase deploy --only firestore:rules --project <projekt-id>
   ```

6. In der Google Cloud Console (APIs und Dienste, Anmeldedaten) den API-Schluessel auf HTTP-Referrer der eigenen Domain und auf die APIs "Identity Toolkit API", "Token Service API" und "Cloud Firestore API" beschraenken. Der Schluessel ist kein Geheimnis im engeren Sinn, er identifiziert das Projekt; den Zugriff regeln Anmeldung und Rules.
7. In der App: Cloud Sync oeffnen, Schluessel, Projekt-ID, Auth-Domain und Region eintragen, Einwilligung setzen, Konto anlegen.

## Datenschutz

- Verantwortlich ist die Person oder Organisation, die das Projekt betreibt. Mit Google gelten die Firebase-Datenverarbeitungsbedingungen (Auftragsverarbeitung, Art. 28 DSGVO / Art. 9 revDSG) samt Standardvertragsklauseln.
- Firestore-Daten liegen in der gewaehlten Region; mit `europe-west6` in der Schweiz. Firebase Authentication (E-Mail-Adresse, Passwort-Hash) verarbeitet Google unabhaengig davon, auch in den USA. Das Datenregister der App (`DATA_REGISTRY`, Export im Datenschutz-Panel) nennt das Drittland je nach eingetragener Region.
- Rechtsgrundlage in der App ist die Einwilligung (Kontrollkaestchen im Dialog). Abmelden beendet den Abgleich; "Zugangsdaten loeschen" entfernt die Konfiguration.
- Loeschung: Im Datenschutz-Panel mit "Auch Cloud-Daten loeschen" und Passwort; entfernt alle Patterns im Projekt und das Konto. Scheitert die Cloud-Loeschung, wird auch lokal nichts geloescht, und die Meldung nennt den Grund.

## Emulator und Tests

Voraussetzungen: Node 20 oder neuer und Java 21 oder neuer (firebase-tools 16 nutzt Java 25, wenn vorhanden; die CI installiert 25).

```bash
cd demos/beat-architekt/deploy/firebase
npm ci
npm test                       # Rules-Tests (node:test) gegen den Firestore-Emulator
npm run emulators              # Emulator fuer Handtests: Auth 127.0.0.1:9099, Firestore 127.0.0.1:8080
```

In der App fuer Handtests unter "Lokaler Emulator" `127.0.0.1` eintragen und als Projekt-ID `demo-beat-architekt` verwenden; als Schluessel genuegt ein Platzhalter mit mindestens 6 Zeichen (z. B. `demo-key`).

Browser-Abnahme (`tests/specs/24-cloud-sync.spec.js`) mit Emulator:

```bash
cd demos/beat-architekt/deploy/firebase
npx firebase emulators:exec --project demo-beat-architekt --only auth,firestore \
  "cd ../../tests && npx playwright test specs/24-cloud-sync.spec.js"
```

Ohne Emulator laufen nur die Teile ohne Firebase (kein Abruf an Google, SRI-Pruefung); die Emulator-Tests werden uebersprungen.

## SDK aktualisieren

```bash
cd demos/beat-architekt/deploy/firebase
npm install --save-exact firebase@<version>
# FIREBASE_SDK_VERSION in index.html anpassen, dann:
cd ../..
node tools/firebase-vendor.cjs --write   # kopiert die drei Compat-Dateien, traegt die SRI ein
node tools/csp-hash.cjs --write          # Inline-Skript hat sich geaendert
```

Das alte Verzeichnis unter `assets/vendor/` entfernen und `assets/vendor/NOTICE-firebase.txt` (Version, SHA-256, gebuendelte Bibliotheken) nachfuehren. Die CI prueft mit `node tools/firebase-vendor.cjs --check`, dass die Dateien byte-gleich mit dem npm-Paket sind.
