@echo off
setlocal EnableExtensions
TITLE Masomo System - Installation Wizard
color 0B

set "BACKEND_PORT=8000"
set "FRONTEND_PORT=5174"

:: Administrator rights are needed to open the firewall for teachers' devices.
:: If we are not elevated, relaunch this file as administrator.
net session >nul 2>&1
if errorlevel 1 (
    echo Requesting administrator permission so teachers on the school Wi-Fi can connect...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

echo ========================================================
echo       INSTALLING Junda High School Shanzu SYSTEM PACKAGES
echo ========================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python was not found on this computer.
    echo Please install Python 3.10+ from https://python.org
    echo and check "Add Python to PATH" during installation, then run this again.
    pause
    exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js was not found on this computer.
    echo Please install it from https://nodejs.org then run this again.
    pause
    exit /b 1
)

:: 1. Backend Installation
echo [1/4] Setting up Backend (Python and Django)...
cd /d "%~dp0backend"

if not exist "venv" (
    echo Creating Python Virtual Environment...
    python -m venv venv
)

call venv\Scripts\activate.bat
python -m pip install --upgrade pip
if exist "requirements.txt" (
    pip install -r requirements.txt
) else (
    echo [ERROR] requirements.txt not found in the backend folder!
    pause
    exit /b 1
)
call venv\Scripts\deactivate.bat

:: 2. Frontend Installation
echo.
echo [2/4] Setting up Frontend (Node.js and NPM)...
cd /d "%~dp0frontend"

if exist "package.json" (
    call npm install
) else (
    echo [ERROR] package.json not found in the frontend folder!
    pause
    exit /b 1
)

:: 3. Firewall - let teachers' devices on the same Wi-Fi reach this computer
echo.
echo [3/4] Allowing other devices on the same Wi-Fi to connect...
netsh advfirewall firewall delete rule name="Masomo Junda Backend" >nul 2>&1
netsh advfirewall firewall delete rule name="Masomo Junda Frontend" >nul 2>&1
netsh advfirewall firewall add rule name="Masomo Junda Backend" dir=in action=allow protocol=TCP localport=%BACKEND_PORT% remoteip=localsubnet profile=any >nul
netsh advfirewall firewall add rule name="Masomo Junda Frontend" dir=in action=allow protocol=TCP localport=%FRONTEND_PORT% remoteip=localsubnet profile=any >nul
if errorlevel 1 (
    echo [WARNING] Could not add the firewall rules. Other devices may not be able to connect.
) else (
    echo Firewall opened for ports %BACKEND_PORT% and %FRONTEND_PORT%, local network only.
)

:: 4. Desktop shortcut (portable - works no matter where this folder lives)
echo.
echo [4/4] Creating Desktop Shortcut...
> "%TEMP%\masomo_shortcut.ps1" (
    echo $s = New-Object -ComObject WScript.Shell
    echo $lnk = $s.CreateShortcut^("$env:USERPROFILE\Desktop\Masomo System.lnk"^)
    echo $lnk.TargetPath = "%~dp0start.bat"
    echo $lnk.WorkingDirectory = "%~dp0"
    echo $lnk.Description = "Launch Junda High School Shanzu System"
    echo $lnk.IconLocation = "shell32.dll,22"
    echo $lnk.Save^(^)
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\masomo_shortcut.ps1"
del "%TEMP%\masomo_shortcut.ps1" >nul 2>nul

cd /d "%~dp0"
echo.
echo ========================================================
echo      INSTALLATION COMPLETE SUCCESSFULLY!
echo      A "Masomo System" icon was added to the Desktop.
echo.
echo      Run start.bat on THIS computer (the server).
echo      Teachers then open the address that start.bat shows.
echo ========================================================
pause