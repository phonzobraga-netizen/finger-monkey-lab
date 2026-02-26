param(
  [Parameter(Mandatory = $true)][string]$Source,
  [switch]$AcceptLicense
)

if (-not $AcceptLicense.IsPresent) {
  Write-Error "You must pass -AcceptLicense to import seed data."
  exit 1
}

node (Join-Path $PSScriptRoot "import-seed-dataset.js") --source $Source --accept-license
