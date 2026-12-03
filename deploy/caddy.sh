#!/usr/bin/env bash
# Points Caddy at the domain in .env (APP_URL) and reloads it. Caddy then gets the HTTPS certificate.
# Usage, from the project folder:  sudo bash deploy/caddy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

app_url=$(grep -E '^APP_URL=' .env | tail -n 1 | cut -d= -f2-)
domain="${app_url#https://}"
domain="${domain%%/*}"
if [[ ! "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo "APP_URL in .env must be https://your-domain" >&2
  exit 1
fi

mkdir -p /etc/caddy
sed "s/{\$DOMAIN}/${domain}/" deploy/Caddyfile > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl enable --now caddy
systemctl reload caddy
echo "Caddy serves https://${domain} and proxies to the app on 127.0.0.1:3000."
