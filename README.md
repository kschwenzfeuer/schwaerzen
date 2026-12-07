# Schwärzen

App für Mac und Windows zum sicheren Schwärzen von PDFs und Bildern – komplett offline.

**Installieren:** neueste Version (DMG für Mac, Setup-EXE für Windows) unter [Releases](../../releases) herunterladen, Anleitung siehe [INSTALLATION.md](INSTALLATION.md).

## Selbst bauen (macOS)
```bash
npm ci           # installiert genau die Stände aus package-lock.json
npm start        # zum Ausprobieren
npm run dist     # baut dist/Schwaerzen-<version>.dmg
```

## Neue Version veröffentlichen
Version mit `npm version <x.y.z> --no-git-tag-version` erhöhen (ändert `package.json` und `package-lock.json`) und auf `main` pushen. GitHub setzt den Tag (z. B. `v1.1.1`) dann selbst.
GitHub Actions baut DMG (Mac) und Setup-EXE (Windows) und hängt beide an das Release.

## Aufbau
- `app/index.html` – die komplette App (Oberfläche, Erkennung, Export)
- `app/shim.js` – lokale Schnittstellen für Speichern, Dateien und macOS-Werkzeuge
- `app/vendor/` – pdf.js 3.11.174 und jsPDF 2.5.1 (mitgeliefert, kein CDN)
- `main.js`, `preload.js` – Electron-Fenster, Speichern-Dialog, Aufruf von `osascript` (Vision/NaturalLanguage) und `sips` auf dem Mac bzw. `powershell.exe` (Windows.Media.Ocr) unter Windows
- `native-tools.js` – dieselben Systemwerkzeuge im Main-Prozess, mit Eingabeprüfung und eigenem Temp-Verzeichnis je Aufruf; Tests: `npm test`
- `scripts/ocr-mac.js` – Mac-Helper für Texterkennung und Namenserkennung (im Build unter `helpers/`)
- `scripts/ocr-windows.ps1` – Windows-Texterkennung (auch in `app/index.html` eingebettet), Test: `scripts/test-ocr-windows.ps1`
