@echo off
setlocal
pushd "%~dp0" || goto :failed
set "PYTHON=.venv\Scripts\python.exe"
if not exist "%PYTHON%" goto :missing
"%PYTHON%" --version >nul 2>nul || goto :broken
"%PYTHON%" -c "import fastapi, uvicorn" >nul 2>nul
if not errorlevel 1 goto :start
echo Installing Web dependencies...
"%PYTHON%" -m pip install -r requirements.txt || goto :failed

:start
echo AGV Web demo: http://127.0.0.1:8000/
"%PYTHON%" web_server.py || goto :failed
popd
exit /b 0

:missing
echo Python environment .venv was not found. See README.md for setup.
goto :failed

:broken
echo Python in .venv could not start. Recreate the environment using README.md.

:failed
echo Web demo could not start. See the message above.
pause
exit /b 1
