#!/usr/bin/env bash
# Dumps the database to deploy/backups/ (or $BACKUP_DIR) and keeps the newest 14 days.
# Usage:  bash deploy/backup.sh
# Nightly at 03:15, from `crontab -e` (adjust the path):
#   15 3 * * * cd /home/you/crm && bash deploy/backup.sh >> deploy/backups/backup.log 2>&1
# Copy the dumps off the droplet too (for example to DigitalOcean Spaces): a backup on the same disk
# does not survive losing the droplet.
set -euo pipefail
cd "$(dirname "$0")/.."

dir="${BACKUP_DIR:-deploy/backups}"
keep_days="${KEEP_DAYS:-14}"
mkdir -p "$dir"
chmod 700 "$dir"

file="$dir/musterlog-$(date -u +%Y-%m-%dT%H%M%SZ).dump"
docker compose exec -T postgres pg_dump -U busyns -Fc busyns > "$file.partial"
mv "$file.partial" "$file"
chmod 600 "$file"

# A dump that pg_restore cannot list is not a backup.
docker compose exec -T postgres pg_restore --list < "$file" > /dev/null
find "$dir" -name 'musterlog-*.dump' -mtime +"$keep_days" -delete
echo "$(date -u +%FT%TZ) backed up to $file ($(du -h "$file" | cut -f1))"
