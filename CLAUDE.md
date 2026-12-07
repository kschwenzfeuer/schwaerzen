# Schwärzen – Hinweise für die Entwicklung

App zum Schwärzen von PDFs und Bildern für Mac und Windows (Electron). Alles läuft lokal, die App stellt keine Internetverbindung her – das muss so bleiben (Kanzleien, § 203 StGB).

## Aufbau
- `app/index.html` – die komplette App in einer Datei: Oberfläche (CSS), Erkennungsmuster (`RE`, `PRESETS`), Zeichen-/Positionsmodell (`buildChars`, `rangeBoxes`), Export (`exportDoc`), Vorschau mit Prüfungen (`preview`), macOS/Windows-Werkzeuge (`HELPER`, `PS_HELPER`, `macRun`, `ocrDoc`, `ensureNer`).
- `app/shim.js` – stellt `window.claude.use("desktop" | "downloads")` lokal bereit (die App stammt aus einem Claude-Artifact und nutzt diese Schnittstellen).
- `preload.js` – Brücke zu Node: Temp-Dateien, Start von `osascript`/`sips` (Mac) bzw. `powershell.exe` (Windows). Nur diese Programme sind erlaubt.
- `main.js` – Fenster, Speichern-Dialog, Menü; blockiert alle Netzwerkzugriffe.
- `app/vendor/` – pdf.js 3.11.174 und jsPDF 2.5.1, mitgeliefert (kein CDN).
- `scripts/ocr-windows.ps1` – Windows-Texterkennung; ist base64-kodiert als `PS_HELPER` in `app/index.html` eingebettet. Nach Änderungen neu einbetten.
- Der Mac-Helper (JXA für Vision/NaturalLanguage) ist base64-kodiert als `HELPER` in `app/index.html`. JXA-Fallstricke: keine `Ref()`-Out-Parameter für Objekte (Absturz), NSUInteger kommen als Strings (`Number()`), PNGs mit Alphakanal vor Vision auf Weiß legen.

## Grundsätze
- Beim Speichern wird jede Seite gerastert und die Balken werden eingebrannt; das Ergebnis enthält keinen Text, keine Annotationen, keine Metadaten. Diese Eigenschaft nie aufweichen; die Prüfungen in `preview()` müssen echt bleiben.
- Seitentext liegt in `page.chars` (Zeilen mit `\n` getrennt) mit einer Box pro Zeichen in `page.cb` (`[x,y,w,h,zeilenId]`, normiert 0–1).

## Entwickeln
```bash
npm ci                  # genau die Stände aus package-lock.json
npm start               # App starten
npm run dist            # Mac: dist/Schwaerzen-<version>.dmg (nur auf macOS)
npm run dist:win        # Windows-Installer (nur auf Windows)
```
- Lokal `npm ci` ohne `--ignore-scripts`: `electron` lädt in seinem `postinstall` das Binary, das `npm start` braucht. Die CI installiert mit `npm ci --ignore-scripts`; electron-builder lädt Electron beim Bauen selbst.
- Abhängigkeiten ändern: `package.json` anpassen, dann `npm install --package-lock-only --ignore-scripts` und `package-lock.json` mit einchecken – sonst scheitert `npm ci` im Build. `scripts/test-lockfile.js` prüft im Build, dass jedes Paket aus `https://registry.npmjs.org/` kommt, einen sha512-Hash hat und Install-Skripte nur bei bewerteten Paketen (`INSTALL_SCRIPTS_OK`) vorkommen.

## Veröffentlichen
Version mit `npm version <x.y.z> --no-git-tag-version` erhöhen (ändert `package.json` und `package-lock.json`) und auf `main` pushen. GitHub Actions baut DMG und Windows-Setup und legt das Release `v<version>` an (siehe `.github/workflows/release.yml`).
