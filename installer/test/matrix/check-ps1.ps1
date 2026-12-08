#Requires -Version 5.1
<#
 installer/test/matrix/check-ps1.ps1

 PowerShell parse gate: parses a .ps1 file and fails (exit 1) if the parser
 reports any errors. Run on the host under pwsh and inside the Windows guest
 under 5.1 to catch 7-only syntax and typos without a Windows boot.

 Usage: pwsh -NoProfile -File installer/test/matrix/check-ps1.ps1 <path.ps1>
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Path
)

if (-not (Test-Path -LiteralPath $Path)) {
  Write-Error "check-ps1: file not found: $Path"
  exit 1
}

$tokens = $null
$errors = $null
$null = [System.Management.Automation.Language.Parser]::ParseFile(
  (Resolve-Path -LiteralPath $Path).Path, [ref]$tokens, [ref]$errors)

if ($errors -and $errors.Count -gt 0) {
  Write-Host "[check-ps1] PARSE ERRORS in $Path" -ForegroundColor Red
  foreach ($e in $errors) {
    Write-Host ("  line {0}: {1}" -f $e.Extent.StartLineNumber, $e.Message)
  }
  exit 1
}

Write-Host "[check-ps1] OK: $Path parses clean"
exit 0
