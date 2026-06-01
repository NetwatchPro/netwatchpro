@echo off
setlocal enabledelayedexpansion
title NetWatch Pro - Build EXE Installer

echo.
echo  ================================================
echo   NetWatch Pro - EXE Installer Builder
echo   Output: dist\NetWatchPro_Setup.exe
echo  ================================================
echo.

set "ROOT=%~dp0"
set "ROOT=%ROOT:~0,-1%"
set "SRC=%ROOT%\src"
set "DIST=%ROOT%\dist"
set "WORK=%ROOT%\work"
set "ASSETS=%SRC%\build_tools\assets"

:: ---- Python ----
echo [0/8] Checking prerequisites...
set PYTHON=
set REAL_PYTHON=

:: Try py launcher first - gets the real installed Python, not Windows Store stub
py -3 --version >nul 2>&1
if %errorlevel% equ 0 (
    for /f "tokens=*" %%P in ('py -3 -c "import sys; print(sys.executable)"') do set REAL_PYTHON=%%P
    if defined REAL_PYTHON (
        set PYTHON=py -3
        goto :has_python
    )
)

:: Try python directly - but check it is not the Store stub
python --version >nul 2>&1
if %errorlevel% equ 0 (
    for /f "tokens=*" %%P in ('python -c "import sys; print(sys.executable)" 2^>nul') do set REAL_PYTHON=%%P
    echo !REAL_PYTHON! | findstr /i "WindowsApps" >nul 2>&1
    if errorlevel 1 (
        set PYTHON=python
        goto :has_python
    )
    echo   WARNING: python.exe is Windows Store stub - ignored.
)

:: Try explicit paths
for %%V in (3.14 3.13 3.12 3.11) do (
    if exist "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python%%V-64\python.exe" (
        set "REAL_PYTHON=C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python%%V-64\python.exe"
        set "PYTHON=!REAL_PYTHON!"
        goto :has_python
    )
    if exist "C:\Python%%V-64\python.exe" (
        set "REAL_PYTHON=C:\Python%%V-64\python.exe"
        set "PYTHON=!REAL_PYTHON!"
        goto :has_python
    )
)

echo ERROR: Python 3.11+ not found (or only Windows Store stub found).
echo Install from https://python.org and tick "Add Python to PATH"
pause & exit /b 1
:has_python
for /f "tokens=*" %%v in ('!PYTHON! --version 2^>^&1') do echo   %%v
echo   Executable: !REAL_PYTHON!

:: Check Python version - PyInstaller requires 3.8-3.13 (not 3.14+)
for /f "tokens=2 delims=." %%M in ('!REAL_PYTHON! -c "import sys; print(sys.version)"') do set PYMINOR=%%M
for /f "tokens=1 delims=." %%M in ('!REAL_PYTHON! -c "import sys; print(sys.version_info.minor)"') do set PYMINOR=%%M
!REAL_PYTHON! -c "import sys; exit(0 if sys.version_info >= (3,8) and sys.version_info < (3,14) else 1)" >nul 2>&1
if %errorlevel% neq 0 (
    echo.
    echo   WARNING: Python 3.14+ detected. PyInstaller does not support Python 3.14 yet.
    echo   Attempting to find Python 3.12 or 3.13...
    echo.
    set BUILD_PYTHON=
    :: Check if 3.12 or 3.13 already installed
    py -3.13 --version >nul 2>&1
    if %errorlevel% equ 0 (
        for /f "tokens=*" %%P in ('py -3.13 -c "import sys; print(sys.executable)"') do set BUILD_PYTHON=%%P
        goto :has_build_python
    )
    py -3.12 --version >nul 2>&1
    if %errorlevel% equ 0 (
        for /f "tokens=*" %%P in ('py -3.12 -c "import sys; print(sys.executable)"') do set BUILD_PYTHON=%%P
        goto :has_build_python
    )
    :: Check explicit paths
    if exist "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python313\python.exe" (
        set "BUILD_PYTHON=C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python313\python.exe"
        goto :has_build_python
    )
    if exist "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python312\python.exe" (
        set "BUILD_PYTHON=C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python312\python.exe"
        goto :has_build_python
    )
    :: Install Python 3.12 via winget
    echo   Installing Python 3.12 via winget...
    winget install --id Python.Python.3.12 --silent --accept-source-agreements --accept-package-agreements
    :: winget may return non-zero even on success if already installed - just proceed
    :: Check every known install location for Python 3.12
    for %%D in (
        "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python312\python.exe"
        "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python3.12\python.exe"
        "C:\Python312\python.exe"
        "C:\Python3.12\python.exe"
        "C:\Program Files\Python312\python.exe"
        "C:\Program Files\Python3.12\python.exe"
    ) do (
        if exist %%D (
            set "BUILD_PYTHON=%%~D"
            goto :has_build_python
        )
    )
    :: Also search AppData\Local\Programs\Python for any 3.12.x folder
    for /d %%D in ("C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python3.12*") do (
        if exist "%%D\python.exe" (
            set "BUILD_PYTHON=%%D\python.exe"
            goto :has_build_python
        )
    )
    for /d %%D in ("C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python312*") do (
        if exist "%%D\python.exe" (
            set "BUILD_PYTHON=%%D\python.exe"
            goto :has_build_python
        )
    )
    echo   ERROR: Python 3.12 installed but could not locate python.exe.
    echo   Please run BUILD.bat again - the py launcher should now find it.
    pause & exit /b 1
    :has_build_python
    echo   Using !BUILD_PYTHON! for build.
    set "REAL_PYTHON=!BUILD_PYTHON!"
)

