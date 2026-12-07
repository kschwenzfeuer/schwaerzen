# Selbsttest für die Windows-Texterkennung (läuft im GitHub-Build auf Windows).
# Das Test-PNG trägt nicht das Präfix der Temp-Verzeichnisse der App und wird immer gelöscht: Der Selbsttest der
# gepackten App läuft später im selben Job und meldet übrig gebliebene Verzeichnisse der App im selben Temp-Ordner.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$png = Join-Path $env:TEMP 'ocr-windows-test.png'
try {
  $bmp = New-Object System.Drawing.Bitmap 1400, 360
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::White)
  $f = New-Object System.Drawing.Font 'Arial', 34
  $g.DrawString('Sehr geehrte Frau Petra Mueller,', $f, [System.Drawing.Brushes]::Black, 40, 40)
  $g.DrawString('Ihre Kundennummer 4471-208-93.', $f, [System.Drawing.Brushes]::Black, 40, 140)
  $g.DrawString('Thomas Krueger, Stadtwerke Koeln GmbH', $f, [System.Drawing.Brushes]::Black, 40, 240)
  $bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
  $out = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'ocr-windows.ps1') ocr $png
} finally {
  Remove-Item -LiteralPath $png -ErrorAction SilentlyContinue
}
Write-Host $out
$j = $out | ConvertFrom-Json
if ($j.error) { Write-Host "Hinweis: $($j.error)"; if ($j.error -like '*Keine Windows-Texterkennung*') { exit 0 } else { exit 1 } }
if (@($j.lines).Count -lt 3) { throw "Erwartet 3 Zeilen, erkannt: $(@($j.lines).Count)" }
if (-not (@($j.lines) | Where-Object { $_.t -like '*Petra*' })) { throw 'Petra nicht erkannt' }
$w = @($j.lines)[0].w
if (@($w).Count -lt 2 -or @($w)[0].Count -ne 6) { throw 'Wortkästen fehlen' }
Write-Host 'Windows-Texterkennung OK'
