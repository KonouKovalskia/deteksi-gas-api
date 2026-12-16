@echo off
cd /d "%~dp0"
echo Menjalankan LPG Guard mode demo...
start "" http://127.0.0.1:8787
node server.js --demo
pause
