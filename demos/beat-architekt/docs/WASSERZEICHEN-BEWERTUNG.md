# Audio-Wasserzeichen: Bewertung (Phase 50)

Stand: 2026-12-10. Messgrundlage ist `tools/watermark-eval.cjs`. Das Skript nutzt nur Node und ffmpeg, keine npm-Pakete, und liefert bei jedem Lauf dieselben Werte.

## 1. Frage

Art. 50 Abs. 2 EU AI Act verlangt, dass synthetische Audioinhalte maschinenlesbar als KI-erzeugt erkennbar sind, soweit das technisch möglich ist. Beat Architekt kennzeichnet heute so:

- Audio-Exporte über Metadaten (Phase 45): ID3, Vorbis-Kommentare, ilst, RIFF-INFO, `aipv` und ab Phase 50 auch iXML.
- Video-Exporte ab Phase 50 über Matroska-Tags und eine sichtbare Einblendung.

Metadaten gehen beim Umkodieren, beim Abspielen über Lautsprecher und bei vielen Upload-Plattformen verloren. Ein Wasserzeichen im Signal selbst würde das überstehen. Zu prüfen war, ob ein einfaches Verfahren gegen die üblichen Verarbeitungsschritte messbar robust ist und ob es in die App gehört.

## 2. Verfahren

Gemessen wurde Direct-Sequence-Spread-Spectrum im Zeitbereich.

- Einbettung:
  - Eine Pseudo-Zufallsfolge aus ±1 mit festem Seed wird auf 1 bis 6 kHz bandbegrenzt.
  - Pro Nutzbit wird die Folge mit +1 oder −1 multipliziert.
  - Die Folge wird mit fester Stärke relativ zum Kurzzeit-Effektivwert der Musik addiert (Fenster 2048 Samples).
- Nutzlast: 32 Bit in 24 s, also 0,75 s pro Bit.
- Erkennung:
  - Gleicher Bandpass auf Empfangssignal und Referenz (Matched Filter).
  - Normierte Korrelation pro Bit; das Vorzeichen ergibt das Bit.
  - Versatzsuche in ±4096 Samples für Encoder-Verzögerungen.
- Testsignal: synthetischer Techno-Loop mit 128 BPM (Kick, Snare, Hi-Hat, Sägezahn-Bass, Akkordfläche), Mono, 48 kHz.
- Messgrößen:
  - BER: Anteil falsch erkannter Bits.
  - Korr.: mittlere Korrelation.
  - min. z: Abstand des schwächsten Bits zur Rauschschwelle in Standardabweichungen.
  - SWR: Abstand Signal zu Wasserzeichen.
- Fehlalarm-Probe: Musik ohne Wasserzeichen. Die mittlere Korrelation liegt bei 0,0101, der größte z-Wert bei 2,5.

## 3. Messergebnisse

BER pro Angriff und Stärke, in Klammern min. z. Die Stärke ist der Wasserzeichen-Pegel relativ zum lokalen Musikpegel; der SWR ist bei dieser Messung gleich der Stärke mit umgekehrtem Vorzeichen.

| Angriff | −20 dB | −26 dB | −32 dB | −38 dB |
|---|---|---|---|---|
| ohne | 0 (40,5) | 0 (22,3) | 0 (10,6) | 0 (4,4) |
| MP3 128 kbit/s | 0 (40,2) | 0 (22,2) | 0 (10,8) | 0 (4,3) |
| MP3 64 kbit/s | 0 (38,5) | 0 (20,6) | 0 (9,9) | 0 (3,5) |
| AAC 128 kbit/s | 0 (39,3) | 0 (21,6) | 0 (10,1) | 0 (4,2) |
| AAC 64 kbit/s | 0 (34,9) | 0 (20,6) | 0 (9,9) | 0 (3,9) |
| Pegel −6 dB | 0 (40,5) | 0 (22,3) | 0 (10,6) | 0 (4,4) |
| Pegel +6 dB mit Clipping | 0 (40,7) | 0 (22,4) | 0 (10,7) | 0 (4,4) |
| MP3 128 kbit/s und −6 dB | 0 (39,8) | 0 (22,2) | 0 (10,7) | 0 (4,3) |
| Resampling über 44,1 kHz | 0 (40,5) | 0 (22,3) | 0 (10,6) | 0 (4,4) |
| Ausschnitt ab 0,5 s | 0,50 (0,1) | 0,50 (0,1) | 0,50 (0,0) | 0,47 (0,0) |

