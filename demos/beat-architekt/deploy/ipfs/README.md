# Eigener IPFS-Knoten fuer Release-Pakete (Phase 44)

Release-Pakete des Beat Architekt werden auf einem eigenen Kubo-Knoten gepinnt und ueber dessen Gateway ausgeliefert. Die RPC-API von Kubo (Port 5001) ist nie oeffentlich: Der einzige Zugang von aussen ist der Auslieferungs-Proxy (`delivery-proxy.cjs`) mit TLS und Anmeldung.

```mermaid
flowchart LR
  B["Browser: Beat Architekt"] -- "HTTPS :443<br/>POST /api/v0/add (Basic-Auth)<br/>GET /ipfs/&lt;cid&gt; (optional Token)" --> P["delivery-proxy<br/>TLS, Auth, Allowlist"]
  subgraph intern["Docker-Netz ipfs-internal (internal: true, keine Ports)"]
    P -- "Bearer-Token<br/>nur /api/v0/add, /api/v0/pin/ls" --> K["Kubo RPC :5001"]
    P -- "GET /ipfs/&lt;cid&gt;" --> G["Kubo Gateway :8080<br/>NoFetch"]
  end
```

| Schicht | Schutz |
| --- | --- |
| Host | Nur der Proxy-Port ist veroeffentlicht. 5001 und 8080 haben kein `ports:` und liegen in einem `internal`-Netz. |
| Proxy | TLS (ab 1.2), Basic-Auth fuer das Veroeffentlichen, optional Bearer-Token fuer das Lesen, Vergleich in konstanter Zeit, Sperre nach 10 Fehlversuchen in 10 Minuten (429). Nur vier Wege; alles andere 404. Parameter fuer `add` erzwingt der Proxy (CIDv1, raw leaves, 256-KiB-Bloecke, SHA-256, Pin). Eine Datei je Anfrage, Groessenlimit. CORS nur fuer eingetragene Herkuenfte. |
| Kubo | `API.Authorizations`: auch im internen Netz nur mit Bearer-Token und nur `/api/v0/add` und `/api/v0/pin/ls`. Gateway mit `NoFetch` (liefert nur eigene Inhalte, kein offenes Gateway), ohne DNSLink. Standardmaessig ohne Swarm, DHT und Bootstrap. |
| Start | Der Proxy startet nicht mit unsicherer Konfiguration: naheliegender Benutzername (admin, root, ipfs ...), Passwort unter 16 Zeichen, Token unter 24 Zeichen oder Klartext-HTTP auf einer oeffentlichen Adresse brechen den Start ab. |
| Protokoll | Eine Zeile je Anfrage (Zeit, Methode, Route, Status, Dauer, Bytes). Keine IP-Adressen, keine Parameter, keine Zugangsdaten. |

## Einrichten

