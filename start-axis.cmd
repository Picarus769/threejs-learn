@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.14 or newer before starting AXIS.
  pause
  exit /b 1
)
if not exist "node_modules\.bin\tsx.cmd" (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Open the local URL printed below. Use Ctrl+C to stop.
call npm run dev
if errorlevel 1 pause
