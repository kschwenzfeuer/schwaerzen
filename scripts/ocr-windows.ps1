# Schwaerzen - Windows-Texterkennung (Windows.Media.Ocr), komplett offline.
# Aufruf: powershell.exe -NoProfile -ExecutionPolicy Bypass -File ocr-windows.ps1 ocr <bild.png>
# Ausgabe: {"lines":[{"t":"Zeilentext","w":[[start,ende,x,y,w,h],...],"b":[x,y,w,h]}]}  (normiert 0-1, Ursprung oben links)
param([string]$cmd, [string]$path)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Out-Json($o) { [Console]::Out.Write((ConvertTo-Json -InputObject $o -Depth 6 -Compress)) }
try {
  if ($cmd -ne 'ocr') { Out-Json @{ error = 'nur ocr wird unter Windows unterstuetzt' }; exit 0 }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
  $full = [IO.Path]::GetFullPath($path)
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $eng = $null
  try { $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('de-DE')) } catch {}
  if (-not $eng) { $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
  if (-not $eng) { Out-Json @{ error = 'Keine Windows-Texterkennung installiert (Einstellungen > Zeit und Sprache > Sprache > Deutsch > Optionale Features: Texterkennung)' }; exit 0 }
  $res = Await ($eng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  $W = [double]$dec.PixelWidth; $H = [double]$dec.PixelHeight
  $lines = New-Object System.Collections.ArrayList
  foreach ($l in $res.Lines) {
    $text = ''; $words = New-Object System.Collections.ArrayList
    $x0 = 1e9; $y0 = 1e9; $x1 = -1e9; $y1 = -1e9
    foreach ($wd in $l.Words) {
      if ($text.Length -gt 0) { $text += ' ' }
      $start = $text.Length; $text += $wd.Text
      $r = $wd.BoundingRect
      [void]$words.Add(@($start, $text.Length, ($r.X / $W), ($r.Y / $H), ($r.Width / $W), ($r.Height / $H)))
      $x0 = [Math]::Min($x0, $r.X); $y0 = [Math]::Min($y0, $r.Y); $x1 = [Math]::Max($x1, $r.X + $r.Width); $y1 = [Math]::Max($y1, $r.Y + $r.Height)
    }
    if ($words.Count -eq 0) { continue }
    [void]$lines.Add(@{ t = $text; w = @($words.ToArray()); b = @(($x0 / $W), ($y0 / $H), (($x1 - $x0) / $W), (($y1 - $y0) / $H)) })
  }
  Out-Json @{ lines = @($lines.ToArray()) }
} catch {
  Out-Json @{ error = [string]$_.Exception.Message }
}