:: ---- Node ----
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo ERROR: Node.js not found. Install from https://nodejs.org
    pause & exit /b 1
)
for /f "tokens=*" %%v in ('node --version') do echo   Node.js %%v

:: ---- NSIS - auto-install if missing ----
set MAKENSIS=
:: Find NSIS
set MAKENSIS=
where makensis >nul 2>&1
if %errorlevel% equ 0 ( set MAKENSIS=makensis & goto :has_nsis )
if exist "C:\Program Files (x86)\NSIS\makensis.exe" ( set "MAKENSIS=C:\Program Files (x86)\NSIS\makensis.exe" & goto :has_nsis )
if exist "C:\Program Files\NSIS\makensis.exe" ( set "MAKENSIS=C:\Program Files\NSIS\makensis.exe" & goto :has_nsis )
if exist "%LOCALAPPDATA%\Programs\NSIS\makensis.exe" ( set "MAKENSIS=%LOCALAPPDATA%\Programs\NSIS\makensis.exe" & goto :has_nsis )
for /f "tokens=2*" %%A in ('reg query "HKLM\SOFTWARE\WOW6432Node\NSIS" /ve 2^>nul') do ( if exist "%%B\makensis.exe" ( set "MAKENSIS=%%B\makensis.exe" & goto :has_nsis ) )
for /f "tokens=2*" %%A in ('reg query "HKLM\SOFTWARE\NSIS" /ve 2^>nul') do ( if exist "%%B\makensis.exe" ( set "MAKENSIS=%%B\makensis.exe" & goto :has_nsis ) )
for /f "tokens=2*" %%A in ('reg query "HKCU\SOFTWARE\NSIS" /ve 2^>nul') do ( if exist "%%B\makensis.exe" ( set "MAKENSIS=%%B\makensis.exe" & goto :has_nsis ) )
for %%D in (C D E) do ( if exist "%%D:\NSIS\makensis.exe" ( set "MAKENSIS=%%D:\NSIS\makensis.exe" & goto :has_nsis ) )
echo ERROR: NSIS not found. Run: winget install NSIS.NSIS
pause & exit /b 1
:has_nsis
echo   NSIS: found

if exist "C:\Program Files (x86)\NSIS\makensis.exe" (
    set "MAKENSIS=C:\Program Files (x86)\NSIS\makensis.exe"
    goto :has_nsis
)
if exist "C:\Program Files\NSIS\makensis.exe" (
    set "MAKENSIS=C:\Program Files\NSIS\makensis.exe"
    goto :has_nsis
)

:: Check registry (NSIS sets this on install)
for /f "tokens=2*" %%A in ('reg query "HKLM\SOFTWARE\WOW6432Node\NSIS" /ve 2^>nul') do (
    if exist "%%B\makensis.exe" ( set "MAKENSIS=%%B\makensis.exe" & goto :has_nsis )
)
for /f "tokens=2*" %%A in ('reg query "HKLM\SOFTWARE\NSIS" /ve 2^>nul') do (
    if exist "%%B\makensis.exe" ( set "MAKENSIS=%%B\makensis.exe" & goto :has_nsis )
)

echo ERROR: NSIS is installed but cannot be found.
echo Please add NSIS to PATH then rerun, or run:
echo   set PATH=%%PATH%%;C:\Program Files (x86)\NSIS
pause & exit /b 1
:has_nsis
echo   NSIS: found

