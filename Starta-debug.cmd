@echo off
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
echo Startar SID Demo Composer...
"node_modules\electron\dist\electron.exe" . --enable-logging > start-log.txt 2>&1
echo Avslutad med kod %ERRORLEVEL% >> start-log.txt
type start-log.txt
pause
