# installer/test/matrix/windows/firstlogon.ps1
#
# Runs once in the Windows guest (FirstLogonCommands from autounattend.xml).
# Locates the payload FAT drive by marker, installs Node.js from the bundled
# MSI, runs installer/install.ps1 against the offline release pair, writes all
# results back onto the payload drive (host-readable FAT), then shuts down.
#
# Exit is communicated through <payload>\result\exit.txt and the VM is powered
# off so the host orchestrator can read the payload drive.

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

# --- locate payload drive ---------------------------------------------------
$payload = $null
foreach ($letter in 'D','E','F','G','H','I','J') {
    if (Test-Path "${letter}:\ecc-payload.marker") { $payload = "${letter}:\"; break }
}
if (-not $payload) { Write-Output 'FAIL: payload drive not found'; exit 1 }

$resultDir = Join-Path $payload 'result'
New-Item -ItemType Directory -Force -Path $resultDir | Out-Null
$log = Join-Path $resultDir 'firstlogon.log'

function Log([string]$msg) {
    $line = "[$(Get-Date -Format o)] $msg"
    Write-Output $line
    Add-Content -Path $log -Value $line
}

try {
    Log "payload drive: $payload"
    Log "whoami: $(whoami)"
    Log "os: $((Get-CimInstance Win32_OperatingSystem).Caption) $((Get-CimInstance Win32_OperatingSystem).Version) $((Get-CimInstance Win32_OperatingSystem).OSArchitecture)"

    # --- install Node.js from the bundled MSI ------------------------------
    $msi = Get-ChildItem -Path $payload -Filter 'node-*-arm64.msi' | Select-Object -First 1
    if (-not $msi) { throw "node MSI not found on payload" }
    Log "installing Node from $($msi.Name)"
    $p = Start-Process msiexec.exe -ArgumentList @('/i', "`"$($msi.FullName)`"", '/qn', '/norestart', '/L*v', "`"$(Join-Path $resultDir 'node-msi.log')`"") -Wait -PassThru
    Log "msiexec exit: $($p.ExitCode)"
    # refresh PATH from registry for this session
    $env:Path = [System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')
    $env:Path += ';C:\Program Files\nodejs'
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { throw "node not on PATH after MSI" }
    Log "node: $(& node --version)  npm: $(& npm --version)"

    # --- run the installer --------------------------------------------------
    $installer = Join-Path $payload 'installer\install.ps1'
    if (-not (Test-Path $installer)) { throw "install.ps1 not found on payload" }
    $pkg = Join-Path $payload 'pkg'
    $project = 'C:\ecc-project'
    New-Item -ItemType Directory -Force -Path $project | Out-Null

    $stdout = Join-Path $resultDir 'install.stdout.json'
    $stderr = Join-Path $resultDir 'install.stderr.log'
    Log "running: powershell -File $installer --source $pkg --project $project --json"
    $proc = Start-Process powershell.exe -ArgumentList @(
        '-NoProfile','-ExecutionPolicy','Bypass','-File', "`"$installer`"",
        '--source', "`"$pkg`"", '--project', "`"$project`"", '--json'
    ) -Wait -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    Log "installer exit code: $($proc.ExitCode)"
    Set-Content -Path (Join-Path $resultDir 'exit.txt') -Value $proc.ExitCode

    # --- collect proof artifacts -------------------------------------------
    $copies = @(
        @{ src = "$env:USERPROFILE\.config\opencode\ecc-install-state.json"; dst = 'opencode-state.json' }
        @{ src = "$project\.agents\ecc-install-state.json"; dst = 'antigravity-state.json' }
    )
    foreach ($c in $copies) {
        if (Test-Path $c.src) {
            Copy-Item $c.src (Join-Path $resultDir $c.dst) -Force
            Log "copied $($c.dst) ($((Get-Item $c.src).Length) bytes)"
        } else {
            Log "MISSING: $($c.src)"
        }
    }
    Log 'DONE'
}
catch {
    Log "EXCEPTION: $_"
    Set-Content -Path (Join-Path $resultDir 'exit.txt') -Value 99
}
finally {
    # give the FAT driver a moment to flush, then power off
    Start-Sleep -Seconds 3
    shutdown.exe /s /t 5 /f
}
