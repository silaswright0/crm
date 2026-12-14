#!/usr/bin/env bash
# A tiny, temporary staging copy of MusterLog on the same server, for trying a branch before it goes
# live. One app container capped at 128 MB of memory (about 76 MB idle); no Postgres of its own.
#
#   bash deploy/staging.sh setup             once: address, password, settings, its database
#   bash deploy/staging.sh deploy [branch]   build and start a branch (default main)
#   bash deploy/staging.sh status            whether it runs, which commit, memory in use
#   bash deploy/staging.sh logs [since]      follow its log (default the last hour)
#   bash deploy/staging.sh stop              stop it (frees its memory); data stays
#   bash deploy/staging.sh reset             wipe its data (asks first)
#   bash deploy/staging.sh down              between tests: stop, wipe its data, remove its image
#                                            (frees memory and disk); "deploy" brings it back
#   bash deploy/staging.sh remove            retire it for good (asks first)
#
# Run from the live project folder (~/crm). The code sits beside it in ../crm-staging, a git worktree
# of this repository (no second clone). Its data is a separate database, musterlog_staging, in the
# live Postgres, under its own login, which cannot connect to the live book's database. STAGING=1
# makes it send no mail and no posts (they go to its log), keep out of search engines, and let any
# book switch to Pro for free. Caddy serves it at STAGING_URL behind a password, except the webhook,
# calendar and health links, so booking pages and calendar apps can still reach it.
set -euo pipefail
cd "$(dirname "$0")/.."
live="$PWD"
dir="$(dirname "$live")/crm-staging"
url="http://127.0.0.1:3001"

get() { grep -E "^$1=" "$2" 2>/dev/null | tail -n 1 | cut -d= -f2- || true; }
in_staging() { (cd "$dir" && "$@"); }
live_psql() { docker compose exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U busyns -d busyns "$@"; }
need_setup() { [[ -f "$dir/.env" ]] || { echo "No staging yet. Run: bash deploy/staging.sh setup" >&2; exit 1; }; }

# Compose for staging: the file from this (live) checkout, so any branch can be deployed, building
# the code in ../crm-staging and joining the live Postgres's network.
staging_compose() {
  local pg network
  pg=$(docker compose ps -q postgres)
  [[ -n "$pg" ]] || { echo "The live Postgres is not running (docker compose up -d)." >&2; exit 1; }
  network=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{"\n"}}{{end}}' "$pg" | head -n 1)
  LIVE_NETWORK="$network" docker compose -f "$live/deploy/staging.compose.yml" --project-directory "$dir" --env-file "$dir/.env" "$@"
}

# Its own login and database. The login can only reach musterlog_staging: connecting to any other
# database (the live book's among them) is closed to everyone but that database's owner.
ensure_database() {
  live_psql -v pw="$(get STAGING_DB_PASSWORD "$dir/.env")" <<'SQL'
select format('create role musterlog_staging login connection limit 4 password %L', :'pw')
  where not exists (select from pg_roles where rolname = 'musterlog_staging') \gexec
select format('alter role musterlog_staging password %L', :'pw') \gexec
select 'create database musterlog_staging owner musterlog_staging'
  where not exists (select from pg_database where datname = 'musterlog_staging') \gexec
select format('revoke connect on database %I from public', datname) from pg_database
  where datname not in ('musterlog_staging', 'template0', 'template1') \gexec
SQL
}

drop_database() { live_psql -c "drop database if exists musterlog_staging with (force);"; }

remove_image() {
  docker image rm crm-staging-web >/dev/null 2>&1 || true
  # Only build cache no image uses; live's own images are untouched.
  docker builder prune -f >/dev/null 2>&1 || true
}

hash_password() {
  if command -v caddy >/dev/null; then caddy hash-password --plaintext "$1"
  else docker run --rm caddy:2 caddy hash-password --plaintext "$1"; fi
}

