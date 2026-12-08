#!/usr/bin/env pwsh
<#
  tests/installer/native-stderr-regression.ps1

  Regression guard for the Windows PowerShell 5.1 NativeCommandError defect in
  installer/install.ps1.

  Background: under $ErrorActionPreference = 'Stop', PowerShell 5.1 promotes the
  FIRST stderr line of a native command into a terminating NativeCommandError.
  Native tools write routine output to stderr even on success (npm emits
  "npm notice"), so a bare native call could abort install.ps1 with an undesigned
  exit code (observed as exit 1) before $LASTEXITCODE is ever checked.

  install.ps1 now routes every native invocation through Invoke-Native, which
  runs the command with $ErrorActionPreference temporarily 'Continue' so stderr
  is never promoted; callers decide success/failure from $LASTEXITCODE.

  This harness extracts the REAL Invoke-Native function body out of
  installer/install.ps1 (via the PowerShell AST, no execution of the wrapper)
  and exercises it against stub native commands:
    Case A: stub writes notices to stderr, exits 0   -> must NOT throw; rc == 0
    Case B: stub writes to stderr, exits non-zero    -> must NOT throw; rc == that code
  The caller (not the helper) maps rc onto the designed exit codes.

  Exit 0 = pass, exit 1 = regression detected.
  Runs under any PowerShell (5.1 or 7+); the guard is most meaningful on 5.1
  where the underlying stderr-termination actually occurs.
#>

param(
  [Parameter(Mandatory = $true)][string]$InstallPs1
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not (Test-Path -LiteralPath $InstallPs1)) {
  Write-Error "install.ps1 not found: $InstallPs1"
  exit 1
}

# --- Extract the shipped Invoke-Native function definition via the AST --------
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
  (Resolve-Path -LiteralPath $InstallPs1).Path, [ref]$tokens, [ref]$errors)
if ($errors -and $errors.Count -gt 0) {
  Write-Error "install.ps1 failed to parse: $($errors[0].Message)"
  exit 1
}
$fn = $ast.FindAll({
  param($n)
  $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
  $n.Name -eq 'Invoke-Native'
}, $true) | Select-Object -First 1
if (-not $fn) {
  Write-Error "Invoke-Native function not found in $InstallPs1 -- the PS 5.1 stderr fix is missing"
  exit 1
}
# Define the exact shipped function body in this session.
Invoke-Expression $fn.Extent.Text

# --- Build a stub native command ---------------------------------------------
# A real executable (not a PowerShell function) so $LASTEXITCODE is set and the
# native stderr path is exercised. Writes a notice to stderr, exits with $rc.
$stubDir = Join-Path ([System.IO.Path]::GetTempPath()) ("ecc-native-stub-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stubDir -Force | Out-Null
$stub = Join-Path $stubDir 'ecc-stub.sh'
@'
#!/bin/sh
echo "stub: routine native notice on stderr" >&2
exit "${STUB_RC:-0}"
'@ | Set-Content -LiteralPath $stub -NoNewline
& chmod +x $stub

function Invoke-Stub([int]$Rc) {
  $env:STUB_RC = [string]$Rc
  # Invoke through the shipped helper exactly as install.ps1 does.
  Invoke-Native { & $stub }
}

$failures = 0

# --- Case A: stderr + exit 0 must NOT abort ----------------------------------
# Contract: Invoke-Native does not return the exit code (so capture-output call
# sites are not polluted); callers read $LASTEXITCODE after the call, exactly as
# install.ps1 does. The regression being guarded is the THROW: under
# $ErrorActionPreference='Stop', PowerShell 5.1 promotes the stub's stderr line
# into a terminating NativeCommandError, aborting with an undesigned exit.
try {
  $ErrorActionPreference = 'Stop'   # the condition that triggers PS 5.1 promotion
  Invoke-Stub 0
  if ($LASTEXITCODE -ne 0) {
    Write-Host "  FAIL Case A: stub exit 0 but LASTEXITCODE=$LASTEXITCODE"
    $failures += 1
  } else {
    Write-Host "  ok   Case A: stderr notice + exit 0 did not abort (LASTEXITCODE=0)"
  }
} catch {
  Write-Host "  FAIL Case A: native stderr terminated the wrapper: $($_.Exception.Message)"
  $failures += 1
}

# --- Case B: exit non-zero must surface as that code (caller maps to design) -
try {
  $ErrorActionPreference = 'Stop'
  Invoke-Stub 7
  if ($LASTEXITCODE -ne 7) {
    Write-Host "  FAIL Case B: stub exit 7 but LASTEXITCODE=$LASTEXITCODE"
    $failures += 1
  } else {
    Write-Host "  ok   Case B: non-zero exit surfaced as LASTEXITCODE=7 (caller maps to designed code)"
  }
} catch {
  Write-Host "  FAIL Case B: native stderr terminated the wrapper: $($_.Exception.Message)"
  $failures += 1
}

# --- Cleanup -----------------------------------------------------------------
try { Remove-Item -LiteralPath $stubDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}

if ($failures -ne 0) { exit 1 }
Write-Host 'native-stderr regression: PASS'
exit 0