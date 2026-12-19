#!/usr/bin/env sh
# Build the dashboard and copy it into the server package (served at "/").
set -eu
cd "$(dirname "$0")/.."

(cd web && npm run build)
rm -rf server/src/mlboard_server/static
cp -r web/dist server/src/mlboard_server/static
echo "copied web/dist -> server/src/mlboard_server/static"
