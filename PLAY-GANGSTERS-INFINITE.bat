@echo off
title Gangsters Infinite - Game Server
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed. Download LTS from https://nodejs.org and run this again.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo Installing Gangsters Infinite packages for the first time...
    call npm.cmd install
    if %errorlevel% neq 0 (
        echo [ERROR] Package install failed. Check internet connection and try again.
        pause
        exit /b 1
    )
)

echo.
echo Starting Gangsters Infinite at http://localhost:3000 ...
echo Keep this black window open while playing!
echo.
start "" "http://localhost:3000"
call npm.cmd start
pause