setup() {
  app_url=$(get APP_URL .env)
  [[ "$app_url" == https://* ]] || { echo "Run this from the live project folder (APP_URL must be https in .env)." >&2; exit 1; }
  app_host="${app_url#https://}"; app_host="${app_host%%/*}"
  suggested="staging.${app_host#*.}"
  read -r -p "Staging address [$suggested]: " host
  host="${host:-$suggested}"; host="${host#https://}"; host="${host%%/*}"
  [[ "$host" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "That does not look like a domain name." >&2; exit 1; }

  if [[ ! -d "$dir" ]]; then
    git fetch --quiet origin
    git worktree add --quiet --detach "$dir" origin/main
  fi

  if [[ ! -f "$dir/.env" ]]; then
    (
      umask 077
      cat > "$dir/.env" <<ENV
# Staging settings, written by deploy/staging.sh. Not the live .env: its own secrets and database.
APP_URL=https://$host
AUTH_SECRET=$(openssl rand -hex 32)
SECRETS_KEY=$(openssl rand -hex 32)
STAGING_DB_PASSWORD=$(openssl rand -hex 24)
LEGAL_NAME=$(get LEGAL_NAME .env)
CONTACT_EMAIL=$(get CONTACT_EMAIL .env)
# Mail is left out on purpose. To try payments, add Stripe *test* keys (STRIPE_SECRET_KEY=sk_test_...).
ENV
    )
    echo "Wrote $dir/.env"
  fi
  ensure_database

  if [[ -z "$(get STAGING_AUTH_HASH .env)" ]]; then
    password=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
    hash=$(hash_password "$password")
    # Single quotes: the hash is full of $, which Docker Compose would otherwise read as variables.
    printf "STAGING_URL=https://%s\nSTAGING_AUTH_HASH='%s'\n" "$host" "$hash" >> .env
    echo
    echo "Staging password (user: staging). Save it in your password manager; it is not shown again:"
    echo "  $password"
    echo
  fi

  echo "Point an A record for $host at this server, then:"
  echo "  sudo bash deploy/caddy.sh            (adds $host behind the password)"
  echo "  bash deploy/staging.sh deploy        (builds and starts main)"
}

deploy() {
  need_setup
  branch="${1:-main}"
  [[ "$branch" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "That is not a branch name." >&2; exit 1; }
  git fetch --quiet origin
  git rev-parse --verify --quiet "origin/$branch" >/dev/null || { echo "No branch origin/$branch on GitHub." >&2; exit 1; }
  in_staging git checkout --quiet --detach "origin/$branch"
  ensure_database
  echo "== Building $branch ($(in_staging git log -1 --format='%h %s'))"
  staging_compose up -d --build --remove-orphans web
  echo "== Waiting for staging to answer"
  for _ in $(seq 1 40); do
    if curl -sf -o /dev/null --max-time 3 "$url/api/health"; then
      echo "Staging is up at $(get APP_URL "$dir/.env") with $branch."
      # The image this build replaced, if any.
      docker image prune -f --filter "label=com.docker.compose.project=crm-staging" >/dev/null 2>&1 || true
      return
    fi
    sleep 3
  done
  echo "Staging did not answer. Last log lines:" >&2
  staging_compose logs --tail 40 web >&2
  exit 1
}

case "${1:-}" in
  setup) setup ;;
  deploy) deploy "${2:-}" ;;
  status)
    need_setup
    echo "Commit: $(in_staging git log -1 --format='%h %s (%cr)')"
    staging_compose ps
    id=$(staging_compose ps -q web)
    [[ -n "$id" ]] && echo "Memory: $(docker stats --no-stream --format '{{.MemUsage}}' "$id")"
    live_psql -t -c "select 'Database: ' || pg_size_pretty(pg_database_size('musterlog_staging'))" 2>/dev/null || echo "Database: none"
    ;;
  logs)
    need_setup
    span="${2:-1h}"
    [[ "$span" =~ ^[0-9]+(min|h|d)$ ]] || { echo "Give a span like 30min, 6h or 3d" >&2; exit 1; }
    if [[ "$(docker info --format '{{.LoggingDriver}}')" == journald ]]; then
      since="${span/min/ min}"; since="${since/h/ hours}"; since="${since/d/ days}"
      journalctl CONTAINER_NAME=crm-staging-web-1 --since "$since ago" --follow -o short-iso
    else
      staging_compose logs --since "$span" --follow --timestamps web
    fi
    ;;
  stop)
    need_setup
    staging_compose stop
    ;;
  reset)
    need_setup
    read -r -p "Wipe staging's data? Type RESET: " answer
    [[ "$answer" == RESET ]] || { echo "Left as it was."; exit 1; }
    staging_compose stop
    drop_database
    echo "Staging's data is wiped. Deploy again to start fresh."
    ;;
  down)
    need_setup
    staging_compose down --remove-orphans
    drop_database
    remove_image
    echo "Staging is down: no container, data or image left. Bring it back with: bash deploy/staging.sh deploy [branch]"
    ;;
  remove)
    need_setup
    read -r -p "Retire staging (container, data, login, code folder, settings)? Type REMOVE: " answer
    [[ "$answer" == REMOVE ]] || { echo "Left as it was."; exit 1; }
    staging_compose down --remove-orphans
    drop_database
    live_psql -c "drop role if exists musterlog_staging;"
    remove_image
    git worktree remove --force "$dir"
    sed -i '/^STAGING_URL=/d; /^STAGING_AUTH_HASH=/d' .env
    echo "Staging is gone. Run sudo bash deploy/caddy.sh to drop its address from Caddy."
    ;;
  *) sed -n '5,13p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
