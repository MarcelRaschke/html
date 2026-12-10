# Drittkomponenten (Phase 46)

## lamejs 1.2.1 (`lame.min.js`)

MP3-Encoder, JavaScript-Portierung von LAME. Wird erst beim ersten MP3-Export geladen,
per Subresource Integrity geprueft (`LAMEJS_SRI` in `index.html`).

- Lizenz: LGPL-3.0 (Paketdeklaration `"license": "LGPL-3.0"`). Vollstaendige Texte in
  diesem Verzeichnis: `LGPL-3.0.txt` und `GPL-3.0.txt`. `LICENSE-lamejs.txt` ist die
  unveraenderte Upstream-LICENSE (Nutzungshinweis des LAME-Projekts).
- Quelle des Builds: npm-Paket `lamejs@1.2.1`,
  https://registry.npmjs.org/lamejs/-/lamejs-1.2.1.tgz
  (dist.integrity `sha512-s7bxvjvYthw6oPLCm5pFxvA84wUROODB8jEO2+CE1adhKgrIvVOlmMgY8zyugxGrvRaDHNJanOiS21/emty6dQ==`),
  Datei `package/lame.min.js` unveraendert;
  Upstream-Commit: `260ecf8a2cf15b97e65442986c5c9149b0be7764` (gitHead des Pakets).
- Quelltext: https://github.com/zhuker/lamejs (Verzeichnis `src/`), LAME: https://lame.sourceforge.io/
- SHA-256 von `lame.min.js`: `15d285e2587b3bdbfd18a68de6ce07cc074f7480a82c3815da2dc1c348ec6df4`

Die Datei ist eine eigenstaendige, austauschbare Bibliothek: sie kann durch eine eigene Fassung
ersetzt werden; danach `LAMEJS_SRI` in `index.html` anpassen (Spec 19 prueft den Abgleich).
