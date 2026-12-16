@echo off
REM EDLP & Mailer Tracker for the whole office network:
REM colleagues on the same Wi-Fi / LAN open http://<this PC's IP>:8001 (the IP is shown below).
REM Windows may ask once to allow Python through the firewall: choose "Private networks".
cd /d "%~dp0"
set PY=python
%PY% -c "import fastapi, uvicorn, openpyxl, multipart, PIL" 2>nul || %PY% -m pip install -r requirements.txt
%PY% seed.py
echo.
echo Colleagues open one of these addresses:
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do echo    http://%%a:8001
echo.
start "" http://127.0.0.1:8001
%PY% -m uvicorn app:app --host 0.0.0.0 --port 8001
