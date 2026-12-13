# Menyiapkan Flutter dan dependensi backend. Tidak ada akses board atau flash.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
function Assert-LpgExit([string] $Tahap) {
    if ($LASTEXITCODE -ne 0) { throw "Gagal pada tahap $Tahap" }
}
if (!(Get-Command flutter -ErrorAction SilentlyContinue) -and
    (Test-Path -LiteralPath 'C:\workspace\flutter\bin\flutter.bat')) {
    $env:PATH = 'C:\workspace\flutter\bin;' + $env:PATH
    if (Test-Path -LiteralPath 'C:\workspace\lpg-pub') { $env:PUB_CACHE = 'C:\workspace\lpg-pub' }
}
Get-Command flutter, node, npm.cmd -ErrorAction Stop | Select-Object Name,Source
Push-Location (Join-Path $root 'backend')
try {
    if (Test-Path -LiteralPath 'package-lock.json') { npm.cmd ci }
    else { npm.cmd install }
    Assert-LpgExit 'dependensi npm'
    npm.cmd test
    Assert-LpgExit 'tes API'
} finally { Pop-Location }
Push-Location (Join-Path $root 'dashboard')
try {
    if (Test-Path -LiteralPath 'pubspec.lock') { flutter pub get --enforce-lockfile }
    else { flutter pub get }
    Assert-LpgExit 'dependensi Flutter'
    flutter analyze
    Assert-LpgExit 'analisis Flutter'
    flutter test
    Assert-LpgExit 'tes Flutter'
    $options = @('build', 'web', '--release')
    $help = flutter build web -h -v | Out-String
    if ($help -match 'web-resources-cdn') { $options += '--no-web-resources-cdn' }
    if ($help -match 'pwa-strategy') { $options += '--pwa-strategy=none' }
    flutter @options
    Assert-LpgExit 'build web'
    if (!(Test-Path -LiteralPath 'build/web/main.dart.js')) { throw 'Bundle web tidak ditemukan' }
} finally { Pop-Location }
Write-Host 'Build siap. Jalankan npm.cmd start dari backend.'
