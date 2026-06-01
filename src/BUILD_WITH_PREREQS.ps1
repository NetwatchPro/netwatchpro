# BUILD_WITH_PREREQS.ps1
# Full auto-build: installs all prerequisites via winget/choco, then builds the installer.
# Run from an elevated (Admin) PowerShell prompt.
#
#   Set-ExecutionPolicy RemoteSigned -Scope CurrentUser
#   .\BUILD_WITH_PREREQS.ps1

param(
    [string]$Version = "1.0.0",
    [switch]$SkipPrereqs
)

$ErrorActionPreference = "Stop"
$Host.UI.RawUI.WindowTitle = "NetWatch Pro — Installer Builder"

Write-Host ""
Write-Host "  NetWatch Pro — Auto-Build Script" -ForegroundColor Cyan
Write-Host "  =================================" -ForegroundColor Cyan
Write-Host ""

$BuildDir  = Split-Path $MyInvocation.MyCommand.Path
$ToolsDir  = Join-Path $BuildDir "build_tools"
$RootDir   = Split-Path $BuildDir

# ── Helper functions ──────────────────────────────────────────────────────────

function Test-Command($cmd) {
    return [bool](Get-Command $cmd -ErrorAction SilentlyContinue)
}

function Install-Via-Winget($id, $name) {
    Write-Host "  Installing $name via winget..." -ForegroundColor Yellow
    winget install --id $id --silent --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "winget install $id failed (exit $LASTEXITCODE) — may already be installed"
    }
}

function Install-Via-Choco($pkg, $name) {
    Write-Host "  Installing $name via chocolatey..." -ForegroundColor Yellow
    choco install $pkg -y --no-progress
}

function Refresh-Path {
    $env:PATH = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" +
                [System.Environment]::GetEnvironmentVariable("Path","User")
}

# ── Prerequisites ─────────────────────────────────────────────────────────────

if (-not $SkipPrereqs) {
    Write-Host "[PREREQS] Checking and installing prerequisites..." -ForegroundColor Green
    Write-Host ""

    # ── Python ────────────────────────────────────────────────────────────────
    if (-not (Test-Command "python")) {
        Write-Host "  Python not found — installing Python 3.12..."
        if (Test-Command "winget") {
            Install-Via-Winget "Python.Python.3.12" "Python 3.12"
        } elseif (Test-Command "choco") {
            Install-Via-Choco "python312" "Python 3.12"
        } else {
            Write-Host "  Downloading Python 3.12 installer..." -ForegroundColor Yellow
            $pyUrl  = "https://www.python.org/ftp/python/3.12.3/python-3.12.3-amd64.exe"
            $pyExe  = "$env:TEMP\python-installer.exe"
            Invoke-WebRequest $pyUrl -OutFile $pyExe
            Start-Process $pyExe -ArgumentList "/quiet InstallAllUsers=1 PrependPath=1" -Wait
        }
        Refresh-Path
    } else {
        $pyVer = & python --version 2>&1
        Write-Host "  Python: $pyVer" -ForegroundColor Green
    }

    # ── Node.js ───────────────────────────────────────────────────────────────
    if (-not (Test-Command "node")) {
        Write-Host "  Node.js not found — installing Node.js 20 LTS..."
        if (Test-Command "winget") {
            Install-Via-Winget "OpenJS.NodeJS.LTS" "Node.js LTS"
        } elseif (Test-Command "choco") {
            Install-Via-Choco "nodejs-lts" "Node.js LTS"
        } else {
            $nodeUrl = "https://nodejs.org/dist/v20.14.0/node-v20.14.0-x64.msi"
            $nodeMsi = "$env:TEMP\node-installer.msi"
            Invoke-WebRequest $nodeUrl -OutFile $nodeMsi
            Start-Process msiexec -ArgumentList "/i $nodeMsi /quiet /norestart" -Wait
        }
        Refresh-Path
    } else {
        $nodeVer = & node --version 2>&1
        Write-Host "  Node.js: $nodeVer" -ForegroundColor Green
    }

    # ── NSIS ──────────────────────────────────────────────────────────────────
    if (-not (Test-Command "makensis")) {
        Write-Host "  NSIS not found — installing NSIS..."
        if (Test-Command "winget") {
            Install-Via-Winget "NSIS.NSIS" "NSIS"
        } elseif (Test-Command "choco") {
            Install-Via-Choco "nsis" "NSIS"
        } else {
            $nsisUrl = "https://prdownloads.sourceforge.net/nsis/nsis-3.10-setup.exe"
            $nsisExe = "$env:TEMP\nsis-installer.exe"
            Invoke-WebRequest $nsisUrl -OutFile $nsisExe
            Start-Process $nsisExe -ArgumentList "/S" -Wait
        }
        Refresh-Path
        # Add NSIS to PATH if winget installed it
        $nsisPath = "C:\Program Files (x86)\NSIS"
        if (Test-Path $nsisPath) {
            $env:PATH += ";$nsisPath"
        }
    } else {
        Write-Host "  NSIS: found" -ForegroundColor Green
    }

    # ── Visual C++ Redistributable (required by some Python packages) ─────────
    Write-Host "  Checking Visual C++ redistributable..."
    $vcKey = "HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64"
    if (-not (Test-Path $vcKey)) {
        if (Test-Command "winget") {
            Install-Via-Winget "Microsoft.VCRedist.2015+.x64" "VC++ Redist"
        }
    }

    Write-Host ""
    Write-Host "  All prerequisites satisfied." -ForegroundColor Green
    Write-Host ""
}

# ── Run the main build ────────────────────────────────────────────────────────

Write-Host "[BUILD] Running BUILD.bat..." -ForegroundColor Green
Write-Host ""

Push-Location $ToolsDir
try {
    $batPath = Join-Path $ToolsDir "BUILD.bat"
    $proc = Start-Process -FilePath "cmd.exe" `
        -ArgumentList "/c `"$batPath`"" `
        -NoNewWindow -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
        Write-Host ""
        Write-Host "  BUILD FAILED (exit code $($proc.ExitCode))" -ForegroundColor Red
        exit 1
    }
} finally {
    Pop-Location
}

# ── Success ───────────────────────────────────────────────────────────────────

$outputExe = Join-Path $ToolsDir "NetWatchPro_Setup.exe"
if (Test-Path $outputExe) {
    $size = [math]::Round((Get-Item $outputExe).Length / 1MB, 1)
    Write-Host ""
    Write-Host "  ╔══════════════════════════════════════════════════════╗" -ForegroundColor Green
    Write-Host "  ║  BUILD COMPLETE!                                      ║" -ForegroundColor Green
    Write-Host "  ║  Output: build_tools\NetWatchPro_Setup.exe            ║" -ForegroundColor Green
    Write-Host "  ║  Size:   ${size} MB                                        ║" -ForegroundColor Green
    Write-Host "  ╚══════════════════════════════════════════════════════╝" -ForegroundColor Green
    Write-Host ""

    # Open output folder
    Start-Process explorer.exe $ToolsDir
} else {
    Write-Host "  Output EXE not found — build may have failed." -ForegroundColor Red
    exit 1
}
