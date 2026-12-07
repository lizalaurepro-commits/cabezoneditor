@echo off
title Football Heads (Cabezones) - Servidor Online P2P
cd /d "%~dp0"
echo Iniciando servidor HTTP + WebSocket Signaling en puerto 8765...
echo Abri en el navegador: http://localhost:8765/index.html
python server.py --port 8765
pause
