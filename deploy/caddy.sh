#!/usr/bin/env bash
# Points Caddy at the domains in .env and reloads it. Caddy then gets the HTTPS certificates.
# APP_URL is the app (e.g. https://crm.example.com). MARKETING_URL, if set, is the marketing site
# (e.g. https://example.com): it reaches the same app, and its www. name redirects to it.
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

marketing_url=$(grep -E '^MARKETING_URL=' .env | tail -n 1 | cut -d= -f2- || true)
marketing="${marketing_url#https://}"
marketing="${marketing%%/*}"
if [[ -n "$marketing_url" && ! "$marketing_url" =~ ^https:// ]]; then
  echo "MARKETING_URL in .env must be https://your-domain, or left out" >&2
  exit 1
fi
if [[ -n "$marketing" && ! "$marketing" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo "MARKETING_URL in .env must be https://your-domain, or left out" >&2
  exit 1
fi

staging_url=$(grep -E '^STAGING_URL=' .env | tail -n 1 | cut -d= -f2- || true)
staging_hash=$(grep -E '^STAGING_AUTH_HASH=' .env | tail -n 1 | cut -d= -f2- | tr -d "'" || true)
staging="${staging_url#https://}"
staging="${staging%%/*}"
if [[ -n "$staging" && ! "$staging" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo "STAGING_URL in .env must be https://your-staging-domain, or left out" >&2
  exit 1
fi
if [[ -n "$staging_hash" && ! "$staging_hash" =~ ^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$ ]]; then
  echo "STAGING_AUTH_HASH in .env is not a bcrypt hash (make it with: caddy hash-password)" >&2
  exit 1
fi

mkdir -p /etc/caddy
# The access log's folder (deploy/logging.sh makes it too): Caddy will not start without it.
id caddy >/dev/null 2>&1 && install -d -o caddy -g caddy -m 750 /var/log/caddy
{
  sed "s/{\$DOMAIN}/${domain}/" deploy/Caddyfile
  if [[ -n "$marketing" && "$marketing" != "$domain" ]]; then
    printf '\n%s {\n\timport access_log\n\tencode gzip\n\treverse_proxy localhost:3000\n}\n' "$marketing"
    # www. is only a redirect, and only when it is not already the marketing name itself.
    [[ "$marketing" == www.* ]] || printf '\nwww.%s {\n\tredir https://%s{uri} permanent\n}\n' "$marketing" "$marketing"
  fi
  # Staging (deploy/staging.sh), behind a password. Webhook and calendar links stay open: Cal.com,
  # Calendly and calendar apps cannot sign in, and those links carry their own secret token.
  if [[ -n "$staging" && -n "$staging_hash" ]]; then
    printf '\n%s {\n\timport access_log\n\tencode gzip\n\theader X-Robots-Tag "noindex, nofollow"\n\t@locked not path /api/hooks/* /api/calendar/* /api/health\n\tbasic_auth @locked {\n\t\tstaging %s\n\t}\n\treverse_proxy localhost:3001\n}\n' "$staging" "$staging_hash"
  fi
} > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
# validate runs as root and opens the access log, so a first run leaves it owned by root, which
# the caddy service user then cannot write: hand the folder back before reloading.
id caddy >/dev/null 2>&1 && chown -R caddy:caddy /var/log/caddy
systemctl enable --now caddy
systemctl reload caddy
echo "Caddy serves https://${domain} and proxies to the app on 127.0.0.1:3000."
if [[ -n "$marketing" && "$marketing" != "$domain" ]]; then
  echo "It also serves the marketing site at https://${marketing}, and sends www.${marketing#www.} there."
fi
if [[ -n "$staging" && -n "$staging_hash" ]]; then
  echo "And staging at https://${staging} (user: staging), proxied to 127.0.0.1:3001."
fi
