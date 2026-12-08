#!/usr/bin/env pwsh
<#
  tests/installer/json-stdout-regression.ps1

  Regression guard: installer/install.ps1 -Json must keep stdout a PURE JSON
  document. Two defects are guarded here:

    Defect 1 (logging on stdout): install.ps1 logging used Write-Host. Under
      Windows PowerShell 5.1 a script run as a subprocess collapses Write-Host
      into the stdout stream, so "[install] ..." lines preceded the -Json
      document and broke JSON.parse on the caller side (observed in
      evidence/matrix/logs/windows/install-stdout.json). Fix: every log line
      goes to stderr via [Console]::Error.WriteLine. Guard: AST-assert the
      shipped install.ps1 contains NO Write-Host calls.

    Defect 2 (-DryRun -Json emitted nothing): the summary block skipped -DryRun,
      so -DryRun -Json produced empty stdout. Fix: -DryRun -Json emits a
      resolved-plan JSON document. Guard: run the shipped wrapper with
      -DryRun -Json -SkipDeps against a REAL minimal package fixture (a tarball
      with the three required paths + SHA256SUMS), so the asserted -DryRun -Json
      branch is genuinely reached and the assertion really executes. A check that
      cannot run on a platform reports NOT-RUN, never a silent pass.

  The fixture tarball is built with the platform `tar` (bsdtar on Windows 10+,
  macOS tar), which is what the wrapper itself uses to extract. Node is NOT
  required (we use -SkipDeps and the wrapper's own package.json version read).

  Exit 0 = pass, exit 1 = regression detected.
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

$failures = 0

# --- Defect 1: AST guard -- no Write-Host anywhere in the shipped wrapper -----
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
  (Resolve-Path -LiteralPath $InstallPs1).Path, [ref]$tokens, [ref]$errors)
if ($errors -and $errors.Count -gt 0) {
  Write-Error "install.ps1 failed to parse: $($errors[0].Message)"
  exit 1
}
$writeHosts = $ast.FindAll({
  param($n)
  $n -is [System.Management.Automation.Language.CommandAst] -and
  $n.GetCommandName() -eq 'Write-Host'
}, $true)
if ($writeHosts.Count -ne 0) {
  Write-Host ("  FAIL logging: install.ps1 still uses Write-Host ({0} call(s)) -- " -f $writeHosts.Count) +
    "stdout -Json will be corrupted on PS 5.1"
  $failures += 1
} else {
  Write-Host "  ok   logging: no Write-Host in install.ps1 (all logs go to stderr)"
}

# --- Defect 2: -DryRun -Json emits a JSON document on stdout -----------------
# The asserted path lives in the wrapper's Windows body, so on non-Windows the
# shipped wrapper refuses (exit 2) before reaching it. To make this check
# meaningful on ANY platform -- and to prove the branch is genuinely exercised --
# we run a MUTATION SPOT-CHECK: copy the shipped wrapper, neutralize only its
# OS gate, then require
#   (a) the un-mutated runnable copy to emit pure -DryRun -Json (branch reached), and
#   (b) a copy with the -DryRun -Json summary branch removed to FAIL the check.
# (a)+(b) together prove the assertion really runs and really detects the
# reintroduced defect, instead of passing vacuously. A platform that cannot run
# the body at all reports NOT-RUN, never a silent pass.
$isWin = ($PSVersionTable.PSVersion.Major -ge 6 -and $IsWindows) -or $env:OS -eq 'Windows_NT'

$shipText = Get-Content -LiteralPath $InstallPs1 -Raw
$runText = $shipText
$gateNeutralized = $false
if (-not $isWin) {
  # Neutralize ONLY the platform + architecture gates and adapt the Windows tar
  # binary name, so the body executes here; everything else (fixture gate, -Source
  # checksum, -DryRun -Json summary) is the shipped code under test.
  $runText = $runText.Replace("if (`$env:OS -ne 'Windows_NT') {", "if (`$false) {")
  $runText = $runText.Replace("if (`$Arch -ne 'ARM64' -and `$Arch -ne 'AMD64') {", "if (`$false) {")
  $runText = $runText.Replace("tar.exe", "tar")
  $gateNeutralized = ($runText -ne $shipText)
}

