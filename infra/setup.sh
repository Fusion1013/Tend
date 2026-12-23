#!/usr/bin/env bash
# First-time setup on the server. Safe to run again: existing secrets are kept.
#   ./setup.sh https://tend.example.com https://ntfy.example.com [caddy-docker-network]
# Different ports: APP_PORT=4000 NTFY_PORT=4001 ./setup.sh ...
set -euo pipefail
cd "$(dirname "$0")"

if [ $# -lt 2 ]; then sed -n '2,4p' "$0"; exit 1; fi
app_url=${1%/}; ntfy_url=${2%/}; network=${3:-}
for u in "$app_url" "$ntfy_url"; do
  [[ $u =~ ^https?://[^/]+$ ]] || { echo "Not a valid address: $u"; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "This user can't use Docker. Is it in the docker group? Log in again after adding it."; exit 1; }
if [ -n "$network" ]; then
  docker network inspect "$network" >/dev/null 2>&1 || { echo "Docker network '$network' not found. See: docker network ls"; exit 1; }
fi

[ -f .env ] || { umask 077; cp .env.example .env; }
get() { sed -n "s/^$1=//p" .env; }
put() { sed -i "s|^$1=.*|$1=$2|" .env; }
random() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

put PUBLIC_ORIGIN "$app_url"
put NTFY_PUBLIC_URL "$ntfy_url"
[ -z "${APP_PORT:-}" ] || put APP_PORT "$APP_PORT"
[ -z "${NTFY_PORT:-}" ] || put NTFY_PORT "$NTFY_PORT"
put CADDY_NETWORK "$network"
if [ -n "$network" ]; then put COMPOSE_FILE docker-compose.yml:docker-compose.caddy.yml; else put COMPOSE_FILE docker-compose.yml; fi
[ -n "$(get SETUP_TOKEN)" ] || put SETUP_TOKEN "$(random 8)"
[ -n "$(get NTFY_TOPIC)" ] || put NTFY_TOPIC "tend-$(random 8)"

mkdir -p backups
docker compose build app
docker compose run --rm --no-deps --user root --entrypoint chown worker node:node /backups
docker compose up -d ntfy

phone_password=""
if [ -z "$(get NTFY_TOKEN)" ]; then
  topic=$(get NTFY_TOPIC)
  ntfy() { docker compose exec -T -e NTFY_PASSWORD="${pw:-}" ntfy ntfy "$@"; }
  for _ in $(seq 30); do ntfy user list >/dev/null 2>&1 && break; sleep 1; done
  phone_password=$(random 8)
  # Two users: Tend may only send, the phone may only read.
  pw=$(random 24) ntfy user add --ignore-exists tend >/dev/null 2>&1
  pw=$phone_password ntfy user add --ignore-exists phone >/dev/null 2>&1
  ntfy access tend "$topic" write-only >/dev/null 2>&1
  ntfy access phone "$topic" read-only >/dev/null 2>&1
  token=$(ntfy token add tend 2>&1 | grep -oE 'tk_[a-z0-9]+' | head -1)
  [ -n "$token" ] || { echo "Could not create the ntfy token"; exit 1; }
  put NTFY_TOKEN "$token"
fi
docker compose up -d --wait

if [ -n "$network" ]; then app_target=tend-app:3000; ntfy_target=tend-ntfy:80
else app_target=127.0.0.1:$(get APP_PORT); ntfy_target=127.0.0.1:$(get NTFY_PORT); fi
cat <<EOF

Tend is running. Add this to your Caddyfile and reload Caddy:

${app_url#*://} {
    reverse_proxy $app_target
}
${ntfy_url#*://} {
    reverse_proxy $ntfy_target
}

Then open $app_url
  Setup code: $(get SETUP_TOKEN)
EOF
[ -z "$phone_password" ] || cat <<EOF

In the ntfy app on your iPhone:
  Server:   $ntfy_url
  Topic:    $(get NTFY_TOPIC)
  User:     phone
  Password: $phone_password   (shown only now)
EOF
