#Requires -Version 5.1
<#
.SYNOPSIS
  Ensure local on-prem ERP is up, issue a reset link, verify it, open the reset page.

.EXAMPLE
  .\deploy\onprem\reset-password.ps1
  .\deploy\onprem\reset-password.ps1 -Email you@company.com
  .\deploy\onprem\reset-password.ps1 -Email you@company.com -NoOpen
#>
param(
  [string]$Email = $(if ($env:ONPREM_RESET_EMAIL) { $env:ONPREM_RESET_EMAIL } else { "santhosh.hs@justxsystems.com" }),
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$nodeScript = Join-Path $scriptDir "reset-password.mjs"

$argsList = @($nodeScript, "--email", $Email)
if ($NoOpen) { $argsList += "--no-open" }

& node @argsList
exit $LASTEXITCODE
