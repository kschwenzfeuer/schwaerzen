# Schwärzen

Mac-App zum sicheren Schwärzen von PDFs und Bildern – komplett offline.

**Installieren:** neueste DMG unter [Releases](../../releases) herunterladen, Anleitung siehe [INSTALLATION.md](INSTALLATION.md).

## Selbst bauen (macOS)
```bash
npm install
npm start        # zum Ausprobieren
npm run dist     # baut dist/Schwaerzen-<version>.dmg
```

## Neue Version veröffentlichen
Version in `package.json` erhöhen, dann einen Tag pushen, z. B. `git tag v1.0.1 && git push --tags`.
GitHub Actions baut die DMG auf einem Mac und hängt sie an das Release.

## Aufbau
- `app/index.html` – die komplette App (Oberfläche, Erkennung, Export)
- `app/shim.js` – lokale Schnittstellen für Speichern, Dateien und macOS-Werkzeuge
- `app/vendor/` – pdf.js 3.11.174 und jsPDF 2.5.1 (mitgeliefert, kein CDN)
- `main.js`, `preload.js` – Electron-Fenster, Speichern-Dialog, Aufruf von `osascript` (Vision/NaturalLanguage) und `sips`
