@echo off
setlocal enableextensions
title {{PRODUCT_NAME}} {{VERSION}} - Installer
cd /d "%~dp0"

set "BUNDLE={{BUNDLE_ID}}"
set "SRC=%~dp0%BUNDLE%"
set "EXT=%APPDATA%\Adobe\CEP\extensions"
set "DEST=%EXT%\%BUNDLE%"
set "DATA=%USERPROFILE%\.{{DATA_FOLDER_LC}}"

echo.
echo   {{PRODUCT_NAME}} {{VERSION}} - Installer
echo.

if not exist "%SRC%\CSXS\manifest.xml" (
  echo The folder "%BUNDLE%" must sit next to this installer.
  echo Please unzip the WHOLE download first, then run this again.
  goto end
)

:checkae
tasklist /fi "imagename eq AfterFX.exe" 2>nul | find /i "AfterFX.exe" >nul
if errorlevel 1 goto notrunning
echo After Effects is running. Please save your work and quit After Effects.
set "ans="
set /p ans=Press Enter when After Effects is closed (or type q then Enter to cancel):
if /i "%ans%"=="q" goto cancel
goto checkae

:notrunning
if not exist "%EXT%" mkdir "%EXT%"
if not exist "%DATA%\backups" mkdir "%DATA%\backups"

if exist "%DEST%" (
  robocopy "%DEST%" "%DATA%\backups\extension-before-install" /E /NFL /NDL /NJH /NJS /NP >nul
  rmdir /s /q "%DEST%"
  echo   Previous version backed up to your {{PRODUCT_NAME}} data folder.
)

robocopy "%SRC%" "%DEST%" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo Copying failed. Please try again.
  goto end
)
echo   Installed to: %DEST%

rem Allow this unsigned panel to load (CEP PlayerDebugMode, current user only, no admin needed).
for %%v in (10 11 12 13 14 15 16) do reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
echo   After Effects is allowed to load the panel.

echo.
echo   Done!
echo   Open After Effects, then choose  Window ^> Extensions ^> {{PRODUCT_NAME}}.
echo   Future updates install from inside the panel - you won't need this installer again.
goto end

:cancel
echo Cancelled - nothing was changed.

:end
echo.
pause
endlocal
