@echo off
setlocal
cd /d "%~dp0backend"
echo LPG Guard - SIMULASI lokal
echo Buka http://127.0.0.1:8787 sesudah server siap. Tekan Ctrl+C untuk berhenti.
node src/server.js --demo
if errorlevel 1 pause
