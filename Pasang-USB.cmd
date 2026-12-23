@echo off
setlocal
cd /d "%~dp0"
echo LPG Guard 2.4 - DOIT ESP32 DEVKIT V1 - uji meja tanpa LPG
echo Deploy backend dan dashboard 2.4 terlebih dahulu. Tutup Serial Monitor.
where node >nul 2>&1 || (echo Perlu Node.js 22.13 atau lebih baru. & goto akhir)
set "CLI=arduino-cli"
where arduino-cli >nul 2>&1 || set "CLI=%ProgramFiles%\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
if not exist "%CLI%" if exist "%LocalAppData%\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe" set "CLI=%LocalAppData%\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
"%CLI%" version || goto akhir
"%CLI%" core list | findstr /C:"esp32:esp32" | findstr /C:"3.3.7" >nul
if errorlevel 1 (
 echo Pasang esp32 by Espressif Systems versi 3.3.7 di Boards Manager.
 goto akhir
)
"%CLI%" board list
set /p "PORT=Masukkan port ESP32 yang benar, misalnya COM6: "
powershell -NoProfile -Command "if ($env:PORT -notmatch '^COM[0-9]+$' -or $env:PORT -notin [System.IO.Ports.SerialPort]::GetPortNames()) {exit 1}" || goto akhir
node tools/release.mjs init 2400 || goto akhir
"%CLI%" compile --fqbn esp32:esp32:esp32doit-devkit-v1 --output-dir out firmware/deteksi_gas_web || goto akhir
node tools/release.mjs sign 2400 out/deteksi_gas_web.ino.bin || goto akhir
echo Proses akan menulis firmware pada %PORT%. Pastikan board benar dan tanpa LPG.
choice /C YN /M "Upload sekarang"
if errorlevel 2 goto akhir
"%CLI%" upload --fqbn esp32:esp32:esp32doit-devkit-v1 --port "%PORT%" --input-dir out firmware/deteksi_gas_web || goto akhir
echo Upload selesai. Periksa dashboard, firmware 2.4.0, Iq jongkok, margin +150.
echo Untuk sandi akses setup, kirim ? lewat Serial Monitor 115200 setelah boot.
:akhir
pause
