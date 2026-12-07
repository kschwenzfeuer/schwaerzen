# Schwärzen – Hinweise für die Entwicklung

App zum Schwärzen von PDFs und Bildern für Mac und Windows (Electron). Alles läuft lokal, die App stellt keine Internetverbindung her – das muss so bleiben (Kanzleien, § 203 StGB).

## Aufbau
- `app/index.html` – die komplette App in einer Datei: Oberfläche (CSS), Erkennungsmuster (`RE`, `PRESETS`), Zeichen-/Positionsmodell (`buildChars`, `rangeBoxes`), Export (`exportDoc`), Vorschau mit Prüfungen (`preview`), Systemwerkzeuge über `DK.tools` (`pngBytes`, `ocrDoc`, `ensureNer`, `heicToJpeg`, `selfTest`). Kein Datei- und Prozesszugriff; läuft nicht mehr als Claude-Artifact.
- `app/shim.js` – stellt `window.claude.use("desktop" | "downloads")` lokal bereit (die App stammt aus einem Claude-Artifact und nutzt diese Schnittstellen); `desktop.tools` = `{ ocr, ner, heicToJpeg }` über `window.__native`, `{ error }` aus dem Main-Prozess wird zur Exception mit der Meldung.
- `preload.js` – Brücke zum Main-Prozess, läuft in der Chromium-Sandbox und lädt nur `electron`: `window.__native` = `platform`, `ocr`, `ner`, `heicToJpeg`, `save`, `menu`, `onMenu`; die Werkzeuge per `ipcRenderer.invoke('tools:ocr' | 'tools:ner' | 'tools:heic')`.
- `main.js` – Fenster (`sandbox: true`, `app.enableSandbox()` vor `whenReady`), Speichern-Dialog, Menü; blockiert alle Netzwerkzugriffe. IPC `tools:ocr`, `tools:ner`, `tools:heic` → `native-tools.js`, nur für den Hauptframe des App-Fensters mit `app/index.html` (`isAppFrame`, Pfadvergleich statt URL-String).
- `native-tools.js` – Texterkennung, Namenserkennung und HEIC → JPEG im Main-Prozess (ohne `electron`, testbar mit `node --test`): nimmt nur Bytes/Text, prüft sie (PNG ≤ 64 MB, Text ≤ 2 MB nur Mac, HEIC ≤ 100 MB nur Mac), eigenes `schwaerzen-*`-Temp-Verzeichnis je Aufruf, feste Programme und Argumente ohne Shell, 120 s Timeout, höchstens 2 parallel; `sweep()` beim Start, `dispose()` beim Beenden.
- `app/vendor/` – pdf.js 3.11.174 und jsPDF 2.5.1, mitgeliefert (kein CDN).
- `scripts/ocr-windows.ps1` – Windows-Texterkennung.
- `scripts/ocr-mac.js` – der Mac-Helper (JXA für Vision/NaturalLanguage). Beide Helper liegen im Build unter `Contents/Resources/helpers/` bzw. `resources\helpers\` (`extraResources`) und nur dort (`npm test` prüft, dass `app/index.html` keinen einbettet). JXA-Fallstricke: keine `Ref()`-Out-Parameter für Objekte (Absturz), NSUInteger kommen als Strings (`Number()`), PNGs mit Alphakanal vor Vision auf Weiß legen.

## Grundsätze
- Beim Speichern wird jede Seite gerastert und die Balken werden eingebrannt; das Ergebnis enthält keinen Text, keine Annotationen, keine Metadaten. Diese Eigenschaft nie aufweichen; die Prüfungen in `preview()` müssen echt bleiben.
- Der Renderer läuft in der Sandbox ohne Node: kein Dateizugriff, kein Start von Programmen. Neue Systemfunktionen nur als feste IPC-Kanäle mit Eingabeprüfung im Main-Prozess (wie `native-tools.js`), keine generische Brücke.
- Seitentext liegt in `page.chars` (Zeilen mit `\n` getrennt) mit einer Box pro Zeichen in `page.cb` (`[x,y,w,h,zeilenId]`, normiert 0–1).

## Entwickeln
```bash
npm ci                  # genau die Stände aus package-lock.json
npm start               # App starten
npm run dist            # Mac: dist/Schwaerzen-<version>.dmg (nur auf macOS)
npm run dist:win        # Windows-Installer (nur auf Windows)
npm test                # node --test: test/*.js und scripts/test-*.js
SCHWAERZEN_NATIVE_TESTS=1 npm test   # dazu echte Texterkennung/Namenserkennung/HEIC (Mac) bzw. Texterkennung (Windows)
```
- `npm test` läuft im Build (Jobs `mac` und `windows`, mit `SCHWAERZEN_NATIVE_TESTS=1`) unter Node 20; lokal auch mit Node 22.12+ (`volta run --node 22.12 npm test`). `node --test` ohne Argument, weil Node 22 Argumente als Glob liest. In `test/` nur Testdateien als `.js` (Node 20 führt dort jede `.js` aus), Fixtures ohne `.js`. `scripts/test-release-workflow.js` endet unter Windows sofort als übersprungen.
- Integrationstests (`SCHWAERZEN_NATIVE_TESTS=1`): Windows-OCR gilt bei „Keine Windows-Texterkennung“ als übersprungen. Die Mac-Namenserkennung gilt ohne Treffer nur dann als übersprungen, wenn macOS für Deutsch Schemes meldet (`TokenType`), `NameType` aber nicht (`NLTagger.availableTagSchemesForUnit:language:`, z. B. Runner-VM ohne NaturalLanguage-Assets); meldet es `NameType`, gar keine Schemes oder scheitert die Abfrage, bleibt der Test rot. macOS-Version und Schemes (de, en) stehen immer im Test-Log. Assets nie nachladen (`requestAssetsForLanguage` lädt herunter).
- Lokal `npm ci` ohne `--ignore-scripts`: `electron` lädt in seinem `postinstall` das Binary, das `npm start` braucht. Die CI installiert mit `npm ci --ignore-scripts`; electron-builder lädt Electron beim Bauen selbst.
- Abhängigkeiten ändern: `package.json` anpassen, dann `npm install --package-lock-only --ignore-scripts --before=<heute minus 7 Tage, JJJJ-MM-TT>` und `package-lock.json` mit einchecken – sonst scheitert `npm ci` im Build.
- Wartezeit 7 Tage: Ins Lockfile kommen nur Versionen, die mindestens 7 Tage veröffentlicht sind (`--before`). Eine frisch veröffentlichte Version, die kurz darauf als bösartig zurückgezogen wird, landet so nicht im Lockfile; `--ignore-scripts` schützt davor nicht, weil Build-Pakete beim Bauen laufen. Ganz neu erzeugen nur in einem leeren Verzeichnis mit `package.json` (ohne `node_modules` und altes Lockfile), danach prüfen, dass `electron` und `electron-builder` auf ihren Pins stehen.
- `scripts/test-lockfile.js` prüft im Build, dass die Version im Lockfile der in `package.json` entspricht, jedes Paket aus `https://registry.npmjs.org/` kommt, einen sha512-Hash hat und Install-Skripte nur bei bewerteten Paketen vorkommen (`INSTALL_SCRIPTS_OK`, voller Lockfile-Schlüssel wie `node_modules/electron`).

