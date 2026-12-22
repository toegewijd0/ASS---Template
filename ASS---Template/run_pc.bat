@echo off
title ASS EQ Studio (Local PC)
echo ============================================
echo   ASS EQ Studio - Node.js + FFmpeg Launcher
echo ============================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Please install Node.js 20+ from https://nodejs.org
  pause
  exit /b 1
)
where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [NOTE] FFmpeg was not found in PATH. Audio files still work; install FFmpeg for video -c:a copy extraction.
  echo        Windows: winget install Gyan.FFmpeg
  echo.
)
if not exist "node_modules" (
  echo Installing dependencies ^(first run only^)...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)
echo Starting ASS EQ Studio at http://localhost:3000 ...
start "" "http://localhost:3000"
call npm run dev
pause
