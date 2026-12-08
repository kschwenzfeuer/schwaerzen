# Schwärzen

App für Mac und Windows zum sicheren Schwärzen von PDFs und Bildern – komplett offline.

**Installieren:** neueste Version (DMG für Mac, Setup-EXE für Windows) unter [Releases](../../releases) herunterladen, Anleitung siehe [INSTALLATION.md](INSTALLATION.md).

## Selbst bauen (macOS)
Voraussetzung: Node.js 22.12 oder neuer (der Build in GitHub Actions nutzt Node 24).
```bash
npm ci --ignore-scripts   # installiert genau die Stände aus package-lock.json, ohne Install-Skripte
npm start                 # zum Ausprobieren; lädt beim ersten Start das Electron-Binary
npm run dist              # baut dist/Schwaerzen-<version>.dmg
```

## Neue Version veröffentlichen
Version mit `npm version <x.y.z> --no-git-tag-version` erhöhen (ändert `package.json` und `package-lock.json`) und auf `main` pushen. GitHub setzt den Tag (z. B. `v1.1.1`) dann selbst.
GitHub Actions baut DMG (Mac) und Setup-EXE (Windows) und hängt beide an das Release.

Abhängigkeiten hält Dependabot aktuell (`.github/dependabot.yml`): einmal pro Woche ein PR für Electron und electron-builder (gemeinsam, auch Major-Versionen) bzw. für die GitHub Actions (ohne Major-Versionen), jeweils frühestens 7 Tage nach Erscheinen einer Version. Jeder dieser PRs wird gebaut und die gepackte App im Selbsttest geprüft – nur mit Leserechten, ohne Release. Ein Mensch prüft und merged ihn (bei npm-PRs vorher das Lockfile nach der 7-Tage-Regel nachziehen, siehe [CLAUDE.md](CLAUDE.md)); ein Release entsteht erst mit dem nächsten Versions-Bump.

## Aufbau
- `app/index.html` – Oberfläche (HTML, CSS) mit Content-Security-Policy: Skripte nur aus den eigenen Dateien, kein Inline-Skript
- `app/app.js` – die App (Erkennung, Export, Vorschau)
- `app/shim.js` – lokale Schnittstellen für Speichern, Menü und Systemwerkzeuge (`desktop.tools`)
- `app/vendor/` – pdf.js 3.11.174 und jsPDF 2.5.1 (mitgeliefert, kein CDN)
- `main.js`, `preload.js` – Electron-Fenster (Oberfläche in der Chromium-Sandbox, ohne Datei- und Prozesszugriff, ohne neue Fenster und Navigation), Speichern-Dialog, Menü, Netzwerksperre (nur die eigenen Dateien unter `app/`), keine Berechtigungen für Webinhalte, IPC nur von der App-Seite; `preload.js` reicht Texterkennung, Namenserkennung und HEIC per IPC an den Main-Prozess weiter
- `main-guards.js` – Prüfungen für `main.js`: welche Anfragen durchgehen, welches Menü die Seite bauen darf, welcher Dateiname beim Speichern vorgeschlagen wird; Tests: `npm test`
- `native-tools.js` – die Systemwerkzeuge im Main-Prozess: `osascript` (Vision/NaturalLanguage) und `sips` auf dem Mac bzw. `powershell.exe` (Windows.Media.Ocr) unter Windows, mit Eingabeprüfung und eigenem Temp-Verzeichnis je Aufruf; Tests: `npm test`
- `selftest.js` – Selbsttest der gepackten App (`--selftest=<ergebnisdatei>`, läuft im Build auf Mac und Windows)
- `scripts/ocr-mac.js` – Mac-Helper für Texterkennung und Namenserkennung (im Build unter `helpers/`)
- `scripts/ocr-windows.ps1` – Windows-Texterkennung (im Build unter `helpers/`), Test: `scripts/test-ocr-windows.ps1`