Voraussetzungen: Docker mit Compose v2, ein DNS-Name fuer den Server und ein TLS-Zertifikat dafuer (z. B. Let's Encrypt).

```bash
cd demos/beat-architekt/deploy/ipfs
cp .env.example .env              # PUBLISH_USER, ALLOWED_ORIGINS, PROXY_PUBLISH anpassen

umask 077
openssl rand -hex 32 > secrets/kubo_api_secret          # Proxy -> Kubo
openssl rand -base64 30 | tr -d '\n' > secrets/publish_password
: > secrets/gateway_token                                # leer: Gateway ohne Token
# openssl rand -hex 32 > secrets/gateway_token           # mit Token fuer das Lesen

cp /etc/letsencrypt/live/<name>/fullchain.pem certs/fullchain.pem
cp /etc/letsencrypt/live/<name>/privkey.pem   certs/privkey.pem

# Beide Container laufen als uid 1000 und muessen Geheimnisse und Schluessel lesen koennen
sudo chown 1000:1000 secrets/* certs/*
sudo chmod 0400 secrets/* certs/*

docker compose up -d --wait
docker compose ps
```

Benutzername: einen eigenen, nicht naheliegenden Namen waehlen (wie ein zweites Passwort behandeln, nicht im Repository oder in Beispielen veroeffentlichen). Das Passwort steht nur in `secrets/publish_password`, nicht in `.env`.

Nach dem Erneuern des Zertifikats die beiden Dateien ersetzen und `docker compose restart delivery-proxy`.

## Pruefen

Von einem Rechner ausserhalb des Servers (sonst zeigt der Scan nur die lokale Sicht):

```bash
node check-ports.cjs --host ipfs.example.ch --closed 5001,8080,4001 --open 443
# OK     ipfs.example.ch:5001  geschlossen      erwartet: nicht offen
# ...
# Portpruefung bestanden.
```

Exit-Code 0 bei Erfolg, 1 bei Abweichung. Mit `nmap -p 5001,8080,443 ipfs.example.ch` laesst sich dasselbe unabhaengig pruefen.

Veroeffentlichen und zuruecklesen von der Kommandozeile:

```bash
curl -fsS -u "$PUBLISH_USER" -F file=@paket.zip https://ipfs.example.ch/api/v0/add
# {"Name":"paket.zip","Hash":"bafybei...","Size":"..."}
curl -fsS https://ipfs.example.ch/ipfs/bafybei... -o zurueck.zip && sha256sum paket.zip zurueck.zip
```

## Im Beat Architekt

Im Panel "Distribution" ein Release-Paket erstellen, dann unter "Eigener IPFS-Knoten" Adresse, Benutzer, Passwort und (falls gesetzt) Gateway-Token eintragen und "Veroeffentlichen und pruefen" waehlen. Die App

1. berechnet SHA-256 und CID des Pakets selbst (die CID je Datei steht auch im `Datenblatt.txt` im Paket),
2. laedt hoch und bricht ab, wenn der Knoten eine andere CID meldet,
3. prueft, dass das Paket rekursiv gepinnt ist,
4. liest es ueber das Gateway zurueck und vergleicht Groesse und SHA-256,
5. speichert ein Manifest `<UPC>_<ISRC>.ipfs.json` (CID, SHA-256, Groesse, Gateway-Adresse, Zeitpunkt; ohne Zugangsdaten).

Die Seite, die den Beat Architekt ausliefert, muss in `ALLOWED_ORIGINS` stehen. Zugangsdaten bleiben nur in den Eingabefeldern; die App speichert sie nicht.

## KI-Proxy (Phase 49)

KI-Pattern und KI-Remix gehen nicht mehr direkt aus dem Browser an Anthropic. Der Anthropic-Schluessel liegt nur auf dem Server in `secrets/anthropic_api_key`; der Browser kennt die Adresse des KI-Proxys und ein eigenes Login.

```mermaid
flowchart LR
  B["Browser: Beat Architekt"] -- "HTTPS :8444<br/>POST /v1/messages (Basic-Auth)<br/>nur messages, max_tokens, system" --> A["ai-proxy<br/>TLS, Auth, Kontingent"]
  A -- "x-api-key, anthropic-version,<br/>Modell, Denkaufwand" --> C["api.anthropic.com"]
```

| Schicht | Schutz |
| --- | --- |
| Netz | Eigener Port (`AI_PROXY_PUBLISH`, Standard 8444), nur im Netz `edge`; kein Weg zum Kubo-Knoten. Dienst im Compose-Profil `ki`, startet also nur auf Wunsch. |
| Proxy | TLS, Basic-Auth mit nicht naheliegendem Benutzer (nicht admin, claude, api ...) und Passwort ab 16 Zeichen, Vergleich in konstanter Zeit, Sperre nach 10 Fehlversuchen in 10 Minuten. Nur `POST /v1/messages`; andere Methoden 405, andere Pfade 404. |
| Anfrage | Erlaubt sind nur `messages`, `max_tokens` und `system`. `model`, `stream`, `temperature`, `tools` und unbekannte Felder: 400. `max_tokens` ueber `AI_MAX_TOKENS`: 400. Body ueber 64 KiB: 413. |
| Weiterleitung | Der Proxy setzt `x-api-key`, `anthropic-version: 2026-10-21`, das Modell (`AI_MODEL`, Standard `claude-opus-5-5`) und den Denkaufwand (`AI_EFFORT`). Gegenstelle ist fest `https://api.anthropic.com`. |
| Kontingent | Je Login `AI_RATE_PER_MIN` (10) und `AI_RATE_PER_DAY` (300); darueber 429 mit `Retry-After`. |
| Protokoll | Zeit, Methode, Route, Status, Dauer, Bytes, tatsaechliches Modell und Token-Zahlen. Keine Prompts, keine Antworten, keine IP-Adressen, keine Zugangsdaten. |

Server-Fallbacks: Mit `AI_FALLBACKS=default` (Standard) beantwortet Anthropic eine Anfrage bei Ueberlast serverseitig mit einem anderen Claude-Modell, statt einen Fehler zu liefern. Die App nennt im Herkunftsnachweis das Modell aus der Antwort. Mit `AI_FALLBACKS=off` gibt es stattdessen den Fehler.

### Einrichten

```bash
cd demos/beat-architekt/deploy/ipfs
# in .env: COMPOSE_PROFILES=ki, AI_USER (eigener Name), AI_PROXY_PUBLISH, ALLOWED_ORIGINS (Seite des Beat Architekt)
umask 077
openssl rand -base64 30 | tr -d '\n' > secrets/ai_password
printf '%s' 'sk-ant-...' > secrets/anthropic_api_key      # Schluessel aus der Anthropic Console, nur hier ablegen
sudo chown 1000:1000 secrets/ai_password secrets/anthropic_api_key
sudo chmod 0400 secrets/ai_password secrets/anthropic_api_key
docker compose up -d --wait
node check-ports.cjs --host ki.example.ch --closed 5001,8080,4001 --open 443,8444
```

Im Beat Architekt unter "☁️ Cloud Sync" die Adresse des KI-Proxys (z. B. `https://ki.example.ch:8444`), Benutzer und Passwort eintragen. Die Adresse wird gespeichert, die Anmeldung nur fuer die Sitzung des Tabs (sessionStorage, im Datenexport geschwaerzt). Ein frueher im Browser gespeicherter Anthropic-Schluessel wird beim ersten Start geloescht; die App weist darauf hin.

Schluessel wechseln: neuen Schluessel in `secrets/anthropic_api_key` schreiben, `docker compose restart ai-proxy`, alten Schluessel in der Anthropic Console widerrufen. Passwort wechseln genauso mit `secrets/ai_password`.

Datenschutz: Der Proxy ist Empfaenger der Prompts; Anthropic PBC (USA) verarbeitet sie als Auftragsverarbeiter. Fuer den Betrieb einen Vertrag zur Auftragsverarbeitung mit Anthropic abschliessen und die Uebermittlung in die USA dokumentieren (Art. 28 und 44 ff. DSGVO / Art. 9 und 16 revDSG).

Testen ohne echten Schluessel: `docker-compose.test.yml` ersetzt die Gegenstelle durch eine Attrappe (`test/mock-anthropic.cjs`, nur mit `AI_UPSTREAM_TEST=1`); so prueft die CI den Stack.

## Collab-Relay (Phase 51)

Live-Raeume ueber Geraete hinweg. Der Dienst ist im Profil `collab`:

```
docker compose --profile collab up -d collab-relay
```

Keine Geheimnisse nötig: Tokens vergibt das Relay selbst. Im Beat Architekt im Live-Raum "Geräte verbinden" aufklappen, Adresse `wss://<eigene-domain>:8445/relay` eintragen und "Raum im Relay anlegen (Besitzer)" klicken; die drei Tokens (Besitzer, Bearbeiter, Viewer) an die Geräte verteilen. Gäste tragen Token und Raumcode ein und klicken "Relay verbinden" vor dem Beitritt.

Das Relay speichert nichts dauerhaft (Raeume verfallen 15 Minuten nach dem letzten Abgang), protokolliert keine Inhalte, begrenzt Nachrichtengroesse (64 KiB), Rate (30/s) und Mitgliederzahl (8 je Raum) und weist Grid-Aenderungen von Viewer-Verbindungen serverseitig ab. Ohne TLS lauscht es nur auf 127.0.0.1 (hinter eigenem TLS-Terminator `ALLOW_PLAIN_HTTP=1`).

## Optional: Verbindung ins IPFS-Netz

Standard ist ein privater Knoten: Pakete sind nur ueber das eigene Gateway abrufbar. Sollen sie auch ueber das oeffentliche IPFS-Netz auffindbar sein, `IPFS_SWARM=on` in `.env` setzen, in `docker-compose.yml` den Dienst `ipfs` zusaetzlich ins Netz `edge` nehmen und `4001:4001/tcp` sowie `4001:4001/udp` veroeffentlichen. Dann sind die CIDs (nicht die Zugangsdaten) im Netz sichtbar; vertrauliche Pakete daher nicht so betreiben.

## Grenzen

- Das Gateway-Token schuetzt das Lesen ueber diesen Proxy. Wer die CID kennt und das Paket ueber einen anderen Knoten erhaelt (nur mit `IPFS_SWARM=on`), braucht kein Token. Fuer vertrauliche Inhalte privat bleiben.
- Loeschen (`pin/rm`, `repo/gc`) geht bewusst weder ueber den Proxy noch ueber die API (die Kubo-Freigabe kennt nur `add` und `pin/ls`), sondern nur auf dem Server bei gestopptem Knoten:
  `docker compose stop ipfs && docker compose run --rm --no-deps --entrypoint ipfs ipfs pin rm <cid> && docker compose run --rm --no-deps --entrypoint ipfs ipfs repo gc && docker compose up -d --wait`.
- Der KI-Proxy begrenzt Menge und Form der Anfragen, nicht deren Inhalt. Wer das Login kennt, kann im Rahmen des Kontingents beliebige Prompts senden; Login daher wie ein Passwort behandeln.
- Abbilder sind auf Versionen festgelegt (`ipfs/kubo:v0.32.1`, `node:22-alpine`). Fuer reproduzierbare Staende zusaetzlich auf den Digest festlegen und Updates bewusst einspielen.
