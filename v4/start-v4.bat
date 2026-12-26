@echo off
rem Knowledge Space v4 · Phase 1 — local launcher (Node only, no npm deps, no OneNote)
rem Usage: start-v4.bat [--port 48830] [--data <dir>] [--readonly]
setlocal
cd /d "%~dp0"
node server.js %*
if errorlevel 1 pause
