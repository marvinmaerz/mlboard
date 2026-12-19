# Build the dashboard and copy it into the server package (served at "/").
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$static = Join-Path $root 'server/src/mlboard_server/static'

Push-Location (Join-Path $root 'web')
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
} finally { Pop-Location }

if (Test-Path $static) { Remove-Item -Recurse -Force $static }
Copy-Item -Recurse (Join-Path $root 'web/dist') $static
Write-Host "copied web/dist -> $static"