Befund:

- Gegen MP3 und AAC bis 64 kbit/s, Pegeländerung, Clipping und Resampling ist das Verfahren messbar robust. Alle 32 Bit sind auf allen Stufen fehlerfrei.
- Ab −32 dB bleibt das schwächste Bit 10 Standardabweichungen über der Rauschschwelle. Das ist der Bereich, in dem eine Erkennung belastbar ist.
- Bei −38 dB schrumpft der Abstand auf 3,5 bis 4,4. Der größte Fehlalarm-Wert ohne Wasserzeichen liegt bei 2,5; das ist zu knapp für eine verlässliche Aussage.
- Ein Ausschnitt, der nicht am Rahmenanfang beginnt, zerstört die Erkennung vollständig (BER 0,5 heißt Zufall). Der Detektor hat keine Synchronisation über den Suchbereich hinaus.

## 4. Was die Messung nicht zeigt

- Hörbarkeit: Gemessen ist nur der SWR. Ein bandbegrenztes Rauschen 32 dB unter dem lokalen Pegel kann in leisen Passagen, Ausklängen und bei tonalen Flächen als Rauschen hörbar sein. Ohne psychoakustische Formung und ohne Hörtest (ABX, MUSHRA oder PEAQ) ist keine Aussage möglich.
- DJ-typische Verarbeitung: Tempoänderung (Time-Stretch), Pitch, Mischen mit einem zweiten Track, Filterfahrten und EQ sind nicht geprüft. Für eine DJ-Anwendung sind sie der Normalfall.
- Synchronisation: Ausschnitte, Schnitte und Mixe brauchen eine wiederholte Synchronisationsfolge und eine Suche über die ganze Datei.
- Gezielte Entfernung: Gegen Angriffe, die das Verfahren kennen, ist ein offen dokumentiertes Spread-Spectrum-Wasserzeichen nicht sicher.
- Prüfbarkeit durch Dritte: Ein eigenes Verfahren erkennt nur der eigene Detektor. Art. 50 Abs. 2 zielt auf Kennzeichnungen, die auch andere auslesen können. Dafür braucht es ein veröffentlichtes Verfahren oder einen offenen Detektor.

## 5. Entscheidung

Das Audio-Wasserzeichen wird mit Phase 50 nicht in die App eingebaut.

Begründung:

- Die Robustheit gegen MP3, AAC, Pegel und Resampling ist belegt. Die Bedingung "nur bei messbarer Robustheit" ist damit für diese Angriffe erfüllt.
- Sie reicht aber nicht aus. Für Exporte, die auf Clubanlagen laufen, ist eine Klangverschlechterung nicht vertretbar, und die Hörbarkeit ist nicht belegt.
- Gegen Ausschnitte versagt das Verfahren nachweislich, und DJ-typische Verarbeitung ist nicht geprüft.
- Die Kennzeichnung bleibt deshalb bei Metadaten in allen Exportformaten, der sichtbaren Einblendung im Video und dem Herkunftsnachweis in Datenblatt und Manifest.

Wiedervorlage, wenn alle drei Punkte erfüllt sind:

1. Psychoakustisch geformte Einbettung (Maskierungsschwelle pro Band) mit einem dokumentierten Hörtest ohne signifikante Unterscheidbarkeit.
2. Wiederholte Synchronisation; Erkennung in beliebigen Ausschnitten ab 10 s, nach Time-Stretch um ±8 % und nach Mischen mit einem zweiten Track bei −6 dB.
3. Ein von Dritten nutzbarer Detektor: veröffentlicht oder nach einem anerkannten Standard.

Bis dahin gilt `tools/watermark-eval.cjs` als Ausgangspunkt. Neue Verfahren werden im selben Skript gegen dieselben Angriffe gemessen.

## 6. Reproduktion

```
cd demos/beat-architekt
node tools/watermark-eval.cjs          # Tabelle, etwa 40 s
node tools/watermark-eval.cjs --json   # Rohdaten
```
