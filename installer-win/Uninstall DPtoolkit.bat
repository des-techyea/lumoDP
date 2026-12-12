@echo off
setlocal enableextensions
title {{PRODUCT_NAME}} - Uninstaller
set "BUNDLE={{BUNDLE_ID}}"
set "DEST=%APPDATA%\Adobe\CEP\extensions\%BUNDLE%"
set "DATA=%USERPROFILE%\.{{DATA_FOLDER_LC}}"

echo.
echo   {{PRODUCT_NAME}} - Uninstaller
echo.

if exist "%DEST%" (
  rmdir /s /q "%DEST%"
  echo   The panel was removed.
) else (
  echo   The panel was not installed.
)

echo.
set "keep="
set /p keep=Also delete your presets and settings? Type y to delete, or press Enter to keep:
if /i "%keep%"=="y" (
  if exist "%DATA%" rmdir /s /q "%DATA%"
  echo   Your {{PRODUCT_NAME}} data was deleted.
) else (
  echo   Your presets and settings were kept.
)

echo.
pause
endlocal
