@echo off
rem DPtoolkit update helper (Windows) - swaps the extension shell folder AFTER After Effects quits.
rem It backs up the current shell first and restores it on failure. It never closes After Effects
rem and never touches projects. Sleeps use ping so it works when launched hidden/detached.
rem Usage: dptoolkit-update-helper.cmd <staged-shell-dir> <installed-extension-dir> <backup-dir> <log-file>
setlocal enableextensions
set "STAGED=%~1"
set "DEST=%~2"
set "BACKUP=%~3"
set "LOG=%~4"
for %%F in ("%LOG%") do if not exist "%%~dpF" mkdir "%%~dpF" 2>nul
echo [%DATE% %TIME%] helper started; waiting for After Effects to quit>>"%LOG%"

:waitloop
tasklist /fi "imagename eq AfterFX.exe" 2>nul | find /i "AfterFX.exe" >nul
if errorlevel 1 goto ready
ping -n 4 127.0.0.1 >nul
goto waitloop

:ready
ping -n 3 127.0.0.1 >nul
if not exist "%STAGED%\CSXS\manifest.xml" ( echo [%DATE% %TIME%] staged shell invalid: %STAGED%>>"%LOG%" & goto done )
if not exist "%DEST%" ( echo [%DATE% %TIME%] installed extension not found: %DEST%>>"%LOG%" & goto done )

if exist "%BACKUP%" rmdir /s /q "%BACKUP%" 2>nul
robocopy "%DEST%" "%BACKUP%" /E /NFL /NDL /NJH /NJS /NP >nul

rmdir /s /q "%DEST%" 2>nul
robocopy "%STAGED%" "%DEST%" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto restore

rmdir /s /q "%STAGED%" 2>nul
echo [%DATE% %TIME%] shell updated successfully>>"%LOG%"
goto done

:restore
echo [%DATE% %TIME%] copy failed; restoring previous shell>>"%LOG%"
rmdir /s /q "%DEST%" 2>nul
robocopy "%BACKUP%" "%DEST%" /E /NFL /NDL /NJH /NJS /NP >nul

:done
endlocal
exit /b 0
