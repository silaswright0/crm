#!/usr/bin/env bash
# Keeps the server's logs for two weeks without letting them fill the disk. Safe to run again.
#
#  - Container logs (web, postgres, disk-guard) go to the systemd journal instead of files inside
#    each container, so they survive a deploy (`update.sh` replaces the web container, and its old
#    log files went with it). The journal keeps 14 days, at most 1 GB, and always leaves 2 GB free.
#  - Caddy's access log (written by the Caddyfile that caddy.sh generates) lives in /var/log/caddy,
#    rolls at 50 MB, and keeps 14 days, at most 10 files.
#
# Two weeks matches the privacy policy's "short-lived logs". Read them with  bash deploy/users.sh logs
# and  bash deploy/users.sh requests.
# Usage, from the project folder:  sudo bash deploy/logging.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $EUID -ne 0 ]]; then
  echo "Run with sudo: sudo bash deploy/logging.sh" >&2
  exit 1
fi

step() { printf '\n== %s\n' "$1"; }

step "Journal: kept on disk, 14 days, at most 1 GB"
mkdir -p /etc/systemd/journald.conf.d /var/log/journal
cat > /etc/systemd/journald.conf.d/musterlog.conf <<'CONF'
# Written by deploy/logging.sh.
[Journal]
Storage=persistent
MaxRetentionSec=14day
SystemMaxUse=1G
SystemKeepFree=2G
SystemMaxFileSize=100M
CONF
systemd-tmpfiles --create --prefix /var/log/journal
systemctl restart systemd-journald
journalctl --vacuum-time=14d --vacuum-size=1G >/dev/null

step "Docker: container logs go to the journal"
command -v jq >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y jq
mkdir -p /etc/docker
daemon=/etc/docker/daemon.json
current='{}'
[[ -s "$daemon" ]] && current=$(cat "$daemon")
wanted=$(jq '. + {"log-driver": "journald", "log-opts": {"tag": "{{.Name}}", "labels": "com.docker.compose.service"}}' <<< "$current")
if [[ "$(jq -S . <<< "$current")" == "$(jq -S . <<< "$wanted")" ]]; then
  echo "Already set."
  changed=0
else
  [[ -s "$daemon" ]] && cp "$daemon" "$daemon.bak"
  printf '%s\n' "$wanted" > "$daemon"
  echo "Restarting Docker: the app is down for a few seconds."
  systemctl restart docker
  changed=1
fi

# A container keeps the log driver it was created with, so recreate the ones still writing files.
if [[ -f docker-compose.yml ]] && docker compose --profile guard ps -q | grep -q .; then
  stale=$(docker compose --profile guard ps -q | xargs docker inspect -f '{{.HostConfig.LogConfig.Type}}' | grep -vc '^journald$' || true)
  if [[ "$changed" == 1 || "$stale" != 0 ]]; then
    echo "Recreating the containers so they log to the journal."
    profile=()
    docker compose --profile guard ps -q disk-guard | grep -q . && profile=(--profile guard)
    docker compose "${profile[@]}" up -d --force-recreate
  fi
fi

step "Caddy: access log folder"
if id caddy >/dev/null 2>&1; then
  install -d -o caddy -g caddy -m 750 /var/log/caddy
  if grep -q 'access.log' /etc/caddy/Caddyfile 2>/dev/null; then
    echo "Caddy already writes /var/log/caddy/access.log."
  else
    echo "Run  sudo bash deploy/caddy.sh  so Caddy starts writing /var/log/caddy/access.log."
  fi
else
  echo "Caddy is not installed yet: setup-server.sh installs it."
fi

step "Done"
journalctl --disk-usage
echo "Docker log driver: $(docker info --format '{{.LoggingDriver}}')"
