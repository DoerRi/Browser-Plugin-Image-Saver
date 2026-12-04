# Registriert den Native-Messaging-Helper für Firefox (Windows).
#   powershell -ExecutionPolicy Bypass -File install.ps1
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'

$name = 'image_saver_host'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$key  = "HKCU:\Software\Mozilla\NativeMessagingHosts\$name"
$manifestFile = Join-Path $here "$name.json"
$launcher     = Join-Path $here "$name.bat"

if ($Uninstall) {
    Remove-Item -Path $key -ErrorAction SilentlyContinue
    Remove-Item -Path $manifestFile, $launcher -ErrorAction SilentlyContinue
    Write-Host 'Entfernt.'
    exit 0
}

# Python 3 finden: bevorzugt der "py"-Launcher, sonst "python"
$python = $null
if (Get-Command py -ErrorAction SilentlyContinue) {
    $v = & py -3 -c 'import sys; print(sys.version_info[0])' 2>$null
    if ($v -eq '3') { $python = 'py -3' }
}
if (-not $python -and (Get-Command python -ErrorAction SilentlyContinue)) {
    $v = & python -c 'import sys; print(sys.version_info[0])' 2>$null
    if ($v -eq '3') { $python = 'python' }
}
if (-not $python) {
    Write-Error 'Python 3 wurde nicht gefunden. Bitte von https://www.python.org/downloads/ installieren (Haken bei "Add python.exe to PATH" setzen) und das Skript erneut ausführen.'
}

# Firefox startet Hosts über eine .bat-Datei, die Python mit dem Helper aufruft
$script = Join-Path $here 'image_saver_host.py'
Set-Content -Path $launcher -Encoding ASCII -Value "@echo off`r`n$python `"$script`"`r`n"

# Add-on-ID aus der manifest.json lesen
$extId = (Get-Content (Join-Path $here '..\manifest.json') -Raw | ConvertFrom-Json).browser_specific_settings.gecko.id

$manifest = [ordered]@{
    name               = $name
    description        = 'Image Saver: schreibt Seiten und Bilder in einen beliebigen Ordner'
    path               = $launcher
    type               = 'stdio'
    allowed_extensions = [string[]]@($extId)
} | ConvertTo-Json
[System.IO.File]::WriteAllText($manifestFile, $manifest, (New-Object System.Text.UTF8Encoding $false))

# Registry-Eintrag: Standardwert = Pfad zur Manifest-Datei
New-Item -Path $key -Value $manifestFile -Force | Out-Null

Write-Host "Installiert: $manifestFile"
Write-Host "Python:      $python"
Write-Host 'Firefox einmal neu starten. Prüfen: Add-on-Einstellungen -> Zielordner eintragen -> "Prüfen".'