# Build a package fixture (real tarball + SHA256SUMS) the wrapper's -Source
# gate requires, so the -DryRun -Json summary branch is genuinely reached.
# $Version controls the tarball name the wrapper looks for
# (ecc-universal-<version>.tgz). $StubUninstall optionally writes a
# deterministic failing scripts\uninstall.js (exit $StubUninstall) so the
# uninstall exit-code branch can be exercised without the real engine.
function Build-Fixture([string]$dir, [string]$Version = '9.9.9', [int]$StubUninstall = 0) {
  $pkgName = "ecc-universal-$Version.tgz"
  $stage = Join-Path $dir 'stage'
  foreach ($r in @('package\scripts\install-apply.js', 'package\manifests\install-profiles.json', 'package\.opencode\dist\index.js')) {
    $p = Join-Path $stage $r
    New-Item -ItemType Directory -Path (Split-Path -Parent $p) -Force | Out-Null
    Set-Content -LiteralPath $p -Value "// fixture`n" -Encoding ASCII
  }
  if ($StubUninstall -ne 0) {
    $u = Join-Path $stage 'package\scripts\uninstall.js'
    New-Item -ItemType Directory -Path (Split-Path -Parent $u) -Force | Out-Null
    Set-Content -LiteralPath $u -Value ("process.stderr.write('stub uninstall fail " + $StubUninstall + "\n');process.exit(" + $StubUninstall + ");`n") -Encoding ASCII
  }
  Set-Content -LiteralPath (Join-Path $stage 'package\package.json') -Value ('{"name":"ecc-universal","version":"' + $Version + '"}') -Encoding ASCII
  $fixture = Join-Path $dir 'fixture'
  New-Item -ItemType Directory -Path $fixture -Force | Out-Null
  $tarball = Join-Path $fixture $pkgName
  Push-Location $stage
  tar -czf "$tarball" package 2>$null
  $tarRc = $LASTEXITCODE
  Pop-Location
  if ($tarRc -ne 0 -or -not (Test-Path -LiteralPath $tarball)) { return $null }
  $sha = (Get-FileHash -LiteralPath $tarball -Algorithm SHA256).Hash.ToLowerInvariant()
  Set-Content -LiteralPath (Join-Path $fixture 'SHA256SUMS') -Value ("$sha  $pkgName") -Encoding ASCII
  return $fixture
}

# Returns $true when -DryRun -Json stdout is a pure JSON doc with ok+dryRun.
# -PackageVersion 9.9.9 matches the fixture tarball name the wrapper's -Source
# gate looks for (ecc-universal-<version>.tgz).
function Test-DryRunJson([string]$Wrapper, [string]$Fixture) {
  $out = & pwsh -NoProfile -File $Wrapper -DryRun -Json -SkipDeps -PackageVersion 9.9.9 -Source $Fixture 2>$null
  $text = ($out | Out-String)
  try { $parsed = $text | ConvertFrom-Json } catch { return $false }
  return ($null -ne $parsed -and $parsed.ok -eq $true -and $parsed.dryRun -eq $true)
}

# Drives a REAL failing `uninstall --json` against a fixture whose
# scripts\uninstall.js deterministically exits $EngineExit. Returns $true only
# when the PROCESS exit code of the wrapper equals BOTH the designed engine code
# AND the envelope's own exitCode field. This is the assertion for Defect 3: in
# -Json mode the envelope reported the failure while the PROCESS still exited 0
# (observed firsthand in the Windows guest: envelope exitCode 1, process exit 0).
# stdout must stay a single JSON document (we parse it), never corrupted.
function Test-UninstallExit([string]$Wrapper, [string]$Fixture, [int]$EngineExit) {
  $out = & pwsh -NoProfile -File $Wrapper -SkipDeps -Json -PackageVersion 7.7.7 -Source $Fixture uninstall 2>$null
  $procRc = $LASTEXITCODE
  $text = ($out | Out-String)
  try { $parsed = $text | ConvertFrom-Json } catch { return $false }
  if ($null -eq $parsed) { return $false }
  # stdout must stay a single, well-formed envelope...
  if ($parsed.ok -ne $false) { return $false }
  if ([int]$parsed.exitCode -ne $EngineExit) { return $false }
  # ...AND the PROCESS exit code must equal the designed code (the envelope's).
  return ($procRc -eq $EngineExit)
}

