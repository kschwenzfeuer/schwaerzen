# Schwärzen installieren

## Mac
Voraussetzung: macOS 13 (Ventura) oder neuer.
1. **Schwaerzen-….dmg** herunterladen (unten bei „Assets“) und doppelklicken.
2. **Schwaerzen** in den Ordner **Programme** ziehen.
3. Beim **ersten Start** meldet macOS, dass Apple die App nicht prüfen konnte (die App ist nicht über ein kostenpflichtiges Apple-Entwicklerkonto signiert):
   **Systemeinstellungen → Datenschutz & Sicherheit** öffnen, nach unten scrollen, bei der Meldung zu dieser App auf **Trotzdem öffnen** klicken und bestätigen. Nur einmal nötig.

## Windows
1. **Schwaerzen-Setup-….exe** herunterladen und starten.
2. Falls Windows „Der Computer wurde durch Windows geschützt“ meldet: **Weitere Informationen → Trotzdem ausführen**. (Die App ist nicht mit einem kostenpflichtigen Zertifikat signiert.)
3. Schwärzen wird ohne Administratorrechte installiert und erscheint im Startmenü und auf dem Desktop.
4. Für Scans nutzt die App die Texterkennung von Windows. Fehlt sie: **Einstellungen → Zeit und Sprache → Sprache → Deutsch → Optionen → Texterkennung** hinzufügen.

## Download prüfen (optional)
Zusätzlich **SHA256SUMS** von der Release-Seite (dort unter „Assets“) in den Ordner „Downloads“ laden, in dem auch die DMG bzw. EXE liegt; eine ältere SHA256SUMS dort vorher löschen (sonst speichert der Browser die neue unter anderem Namen).
- **Mac**, im Terminal: `cd ~/Downloads && shasum -a 256 -c --ignore-missing SHA256SUMS` – bei der DMG muss **OK** stehen.
- **Windows**, in PowerShell: `Get-FileHash -Algorithm SHA256 <Datei>` – der Hash muss mit der Zeile der Datei in SHA256SUMS übereinstimmen (Groß-/Kleinschreibung egal).
- **Herkunft**, mit der [GitHub CLI](https://cli.github.com) nach `gh auth login`: `gh attestation verify <Datei> -R kschwenzfeuer/schwaerzen` – muss „Verification succeeded!“ melden.

Das zeigt nur, dass die Datei unverändert ist und von GitHub Actions aus diesem Repository gebaut wurde. Eine Herausgeber-Signatur (Apple-Entwickler-ID, Windows-Zertifikat) ersetzt es nicht; die Warnungen beim ersten Start bleiben.

## Was die App macht
- PDFs und Bilder schwärzen: Rechtecke ziehen, Wörter eingeben oder **Automatisch → Alles Persönliche schwärzen**.
- Scans und Fotos werden mit der eingebauten Texterkennung von macOS bzw. Windows gelesen; auf dem Mac zusätzlich Namen mit Apples Spracherkennung.
- Beim Speichern wird jede Seite zu einem Bild; der Text unter den Balken ist danach wirklich weg.
- **Alles bleibt auf dem Rechner.** Die App stellt keine Verbindung ins Internet her.

Die automatische Erkennung ist eine Hilfe, keine Garantie: Vor dem Weitergeben bitte die Vorschau durchsehen.