## Veröffentlichen
Version mit `npm version <x.y.z> --no-git-tag-version` erhöhen (ändert `package.json` und `package-lock.json`) und auf `main` pushen. GitHub Actions baut DMG und Windows-Setup und legt das Release `v<version>` an (siehe `.github/workflows/release.yml`).
- Job `release`: gibt es `v<version>` schon (veröffentlicht), endet er mit „gibt es schon“. „Kein Release“ gilt nur, wenn `gh release view` mit Exit-Code 1 genau `release not found` meldet und die Release-Liste (`gh api --paginate`, mit Drafts) den Tag nicht enthält; jeder andere Fehler bricht ab, bevor eine Attestation entsteht. Sonst `SHA256SUMS`, Build-Attestation mit `actions/attest` (öffentlich im Sigstore-Log: Repo, Commit, Workflow – keine Dokumentdaten), Release als Draft mit DMG, EXE und `SHA256SUMS`, erst danach veröffentlichen (Immutable Releases: Assets sind nach dem Veröffentlichen fest). Ein Draft aus einem abgebrochenen Lauf wird beim nächsten Lauf gelöscht und neu angelegt.
- Nur `release` hat `contents: write`, `id-token`, `attestations` und `artifact-metadata`; die Build-Jobs lesen nur. `node scripts/test-release-workflow.js` simuliert den Draft-Ablauf mit einem gh-Stub und läuft im Build (Job `mac`, vor `npm ci`), also auch in jedem PR aus diesem Repo; nach Änderungen am Workflow vor dem Push auch lokal ausführen. Braucht `ruby`, `bash`, `sha256sum`, `shasum` (auf macOS und dem Runner `macos-26` vorhanden; nichts nachinstallieren). Jeder Schritt, der `gh` aufruft, braucht `env: GH_TOKEN: ${{ github.token }}`.