:: ---- PyInstaller ----
:: Check if PyInstaller importable (more reliable than checking the script)
!REAL_PYTHON! -c "import PyInstaller" >nul 2>&1
if %errorlevel% neq 0 (
    echo Installing PyInstaller...
    !REAL_PYTHON! -m pip install pyinstaller --quiet
    !REAL_PYTHON! -c "import PyInstaller" >nul 2>&1
    if %errorlevel% neq 0 (
        echo   pip install failed - trying with --target to force location...
        for /f "tokens=*" %%S in ('!REAL_PYTHON! -c "import site; print(site.getusersitepackages())"') do (
            !REAL_PYTHON! -m pip install pyinstaller --quiet --target="%%S"
        )
        !REAL_PYTHON! -c "import PyInstaller" >nul 2>&1
        if %errorlevel% neq 0 (
            echo ERROR: Could not install PyInstaller.
            echo Try running this manually then re-run BUILD.bat:
            echo   !REAL_PYTHON! -m pip install pyinstaller
            pause & exit /b 1
        )
    )
)
for /f "tokens=*" %%v in ('!REAL_PYTHON! -c "import PyInstaller; print(PyInstaller.__version__)"') do echo   PyInstaller %%v
echo.

:: ---- Generate assets ----
echo [1/8] Generating installer assets...
!REAL_PYTHON! "%SRC%\build_tools\generate_assets.py"
if %errorlevel% neq 0 ( echo ERROR: generate_assets.py failed & pause & exit /b 1 )
echo.

:: ---- Python deps ----
echo [2/8] Installing Python dependencies...
!REAL_PYTHON! -m pip install --quiet -r "%SRC%\requirements.txt"
if %errorlevel% neq 0 ( echo ERROR: pip install failed & pause & exit /b 1 )
!REAL_PYTHON! -m pip install --quiet cryptography paramiko pystray Pillow
echo   Done.
echo.

:: ---- React frontend ----
echo [3/8] Building React frontend...
cd /d "%SRC%\frontend"
call npm install --silent
if %errorlevel% neq 0 ( echo ERROR: npm install failed & pause & exit /b 1 )
call npm run build
if %errorlevel% neq 0 ( echo ERROR: npm build failed & pause & exit /b 1 )
cd /d "%ROOT%"
echo.

:: ---- PyInstaller ----
echo [4/8] Bundling with PyInstaller...
if exist "%DIST%\NetWatchPro" rmdir /s /q "%DIST%\NetWatchPro"
if exist "%WORK%"             rmdir /s /q "%WORK%"

!REAL_PYTHON! -m PyInstaller ^
    --onedir ^
    --name "NetWatchPro" ^
    --distpath "%DIST%" ^
    --workpath "%WORK%" ^
    --specpath "%ROOT%" ^
    --icon "%ASSETS%\icon.ico" ^
    --add-data "%SRC%\backend;backend" ^
    --add-data "%SRC%\config;config" ^
    --add-data "%SRC%\frontend_dist;frontend_dist" ^
    --add-data "%SRC%\.env.example;." ^
    --add-data "%SRC%\requirements.txt;." ^
    --hidden-import "uvicorn.logging" ^
    --hidden-import "uvicorn.loops.auto" ^
    --hidden-import "uvicorn.protocols.http.auto" ^
    --hidden-import "uvicorn.protocols.websockets.auto" ^
    --hidden-import "uvicorn.lifespan.on" ^
    --hidden-import "sqlalchemy.dialects.sqlite" ^
    --hidden-import "aiosqlite" ^
    --hidden-import "cryptography.fernet" ^
    --collect-all "uvicorn" ^
    --collect-all "fastapi" ^
    --collect-all "sqlalchemy" ^
    --collect-all "pysnmp" ^
    --collect-all "paramiko" ^
    --hidden-import "paramiko" ^
    --collect-all "cryptography" ^
    --collect-all "pydantic_settings" ^
    --collect-all "pydantic" ^
    --collect-all "dotenv" ^
    --hidden-import "pydantic_settings" ^
    --hidden-import "pydantic.v1" ^
    --hidden-import "dotenv" ^
    --hidden-import "python_dotenv" ^
    --hidden-import "starlette" ^
    --hidden-import "starlette.middleware" ^
    --hidden-import "starlette.routing" ^
    --hidden-import "anyio" ^
    --hidden-import "anyio._backends._asyncio" ^
    --hidden-import "anyio._backends._trio" ^
    --hidden-import "asyncio" ^
    --hidden-import "aiosqlite" ^
    --hidden-import "email" ^
    --hidden-import "email.mime" ^
    --hidden-import "email.mime.text" ^
    --hidden-import "email.mime.multipart" ^
    --hidden-import "smtplib" ^
    --hidden-import "ssl" ^
    --hidden-import "sqlalchemy.ext.asyncio" ^
    --hidden-import "apscheduler" ^
    --hidden-import "apscheduler.schedulers.asyncio" ^
    --hidden-import "jwt" ^
    --hidden-import "bcrypt" ^
    --hidden-import "backend.auth" ^
    --hidden-import "backend.ssl_cert" ^
    --hidden-import "cryptography" ^
    --hidden-import "cryptography.x509" ^
    --hidden-import "cryptography.hazmat.primitives.asymmetric.rsa" ^
    --hidden-import "cryptography.hazmat.primitives.hashes" ^
    --hidden-import "cryptography.hazmat.primitives.serialization" ^
    --hidden-import "pysnmp" ^
    --hidden-import "pysnmp.hlapi" ^
    --hidden-import "pysnmp.hlapi.asyncio" ^
    --collect-all "starlette" ^
    --collect-all "anyio" ^
    --collect-all "apscheduler" ^
    --collect-all "pysnmp" ^
    --collect-all "paramiko" ^
    --hidden-import "paramiko" ^
    --hidden-import "email" ^
    --hidden-import "email.mime" ^
    --hidden-import "email.mime.text" ^
    --hidden-import "email.mime.multipart" ^
    --hidden-import "smtplib" ^
    --noconfirm ^
    "%SRC%\build_tools\launcher.py"

