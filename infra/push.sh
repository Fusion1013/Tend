#!/usr/bin/env bash
# Used by the GitHub workflow: copies this checkout to the server, then runs deploy.sh there.
# On the server, infra/.env and infra/backups are kept. Other files that aren't in the repository are removed.
set -euo pipefail
cd "$(dirname "$0")/.."

for name in SSH_PRIVATE_KEY SSH_KNOWN_HOSTS SSH_HOST SSH_USER; do
  [ -n "${!name:-}" ] || { echo "::error::The GitHub secret $name is missing. See README.md."; exit 1; }
done
port=${SSH_PORT:-22}; path=${DEPLOY_PATH:-/opt/tend}; path=${path%/}
[[ $path =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "::error::DEPLOY_PATH must be a full path without spaces."; exit 1; }

keys=$(mktemp -d); trap 'rm -rf "$keys"' EXIT
(umask 077; printf '%s\n' "$SSH_PRIVATE_KEY" | tr -d '\r' > "$keys/key")
printf '%s\n' "$SSH_KNOWN_HOSTS" | tr -d '\r' > "$keys/hosts"
# Only the given host key is trusted, so nobody can pose as the server.
ssh=(ssh -p "$port" -i "$keys/key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20
     -o ServerAliveInterval=30 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$keys/hosts")
server="$SSH_USER@$SSH_HOST"

# Copying removes unknown files, so refuse a folder that holds something other than Tend.
"${ssh[@]}" "$server" "bash -s -- '$path'" <<'REMOTE'
set -euo pipefail
command -v rsync >/dev/null || { echo "::error::Install rsync on the server."; exit 1; }
docker compose version >/dev/null && docker info >/dev/null 2>&1 || { echo "::error::This user can't use Docker on the server."; exit 1; }
mkdir -p "$1"
if [ -n "$(ls -A "$1")" ] && ! grep -qs '^name: tend$' "$1/infra/docker-compose.yml"; then
  echo "::error::$1 on the server has other files in it. Choose another DEPLOY_PATH."; exit 1
fi
REMOTE

rsync -rlptz --delete --exclude=/.git --exclude=/infra/.env --exclude=/infra/backups \
  -e "${ssh[*]}" ./ "$server:$path/"
"${ssh[@]}" "$server" "bash '$path/infra/deploy.sh'"
