#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server (Vultr) for MusterLog: security updates, swap, firewall,
# Docker, and Caddy. Safe to run again. Run from the project folder:  sudo bash deploy/setup-server.sh
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run with sudo: sudo bash deploy/setup-server.sh" >&2
  exit 1
fi

step() { printf '\n== %s\n' "$1"; }

step "Security updates install themselves"
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y unattended-upgrades ca-certificates curl gnupg netcat-openbsd postgresql-client jq
dpkg-reconfigure -f noninteractive unattended-upgrades

step "Swap (so the Docker build fits in 2 GB of memory)"
if swapon --show | grep -q .; then
  echo "Swap is already on."
else
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

step "Firewall: SSH, HTTP, HTTPS only"
apt-get install -y ufw
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
# Docker publishes ports around ufw, which is why docker-compose.yml binds Postgres and the app to
# 127.0.0.1. Attach a Vultr Firewall group (22, 80, 443) as well; it sits outside the server.

step "Docker"
if command -v docker >/dev/null; then
  echo "Docker is already installed: $(docker --version)"
else
  curl -fsSL https://get.docker.com | sh
fi
if [[ -n "${SUDO_USER:-}" ]] && ! id -nG "$SUDO_USER" | grep -qw docker; then
  usermod -aG docker "$SUDO_USER"
  echo "Added $SUDO_USER to the docker group. Log out and back in before running docker without sudo."
fi

step "Caddy (HTTPS in front of the app)"
if command -v caddy >/dev/null; then
  echo "Caddy is already installed: $(caddy version)"
else
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

step "Logs: kept 14 days, capped at 1 GB"
bash "$(dirname "$0")/logging.sh"

step "Done"
cat <<'NEXT'
Next, in this folder:
  1. bash deploy/init-env.sh          write .env with fresh secrets
  2. edit .env                        add mail, Stripe, and legal settings (see .env.example)
  3. bash deploy/preflight.sh         check everything before starting
  4. sudo bash deploy/caddy.sh        point Caddy at your domain
  5. docker compose --profile guard up -d --build
  6. bash deploy/smoke.sh             check the live site
NEXT
