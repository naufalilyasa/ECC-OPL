#Requires -Version 5.1
<#
 installer/install.ps1 - ECC-OPL cross-platform bootstrap (Windows)

 THIN wrapper over the ecc-install engine shipped inside the acquired release
 package (scripts/install-apply.js + scripts/lib/install/* +
 scripts/lib/install-targets/*). It acquires the immutable release tarball,
 verifies its SHA-256 fail-closed, prepares the engine's runtime dependencies,
 and delegates every mutation to the engine. It does NOT reimplement the engine.

 This is NOT the install.ps1 that ships at the root of the release tarball.

 Exit codes:
   0 success
   1 usage / argument / project-path error, or engine failure
   2 unsupported platform or architecture
   3 missing prerequisite (node / npm)
   4 checksum verification failure (fail-closed)
   5 engine failure (unclassified)
   6 post-install verification failure
#>

$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

$InstallerVersion = '1.0.0'
$DefaultPackageVersion = '2.2.5'
$GitHubRepo = 'naufalilyasa/ECC-OPL'
$NodeMinMajor = 18
$InstallerDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# ---------------------------------------------------------------------------
# Logging (stderr, so stdout stays parseable for -Json)
# ---------------------------------------------------------------------------
# Logging goes to stderr (via the console error stream) so stdout stays a pure
# channel for the -Json document. PowerShell 5.1 collapses Write-Host into the
# stdout/information stream when the script runs as a subprocess, which corrupted
# -Json output with "[install] ..." lines; routing through the error stream keeps
# stdout parseable on both PS 5.1 and PS 7.
function Write-Log([string]$Msg) { [Console]::Error.WriteLine($Msg) }
function Write-Info([string]$Msg) { Write-Log "[install] $Msg" }
function Write-Warn2([string]$Msg) { Write-Log "[warn] $Msg" }
function Write-Err([string]$Msg) { Write-Log "[error] $Msg" }
function Fail([int]$Code, [string]$Msg) { Write-Err $Msg; exit $Code }

# ---------------------------------------------------------------------------
# Native command invocation
#
# Windows PowerShell 5.1 promotes the FIRST stderr line of a native command
# into a terminating NativeCommandError when $ErrorActionPreference is 'Stop'.
# Native tools write routine output to stderr even on success (npm emits
# "npm notice"), so a bare native call under 'Stop' can abort the wrapper with
# an undesigned exit code (observed as exit 1) before $LASTEXITCODE is checked.
#
# Invoke-Native runs a native command with $ErrorActionPreference temporarily
# 'Continue' so its stderr is never promoted to a terminating error. Callers
# still decide success/failure from $LASTEXITCODE and map it onto the designed
# exit codes (0/2/3/4/5/6). The preference is set in the function's own scope,
# so the caller's setting is left untouched.
# ---------------------------------------------------------------------------
function Invoke-Native([scriptblock]$Body) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $Body } finally { $ErrorActionPreference = $prev }
}

# ---------------------------------------------------------------------------
# Argument parsing ($args directly, so --flag value works)
# ---------------------------------------------------------------------------
$Subcommand = 'install'
$SourceDir = ''
$PackageVersion = $DefaultPackageVersion
$AssertSha256 = ''
$Project = ''
$DryRun = $false
$JsonOut = $false
$SkipDeps = $false
$ProfileOverride = ''
$Targets = New-Object System.Collections.Generic.List[string]
$TargetsExplicit = $false

function Usage {
@"
ECC-OPL bootstrap installer (Windows)

USAGE
  install.ps1 [SUBCOMMAND] [OPTIONS]

SUBCOMMAND
  install      Acquire, verify, and install ECC (default when omitted)
  update       Re-apply the recorded install request from install-state
  uninstall    Remove an installed target (engine uninstall.js)
  repair       Repair an installed target (engine repair.js)

OPTIONS
  -Source <dir>           Offline source dir containing the release .tgz and SHA256SUMS
  -PackageVersion <ver>   Release version pin (default: 2.2.5)
  -Sha256 <hex>           Additionally assert the tarball digest out of band
  -Project <path>         Also install the antigravity-cli project target for the path
  -Target <id>            Engine target; repeatable. Replaces the default (opencode)
  -Profile <id>           Override the engine profile (opencode->opencode, antigravity-cli->core)
  -DryRun                 Resolve and print the plan; write nothing
  -Json                   Emit a single JSON result object on stdout
  -SkipDeps               Do not run npm install inside the extracted package
  -Version                Print the installer version and exit
  -Help                   Show this help and exit
"@
}

# Accept both --flag and -Flag spellings.
function Normalize([string]$a) {
  if ($a.StartsWith('--')) { return '-' + $a.Substring(2) }
  return $a
}

$i = 0
while ($i -lt $args.Count) {
  $a = Normalize $args[$i]
  switch -Exact ($a) {
    'install' { $Subcommand = 'install'; $i++; continue }
    'update' { $Subcommand = 'update'; $i++; continue }
    'uninstall' { $Subcommand = 'uninstall'; $i++; continue }
    'repair' { $Subcommand = 'repair'; $i++; continue }
    '-Source' { $i++; if ($i -ge $args.Count) { Fail 1 '-Source requires a value' }; $SourceDir = $args[$i]; $i++; continue }
    '-PackageVersion' { $i++; if ($i -ge $args.Count) { Fail 1 '-PackageVersion requires a value' }; $PackageVersion = $args[$i]; $i++; continue }
    '-Sha256' { $i++; if ($i -ge $args.Count) { Fail 1 '-Sha256 requires a value' }; $AssertSha256 = $args[$i]; $i++; continue }
    '-Project' { $i++; if ($i -ge $args.Count) { Fail 1 '-Project requires a value' }; $Project = $args[$i]; $i++; continue }
    '-Target' { $i++; if ($i -ge $args.Count) { Fail 1 '-Target requires a value' }; $TargetsExplicit = $true; $Targets.Add([string]$args[$i]); $i++; continue }
    '-Profile' { $i++; if ($i -ge $args.Count) { Fail 1 '-Profile requires a value' }; $ProfileOverride = $args[$i]; $i++; continue }
    '-DryRun' { $DryRun = $true; $i++; continue }
    '-Json' { $JsonOut = $true; $i++; continue }
    '-SkipDeps' { $SkipDeps = $true; $i++; continue }
    '-Version' { Write-Output "installer $InstallerVersion"; exit 0 }
    '-Help' { Usage | Write-Output; exit 0 }
    default { Fail 1 "unknown argument: $($args[$i])" }
  }
}
if (-not $TargetsExplicit) { $Targets.Add('opencode') }

# ---------------------------------------------------------------------------
# Platform + architecture gate
# ---------------------------------------------------------------------------
if ($env:OS -ne 'Windows_NT') {
  Fail 2 "This is install.ps1 (Windows). On macOS/Linux run installer/install.sh instead."
}
$Arch = $env:PROCESSOR_ARCHITECTURE
if ($Arch -ne 'ARM64' -and $Arch -ne 'AMD64') {
  Fail 2 "unsupported architecture: $Arch (supported: ARM64, AMD64)"
}
Write-Info "platform: windows/$Arch"

# ---------------------------------------------------------------------------
# Node prerequisite gate (print guidance, never install)
# ---------------------------------------------------------------------------
function Write-NodeGuidance {
  Write-Log "Install Node.js $NodeMinMajor+ with one of:"
  Write-Log "  winget install --id OpenJS.NodeJS.LTS -e"
  Write-Log "  or https://nodejs.org/en/download"
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  Write-Err "Node.js is required but was not found on PATH."
  Write-NodeGuidance
  exit 3
}
$NodeMajor = [int](Invoke-Native { & node -p "parseInt(process.versions.node.split('.')[0],10)" })
if ($NodeMajor -lt $NodeMinMajor) {
  $NodeVersion = (Invoke-Native { & node --version })
  Write-Err "Node.js >= $NodeMinMajor is required, found $NodeVersion."
  Write-NodeGuidance
  exit 3
}

# ---------------------------------------------------------------------------
# Acquire the release package (online or -Source)
# ---------------------------------------------------------------------------
$WorkDir = Join-Path ([System.IO.Path]::GetTempPath()) ("ecc-install-" + [DateTime]::UtcNow.ToString('yyyyMMddHHmmssfff'))
New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null
$PkgDir = Join-Path $WorkDir 'pkg'

if ($env:ECC_INSTALL_LOG_DIR) { $LogDir = $env:ECC_INSTALL_LOG_DIR } else { $LogDir = Join-Path $WorkDir 'logs' }
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
Write-Info "log dir: $LogDir"

$TgzName = "ecc-universal-$PackageVersion.tgz"

if ($SourceDir) {
  if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) { Fail 1 "-Source directory not found: $SourceDir" }
  $TgzPath = Join-Path $SourceDir $TgzName
  $SumsPath = Join-Path $SourceDir 'SHA256SUMS'
  if (-not (Test-Path -LiteralPath $TgzPath)) { Fail 4 "-Source is missing $TgzName : $SourceDir" }
  if (-not (Test-Path -LiteralPath $SumsPath)) { Fail 4 "-Source is missing SHA256SUMS : $SourceDir" }
  Write-Info "source: offline ($SourceDir)"
} else {
  $TgzPath = Join-Path $WorkDir $TgzName
  $SumsPath = Join-Path $WorkDir 'SHA256SUMS'
  $BaseUrl = "https://github.com/$GitHubRepo/releases/download/v$PackageVersion"
  Write-Info "source: online ($BaseUrl)"
  try {
    Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/$TgzName" -OutFile $TgzPath
    Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/SHA256SUMS" -OutFile $SumsPath
  } catch {
    Fail 4 "failed to download release assets: $($_.Exception.Message)"
  }
}

# ---------------------------------------------------------------------------
# Fail-closed SHA-256 verification (before any extraction)
# ---------------------------------------------------------------------------
$SumsText = (Get-Content -LiteralPath $SumsPath -Raw) -replace "`r", ''
$SumsLines = $SumsText -split "`n"
$matches = @($SumsLines | Where-Object {
  $parts = $_ -split '\s+'
  $parts.Count -ge 2 -and $parts[1] -eq $TgzName -and $parts[0] -match '^[0-9a-fA-F]{64}$'
})
if ($matches.Count -eq 0) { Fail 4 "no checksum entry for $TgzName in $SumsPath" }
if ($matches.Count -ge 2) { Fail 4 "ambiguous checksum entry for $TgzName in $SumsPath ($($matches.Count) matches)" }
$ExpectedHex = ($matches[0] -split '\s+')[0]

$ActualHash = Get-FileHash -Algorithm SHA256 -LiteralPath $TgzPath
$ActualHex = $ActualHash.Hash.ToLower()
if ($ActualHex -ne $ExpectedHex.ToLower()) {
  Fail 4 "checksum mismatch for $TgzName : expected $ExpectedHex, got $ActualHex"
}
if ($AssertSha256) {
  if ($ActualHex -ne $AssertSha256.ToLower()) {
    Fail 4 "-Sha256 assertion failed for $TgzName : expected $AssertSha256, got $ActualHex"
  }
}
Write-Info "sha256: $ActualHex OK"

# ---------------------------------------------------------------------------
# Extract, assert layout, prepare engine dependencies
# ---------------------------------------------------------------------------
New-Item -ItemType Directory -Path $PkgDir -Force | Out-Null
Invoke-Native { & tar.exe -xzf $TgzPath -C $PkgDir --strip-components=1 }
if ($LASTEXITCODE -ne 0) { Fail 1 "tar extraction failed (exit $LASTEXITCODE)" }

foreach ($required in @('scripts\install-apply.js','manifests\install-profiles.json','.opencode\dist\index.js')) {
  if (-not (Test-Path -LiteralPath (Join-Path $PkgDir $required))) {
    Fail 1 "release package is missing required path: $required"
  }
}

$PackageVersion = (Invoke-Native { & node -e "process.stdout.write(require(process.argv[1]).version || '')" (Join-Path $PkgDir 'package.json') })
if (-not $PackageVersion) { $PackageVersion = $DefaultPackageVersion }

$NodeModules = Join-Path $PkgDir 'node_modules'
if (-not (Test-Path -LiteralPath $NodeModules) -and -not $SkipDeps) {
  $NpmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if (-not $NpmCmd) {
    Fail 3 "npm.cmd is required to prepare engine dependencies and was not found on PATH. Install Node.js (bundling npm) or re-run with -SkipDeps plus NODE_PATH."
  }
  Write-Info "preparing engine dependencies (npm install --omit=dev --ignore-scripts)"
  Push-Location $PkgDir
  Invoke-Native { & npm.cmd install --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error *> (Join-Path $LogDir 'npm-install.log') }
  $npmRc = $LASTEXITCODE
  Pop-Location
  if ($npmRc -ne 0) { Fail 3 "npm install failed; see $(Join-Path $LogDir 'npm-install.log')" }
}
if (Test-Path -LiteralPath $NodeModules) {
  Invoke-Native { & node -e "require(process.argv[1])" (Join-Path $NodeModules 'ajv') 2>$null }
  if ($LASTEXITCODE -ne 0) { Fail 3 "engine dependency 'ajv' not resolvable after dependency preparation" }
}

# ---------------------------------------------------------------------------
# Target / profile resolution
# ---------------------------------------------------------------------------
function ProfileFor([string]$t) {
  switch -Exact ($t) {
    'opencode' { return 'opencode' }
    'antigravity-cli' { return 'core' }
    default { return '' }
  }
}

$EffectiveTargets = New-Object System.Collections.Generic.List[string]
foreach ($t in $Targets) { $EffectiveTargets.Add($t) }
if ($Project) {
  if (-not (Test-Path -LiteralPath $Project -PathType Container)) { Fail 1 "-Project path does not exist or is not a directory: $Project" }
  $Project = (Resolve-Path -LiteralPath $Project).Path
  if (-not $EffectiveTargets.Contains('antigravity-cli')) { $EffectiveTargets.Add('antigravity-cli') }
}
$TargetsCsv = ($EffectiveTargets -join ',')

# Home targets run with cwd outside any --project path so a project
# ecc-install.json cannot hijack home config resolution.
$ScratchCwd = Join-Path $WorkDir 'cwd'
New-Item -ItemType Directory -Path $ScratchCwd -Force | Out-Null

# ---------------------------------------------------------------------------
# Propagate native exit codes (PowerShell does not fail on non-zero native exit)
# ---------------------------------------------------------------------------
function Assert-ExitCode([int]$ExpectedOk, [string]$What) {
  if ($LASTEXITCODE -ne $ExpectedOk) { return $false }
  return $true
}

# ---------------------------------------------------------------------------
# Passthrough: uninstall / repair
#
# The designed exit code (first failing target's code, or 0) is handed to the
# dispatch through $script:UninstallRepairRc so it is correct in BOTH modes --
# -Json keeps stdout a single envelope document while the PROCESS still exits
# nonzero on failure (round-3 blocker 1).
# ---------------------------------------------------------------------------
$script:UninstallRepairRc = 0
function Invoke-UninstallOrRepair([string]$Mode) {
  # --json must put exactly ONE JSON document on stdout covering all targets
  # (a results array), not one document per target concatenated. Capture each
  # target's engine JSON, then emit a single aggregate envelope.
  $results = New-Object System.Collections.Generic.List[object]
  $failed = 0
  $firstFailCode = 0
  foreach ($t in $EffectiveTargets) {
    if ($t -eq 'antigravity-cli') {
      if (-not $Project) { Fail 1 'target antigravity-cli requires -Project' }
      $script = if ($Mode -eq 'repair') { Join-Path $PkgDir 'scripts\repair.js' } else { Join-Path $PkgDir 'scripts\uninstall.js' }
      Write-Info "$Mode`: antigravity-cli (cwd=$Project)"
      $log = Join-Path $LogDir "$Mode-antigravity-cli.log"
      $out = Join-Path $LogDir "$Mode-antigravity-cli.json"
      Push-Location $Project
      # stdout -> captured file, stderr -> log. In -Json mode the captured stdout
      # is aggregated below so --json is a single document, not swallowed by the log.
      Invoke-Native { & node $script --target antigravity-cli $(if ($DryRun) {'--dry-run'}) $(if ($JsonOut) {'--json'}) 1> $out 2> $log }
      $rc = $LASTEXITCODE
      Pop-Location
    } else {
      $script = if ($Mode -eq 'repair') { Join-Path $PkgDir 'scripts\repair.js' } else { Join-Path $PkgDir 'scripts\uninstall.js' }
      Write-Info "$Mode`: $t"
      $log = Join-Path $LogDir "$Mode-$t.log"
      $out = Join-Path $LogDir "$Mode-$t.json"
      Push-Location $ScratchCwd
      Invoke-Native { & node $script --target $t $(if ($DryRun) {'--dry-run'}) $(if ($JsonOut) {'--json'}) 1> $out 2> $log }
      $rc = $LASTEXITCODE
      Pop-Location
    }
    if ($rc -ne 0) {
      $failed += 1
      if ($firstFailCode -eq 0) { $firstFailCode = $rc }
      Write-Err "$Mode failed for target $t (exit $rc); see $log"
    }
    if ($JsonOut) {
      $raw = if (Test-Path -LiteralPath $out) { Get-Content -LiteralPath $out -Raw } else { $null }
      $parsed = $null
      if ($raw) { try { $parsed = $raw | ConvertFrom-Json } catch { $parsed = $null } }
      $results.Add([ordered]@{ target = $t; exitCode = $rc; result = $parsed })
    }
  }
  if ($JsonOut) {
    $envelope = [ordered]@{
      ok = ($failed -eq 0)
      action = $Mode
      dryRun = [bool]$DryRun
      targets = $results
      exitCode = $(if ($failed -ne 0) { $firstFailCode } else { 0 })
    }
    $envelope | ConvertTo-Json -Depth 8 | Write-Output
    # The PROCESS exit code must equal the designed code in BOTH modes (the
    # envelope's exitCode carries the same value). Hand it back through a
    # script-scope variable rather than the pipeline: writing the envelope with
    # Write-Output and then returning a code would make BOTH flow to the caller,
    # so $FinalRc would become a 2-element array (envelope + code), exit would
    # coerce it to 0, and the code would leak into the captured stdout. A script
    # variable keeps stdout exactly one JSON document AND the exit code correct.
    $script:UninstallRepairRc = $firstFailCode
    return
  }
  $script:UninstallRepairRc = $(if ($failed -ne 0) { $firstFailCode } else { 0 })
}

# ---------------------------------------------------------------------------
# Main install path
# ---------------------------------------------------------------------------
$FinalRc = 0
$VerifyJsonPath = Join-Path $WorkDir 'verify.json'

if ($Subcommand -eq 'install') {
  foreach ($t in $EffectiveTargets) {
    if ($t -eq 'antigravity-cli') {
      if (-not $Project) { Fail 1 'target antigravity-cli requires -Project' }
      $cwd = $Project
    } else {
      $cwd = $ScratchCwd
    }
    $profile = ''
    if ($ProfileOverride) { $profile = $ProfileOverride } else { $profile = ProfileFor $t }
    Write-Info "installing target: $t$(if ($profile) {" (profile: $profile)"})$(if ($DryRun) {' (dry-run)'})"

    $engineArgs = @('--target', $t, '--json')
    if ($DryRun) { $engineArgs += '--dry-run' }
    if ($profile) { $engineArgs += @('--profile', $profile) }

    $errLog = Join-Path $LogDir "$t.err"
    $jsonLog = Join-Path $LogDir "$t.json"
    Push-Location $cwd
    Invoke-Native { & node (Join-Path $PkgDir 'scripts\install-apply.js') $engineArgs 1> $jsonLog 2> $errLog }
    $rcEngine = $LASTEXITCODE
    Pop-Location
    if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog | ForEach-Object { Write-Log $_ } }
    if ($rcEngine -ne 0) { Fail 5 "engine install failed for target $t (exit $rcEngine); see $errLog" }
  }

  if ($DryRun) {
    Write-Info 'dry-run complete: no files written'
    $FinalRc = 0
  } else {
    $verifyArgs = @((Join-Path $InstallerDir 'lib\verify-install.js'), '--package', $PkgDir, '--home', $env:USERPROFILE, '--targets', $TargetsCsv, '--version', $PackageVersion)
    if ($Project) { $verifyArgs += @('--project', $Project) }
    $expect = $env:ECC_EXPECT_ROLE_RUNTIME
    if ($expect) { $verifyArgs += @('--expect-role-runtime', $expect) }
    Invoke-Native { & node $verifyArgs 1> $VerifyJsonPath 2> (Join-Path $LogDir 'verify.err') }
    $verifyRc = $LASTEXITCODE
    if (Test-Path -LiteralPath (Join-Path $LogDir 'verify.err')) {
      Get-Content -LiteralPath (Join-Path $LogDir 'verify.err') | ForEach-Object { Write-Log $_ }
    }
    if ($verifyRc -ne 0) { Fail 6 "post-install verification failed (exit $verifyRc)" }
    $FinalRc = 0
  }
} elseif ($Subcommand -eq 'update') {
  $urArgs = @((Join-Path $InstallerDir 'lib\update-runner.js'), '--package', $PkgDir, '--home', $env:USERPROFILE, '--targets', $TargetsCsv, '--log-dir', $LogDir)
  if ($Project) { $urArgs += @('--project', $Project) }
  if ($DryRun) { $urArgs += '--dry-run' }
  if ($JsonOut) { $urArgs += '--json' }
  Invoke-Native { & node $urArgs }
  $FinalRc = $LASTEXITCODE
} elseif ($Subcommand -eq 'uninstall') {
  Invoke-UninstallOrRepair 'uninstall'; $FinalRc = $script:UninstallRepairRc
} elseif ($Subcommand -eq 'repair') {
  Invoke-UninstallOrRepair 'repair'; $FinalRc = $script:UninstallRepairRc
}

# ---------------------------------------------------------------------------
# Summary
#
# -Json keeps stdout a single JSON document; all human-readable logs go to
# stderr (Write-Log). -DryRun -Json emits a resolved-plan document (no verify
# ran, nothing written) so -DryRun -Json is not silent, mirroring install.sh.
# ---------------------------------------------------------------------------
if ($Subcommand -eq 'install' -and -not $DryRun -and $FinalRc -eq 0 -and (Test-Path -LiteralPath $VerifyJsonPath)) {
  $v = Get-Content -LiteralPath $VerifyJsonPath -Raw | ConvertFrom-Json
  if ($JsonOut) {
    $targets = @($v.targets | ForEach-Object {
      [ordered]@{ target = $_.target; adapterId = $_.adapterId; root = $_.root; statePath = $_.statePath; verified = $_.verified }
    })
    $out = [ordered]@{
      ok = $true
      installerVersion = $InstallerVersion
      packageVersion = $v.packageVersion
      targets = $targets
      resolver = [ordered]@{ role = $v.resolver.role; runtime = $v.resolver.runtime }
      logDir = $LogDir
      exitCode = 0
    }
    $out | ConvertTo-Json -Depth 6 | Write-Output
  } else {
    Write-Log "ECC-OPL installed successfully"
    Write-Log "  package: $($v.packageVersion)"
    foreach ($t in $v.targets) {
      Write-Log "  target $($t.target) ($($t.adapterId)): $($t.root)"
      Write-Log "    state: $($t.statePath) verified=$($t.verified)"
    }
    Write-Log "  code-reviewer -> $($v.resolver.runtime)"
    # .Count must be INSIDE the subexpression: "$(@($v.targets)).Count targets"
    # interpolated the array then the literal text ".Count targets".
    Write-Log "  verification: OK ($(@($v.targets).Count) targets)"
    Write-Log "  logs: $LogDir"
  }
} elseif ($Subcommand -eq 'install' -and $DryRun -and $JsonOut -and $FinalRc -eq 0) {
  $planTargets = @($EffectiveTargets | ForEach-Object { [ordered]@{ target = $_ } })
  $plan = [ordered]@{
    ok = $true
    dryRun = $true
    installerVersion = $InstallerVersion
    packageVersion = $PackageVersion
    targets = $planTargets
    logDir = $LogDir
    exitCode = 0
  }
  $plan | ConvertTo-Json -Depth 6 | Write-Output
}

exit $FinalRc
