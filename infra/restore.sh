#!/usr/bin/env bash
# Replaces the database with a backup. The current one is kept inside the data volume.
#   ./restore.sh backups/tend-2026-12-23.db
set -euo pipefail
cd "$(dirname "$0")"
[ $# -eq 1 ] && [ -f "$1" ] || { sed -n '2,3p' "$0"; ls -1 backups/*.db 2>/dev/null || true; exit 1; }
file=$(realpath "$1")
docker compose stop app worker
# Start again even when the restore fails: the old database is then still in place.
trap 'docker compose up -d --wait' EXIT
docker compose run --rm --no-deps -v "$file:/restore.db:ro" app node dist/restore.js /restore.db
