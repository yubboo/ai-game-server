@echo off
rem Windows entry point: switch to UTF-8 code page, then invoke scripts\ags.ps1.
rem Keep every "rem" line ASCII so cmd.exe never misreads comments under non-UTF-8 OEM code pages.
rem Related: scripts\ags.ps1 (interactive menu & safe git actions) and package.json.
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "MENU=%~dp0scripts\ags.ps1"
if not exist "%MENU%" (
    echo [错误] 找不到 scripts\ags.ps1，仓库可能不完整。
    pause
    endlocal & exit /b 1
)
if not exist "%~dp0package.json" (
    echo [错误] 当前目录不是 AI Game Server 仓库根：%~dp0
    pause
    endlocal & exit /b 1
)

rem Pass %* through unchanged: "ags.bat 3" runs one menu item then exits, "--help" prints usage.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%MENU%" %*
set "AGS_EXIT=%ERRORLEVEL%"

rem Menu item 0 keeps a standalone double-clicked window open (exit 88 marker from PowerShell).
if "%AGS_EXIT%"=="88" (
    echo %cmdcmdline% | find /i "/c" >nul
    if not errorlevel 1 (
        endlocal
        cd /d "%~dp0"
        cmd /k
        exit /b 0
    )
    endlocal & exit /b 0
)

rem Pause only on failure so a double-clicked window stays readable; success exits cleanly.
if not "%AGS_EXIT%"=="0" pause
endlocal & exit /b %AGS_EXIT%
