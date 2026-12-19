#!/usr/bin/env sh
# Regenerate web/openapi.json and web/src/api/schema.d.ts from the server.
set -eu
cd "$(dirname "$0")/.."

uv run python -m mlboard_server.export_openapi web/openapi.json
(cd web && npm run gen:api)
