#!/bin/sh
# Initialize a single-server Hours installation. Run with sh on the Docker host.
set -eu
if [ "$#" -ne 2 ]; then
  echo 'Usage: sh deploy/setup.sh hours.example.com you@example.com' >&2
  exit 2
fi
domain=$1
email=$2
case "$domain" in
  ''|*[!a-zA-Z0-9.-]*|.*|*.) echo 'Enter a hostname without a scheme, port, or path.' >&2; exit 2 ;;
esac
case "$email" in
  ?*@?*.?*) ;;
  *) echo 'Enter an email address for the first account.' >&2; exit 2 ;;
esac
cd "$(dirname "$0")"
docker compose version >/dev/null
if [ -f .env ]; then
  if ! grep -Fxq "HOURS_DOMAIN=$domain" .env; then
    echo 'An existing deploy/.env uses a different hostname. Check that file before continuing.' >&2
    exit 1
  fi
else
  umask 077
  tmp=$(mktemp ./.hours-env.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  db_admin=$(openssl rand -hex 32)
  db_app=$(openssl rand -hex 32)
  secret=$(openssl rand -base64 32)
  {
    printf 'HOURS_DOMAIN=%s\n' "$domain"
    printf 'POSTGRES_PASSWORD=%s\nHOURS_DB_PASSWORD=%s\nSECRET_KEY=%s\n' "$db_admin" "$db_app" "$secret"
  } > "$tmp"
  # Atomic creation prevents concurrent starts from replacing each other's keys.
  ln "$tmp" .env
  rm -f "$tmp"
  trap - EXIT
fi
compose() { docker compose --env-file .env -f docker-compose.yml "$@"; }
compose up -d --build --wait
accounts=$(compose exec -T server hours user list)
if printf '%s\n' "$accounts" | awk -v addr="$email" 'tolower($1)==tolower(addr){found=1} END{exit !found}'; then
  echo 'This account already exists. Use its current password.'
else
  compose exec -T server hours user add "$email"
fi
printf 'Open https://%s and sign in with %s.\n' "$domain" "$email"
