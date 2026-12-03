#!/usr/bin/env bash
# Ships the latest main to the droplet: back up, pull, rebuild, wait until healthy, smoke test.
# Usage, from the project folder:  bash deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== Backup"
bash deploy/backup.sh

echo "== Pull"
git pull --ff-only

echo "== Rebuild and restart (new migrations run on boot)"
docker compose --profile guard up -d --build

echo "== Wait for the app to report healthy"
for _ in $(seq 1 40); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q web)" 2>/dev/null || echo starting)
  [[ "$status" == healthy ]] && break
  sleep 3
done
if [[ "$status" != healthy ]]; then
  echo "The app did not become healthy. Last log lines:" >&2
  docker compose logs --tail 40 web >&2
  exit 1
fi
docker compose logs web 2>&1 | grep -E '^\[setup\]' | tail -n 10 || true

echo "== Smoke test"
bash deploy/smoke.sh
