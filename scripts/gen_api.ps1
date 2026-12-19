# Regenerate web/openapi.json and web/src/api/schema.d.ts from the server.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

Push-Location $root
try {
    uv run python -m mlboard_server.export_openapi web/openapi.json
    if ($LASTEXITCODE -ne 0) { throw "export_openapi failed" }
    Push-Location web
    try {
        npm run gen:api
        if ($LASTEXITCODE -ne 0) { throw "openapi-typescript failed" }
    } finally { Pop-Location }
} finally { Pop-Location }
