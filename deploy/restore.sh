#!/usr/bin/env bash
# Restores a dump made by deploy/backup.sh, replacing everything in the database.
# Usage:  bash deploy/restore.sh deploy/backups/musterlog-2026-12-03T031500Z.dump
set -euo pipefail
cd "$(dirname "$0")/.."

file="${1:-}"
if [[ -z "$file" || ! -f "$file" ]]; then
  echo "Usage: bash deploy/restore.sh <dump file>" >&2
  exit 1
fi

docker compose exec -T postgres pg_restore --list < "$file" > /dev/null
echo "This replaces every book in the database with the contents of $file."
read -r -p "Type RESTORE to continue: " answer
[[ "$answer" == "RESTORE" ]] || { echo "Nothing changed."; exit 1; }

docker compose stop web
docker compose exec -T postgres pg_restore -U busyns -d busyns --clean --if-exists --no-owner < "$file"
docker compose start web
echo "Restored from $file. The web container is starting again."
