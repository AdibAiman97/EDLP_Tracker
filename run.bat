@echo off
REM EDLP & Mailer Tracker - start the website, then open http://127.0.0.1:8001
REM Keep this window open while you use the tracker. Close it to stop the site.
cd /d "%~dp0"
set PY=python
%PY% -c "import fastapi, uvicorn, openpyxl, multipart, PIL" 2>nul || (
  echo Installing required packages...
  %PY% -m pip install -r requirements.txt
)
%PY% seed.py
start "" http://127.0.0.1:8001
%PY% -m uvicorn app:app --host 127.0.0.1 --port 8001
