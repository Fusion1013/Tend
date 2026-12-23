#!/usr/bin/env bash
# Runs on the server: builds the version in this folder and starts it.
# If it doesn't become healthy, the previous version is started again.
set -euo pipefail
cd "$(dirname "$0")"
chmod +x ./*.sh # Git on Windows doesn't store this

if [ -z "$(sed -n 's/^NTFY_TOKEN=//p' .env 2>/dev/null)" ]; then
  echo "::error::The code is on the server, but Tend isn't set up yet. Run infra/setup.sh there once. See README.md."
  exit 1
fi

old=$(docker image inspect -f '{{.Id}}' tend:local 2>/dev/null || true)
docker compose build app # when this fails, the running version is untouched
new=$(docker image inspect -f '{{.Id}}' tend:local)
if docker compose up -d --wait --wait-timeout 180 --remove-orphans; then
  # Remove only the image this one replaced
  [ -z "$old" ] || [ "$old" = "$new" ] || docker image rm "$old" >/dev/null 2>&1 || true
  echo "Tend is deployed."
  exit 0
fi

docker compose logs --tail 40 app worker || true
if [ -n "$old" ]; then
  docker tag "$old" tend:local
  docker compose up -d --wait --wait-timeout 180 && echo "The previous version is running again."
  [ "$old" = "$new" ] || docker image rm "$new" >/dev/null 2>&1 || true
fi
echo "::error::The new version didn't start."
exit 1
