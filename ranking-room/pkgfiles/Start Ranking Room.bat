@echo off
chcp 65001 >nul
title BCD Official Ranking Room - keep this window open while people vote
cd /d "%~dp0"
if not exist "%~dp0python\python.exe" (
  echo The python folder is missing. Please extract the whole BCD_Ranking_Room.zip again.
  pause
  exit /b 1
)
set PYTHONNOUSERSITE=1
set PYTHONUTF8=1
set PYTHONPATH=
set PYTHONHOME=
echo.
echo   Starting BCD Official Ranking Room...
echo.
"%~dp0python\python.exe" -s "%~dp0app\main.py"
if errorlevel 1 (
  echo.
  echo The Ranking Room stopped with an error. The details are in the logs folder.
  pause
)