if %errorlevel% neq 0 ( echo ERROR: PyInstaller failed & pause & exit /b 1 )
echo.

:: ---- Copy extras ----
echo [5/8] Copying extras...
copy "%ASSETS%\icon.ico"  "%DIST%\NetWatchPro\icon.ico"    >nul
copy "%SRC%\.env.example" "%DIST%\NetWatchPro\.env.example" >nul
copy "%SRC%\README.md"    "%DIST%\NetWatchPro\README.md"    >nul
copy "%ROOT%\LICENSE.txt" "%DIST%\NetWatchPro\LICENSE.txt"  >nul
echo.

:: ---- NSIS ----
echo [6/8] Compiling NSIS installer...
if not exist "%DIST%" mkdir "%DIST%"
"%MAKENSIS%" ^
    /DVERSION="1.0.0" ^
    /DDIST_DIR="%DIST%\NetWatchPro" ^
    /DOUTPUT_EXE="%DIST%\NetWatchPro_Setup.exe" ^
    /DASSETS_DIR="%ASSETS%" ^
    /DLICENSE_FILE="%ROOT%\LICENSE.txt" ^
    "%SRC%\installer\netwatch.nsi"

if %errorlevel% neq 0 ( echo ERROR: NSIS compile failed & pause & exit /b 1 )
echo.

:: ---- Code sign (optional) ----
echo [7/8] Code signing...
if not exist "%ROOT%\codesign.pfx" (
    echo   No codesign.pfx - skipping. See README_BUILD.md to sign.
    goto :skip_sign
)
if "%CODESIGN_PASSWORD%"=="" ( echo   CODESIGN_PASSWORD not set - skipping. & goto :skip_sign )
where signtool >nul 2>&1
if %errorlevel% neq 0 ( echo   signtool not found - skipping. & goto :skip_sign )
signtool sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 ^
    /f "%ROOT%\codesign.pfx" /p "%CODESIGN_PASSWORD%" ^
    "%DIST%\NetWatchPro_Setup.exe"
if %errorlevel% equ 0 ( echo   Signed OK. ) else ( echo   WARNING: Signing failed. )
:skip_sign
echo.

:: ---- Done ----
echo [8/8] Checking output...
if not exist "%DIST%\NetWatchPro_Setup.exe" (
    echo ERROR: Output EXE not found.
    pause & exit /b 1
)
for %%F in ("%DIST%\NetWatchPro_Setup.exe") do set SIZE=%%~zF
set /a SIZEMB=%SIZE% / 1048576

echo.
echo  ================================================
echo   BUILD COMPLETE
echo   dist\NetWatchPro_Setup.exe  (%SIZEMB% MB)
echo  ================================================
echo.
explorer "%DIST%"
pause