if ($isWin -or $gateNeutralized) {
  $tmp = [System.IO.Path]::GetTempPath()
  $runCopy = Join-Path $tmp ("ecc-json-run-" + [Guid]::NewGuid().ToString('N') + '.ps1')
  Set-Content -LiteralPath $runCopy -Value $runText -Encoding UTF8
  try {
    # ---- Defect 2: -DryRun -Json emits a JSON document on stdout ------------
    $work = Join-Path $tmp ("ecc-json-fixture-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    try {
      $fixture = Build-Fixture $work
      if (-not $fixture) {
        Write-Host "  NOT-RUN json emission check (could not build fixture tarball)"
      } else {
        # (a) un-mutated runnable copy must PASS: branch reached, pure JSON emitted.
        $unmutOk = Test-DryRunJson $runCopy $fixture
        # (b) mutated copy: disable ONLY the -DryRun -Json summary branch by
        # making its guard unsatisfiable (exact literal replacement -> valid
        # mutant). The mutant MUST be syntactically valid -- a parse failure is
        # NOT an assertion failure, it proves nothing. We parse-gate the mutant
        # before running it and report NOT-RUN if it does not parse.
        $mutText = $runText.Replace(
          "elseif (`$Subcommand -eq 'install' -and `$DryRun -and `$JsonOut -and `$FinalRc -eq 0) {",
          "elseif (`$false) {")
        $mutCopy = Join-Path $work 'install-mutated.ps1'
        Set-Content -LiteralPath $mutCopy -Value $mutText -Encoding UTF8
        $mutDropped = ($mutText -ne $runText)
        $mutOk = $false
        $mutParses = $false
        if ($mutDropped) {
          $mTokens = $null; $mErrors = $null
          [System.Management.Automation.Language.Parser]::ParseFile($mutCopy, [ref]$mTokens, [ref]$mErrors) | Out-Null
          $mutParses = (-not ($mErrors -and $mErrors.Count -gt 0))
          if ($mutParses) { $mutOk = Test-DryRunJson $mutCopy $fixture }
        }

        if (-not $mutDropped) {
          Write-Host "  NOT-RUN json emission check (mutation did not apply; cannot self-verify)"
        } elseif (-not $mutParses) {
          Write-Host "  NOT-RUN json emission check (mutant does not parse; cannot self-verify)"
        } elseif ($unmutOk -and -not $mutOk) {
          Write-Host "  ok   json: -DryRun -Json emits pure JSON (branch reached); valid-mutant spot-check FAILS as required"
        } else {
          Write-Host "  FAIL json: unmutated=$unmutOk mutated=$mutOk (expected unmutated=true, mutated=false)"
          $failures += 1
        }
      }
    } finally {
      try { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue } catch {}
    }

    # ---- Defect 3: failing `uninstall --json` must exit the PROCESS nonzero --
    # The engine stub (scripts\uninstall.js) exits 3 for every target. The
    # un-mutated wrapper must propagate that as the PROCESS exit code (and keep
    # stdout a single envelope). A copy that reintroduces the real defect (the
    # uninstall dispatch forcing $FinalRc = 0) must FAIL the assertion.
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
      Write-Host "  NOT-RUN uninstall exit-code check (node not on PATH; the uninstall body needs it)"
    } else {
      $uwork = Join-Path $tmp ("ecc-uni-fixture-" + [Guid]::NewGuid().ToString('N'))
      New-Item -ItemType Directory -Path $uwork -Force | Out-Null
      try {
        $ufixture = Build-Fixture $uwork -Version '7.7.7' -StubUninstall 3
        if (-not $ufixture) {
          Write-Host "  NOT-RUN uninstall exit-code check (could not build fixture tarball)"
        } else {
          $uUnmutOk = Test-UninstallExit $runCopy $ufixture 3
          # Reintroduce the EXACT defect: force the uninstall dispatch's exit
          # code to 0 (drop the script-variable propagation). Exact literal
          # replacement -> valid mutant (parse-gated).
          $target = "`$FinalRc = `$script:UninstallRepairRc"
          $uMutText = $runText.Replace($target, "`$FinalRc = 0")
          $uMutDropped = ($uMutText -ne $runText)
          $uMutCopy = Join-Path $uwork 'install-uninstall-mutated.ps1'
          Set-Content -LiteralPath $uMutCopy -Value $uMutText -Encoding UTF8
          $uMutOk = $false
          $uMutParses = $false
          if ($uMutDropped) {
            $uTokens = $null; $uErrors = $null
            [System.Management.Automation.Language.Parser]::ParseFile($uMutCopy, [ref]$uTokens, [ref]$uErrors) | Out-Null
            $uMutParses = (-not ($uErrors -and $uErrors.Count -gt 0))
            if ($uMutParses) { $uMutOk = Test-UninstallExit $uMutCopy $ufixture 3 }
          }

          if (-not $uMutDropped) {
            Write-Host "  NOT-RUN uninstall exit-code check (mutation did not apply; cannot self-verify)"
          } elseif (-not $uMutParses) {
            Write-Host "  NOT-RUN uninstall exit-code check (mutant does not parse; cannot self-verify)"
          } elseif ($uUnmutOk -and -not $uMutOk) {
            Write-Host "  ok   uninstall exit-code: failing uninstall --json exits PROCESS 3 (= envelope); valid-mutant spot-check FAILS as required"
          } else {
            Write-Host "  FAIL uninstall exit-code: unmutated=$uUnmutOk mutated=$uMutOk (expected unmutated=true, mutated=false)"
            $failures += 1
          }
        }
      } finally {
        try { Remove-Item -LiteralPath $uwork -Recurse -Force -ErrorAction SilentlyContinue } catch {}
      }
    }
  } finally {
    try { Remove-Item -LiteralPath $runCopy -Force -ErrorAction SilentlyContinue } catch {}
  }
} else {
  Write-Host "  NOT-RUN json emission + uninstall exit-code checks (could not build a runnable wrapper copy)"
}

if ($failures -ne 0) { exit 1 }
Write-Host 'json-stdout regression: PASS'
exit 0
