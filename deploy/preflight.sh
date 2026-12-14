#!/usr/bin/env bash
# Checks a server is ready before `docker compose up`: settings, DNS, outbound mail ports, and the
# Compose file. Changes nothing. Usage, from the project folder:  bash deploy/preflight.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

fails=0
warns=0
ok() { printf '  ok    %s\n' "$1"; }
warn() { printf '  WARN  %s\n' "$1"; warns=$((warns + 1)); }
fail() { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }

if [[ ! -f .env ]]; then
  echo "No .env here. Run: bash deploy/init-env.sh" >&2
  exit 1
fi

# Read .env without running it.
get() {
  local line
  line=$(grep -E "^$1=" .env | tail -n 1) || true
  line="${line#*=}"
  # Values may be wrapped in double or single quotes (init-env.sh single-quotes SMTP_PASS).
  if [[ "$line" == \"*\" || "$line" == \'*\' ]]; then line="${line:1:${#line}-2}"; fi
  printf '%s' "$line"
}

echo "Settings"
[[ "$(stat -c %a .env 2>/dev/null)" == "600" ]] && ok ".env is private (600)" || warn ".env should be private: chmod 600 .env"
app_url=$(get APP_URL)
[[ "$app_url" == https://* ]] && ok "APP_URL is $app_url" || fail "APP_URL must be the public https address"
auth=$(get AUTH_SECRET)
secrets=$(get SECRETS_KEY)
(( ${#auth} >= 32 )) && ok "AUTH_SECRET is set" || fail "AUTH_SECRET must be at least 32 characters"
(( ${#secrets} >= 32 )) && [[ "$secrets" != "$auth" ]] && ok "SECRETS_KEY is set and differs" || fail "SECRETS_KEY must be 32+ characters and differ from AUTH_SECRET"
[[ "$(get POSTGRES_PASSWORD)" =~ ^[A-Za-z0-9]{16,}$ ]] && ok "POSTGRES_PASSWORD is letters and digits" || fail "POSTGRES_PASSWORD should be 16+ letters and digits (openssl rand -hex 24)"
for name in LEGAL_NAME CONTACT_EMAIL LEGAL_JURISDICTION; do
  [[ -n "$(get "$name")" ]] && ok "$name is set" || warn "$name is empty: /privacy and /terms will not name you"
done

stripe_set=0
for name in STRIPE_SECRET_KEY STRIPE_PUBLISHABLE_KEY STRIPE_WEBHOOK_SECRET STRIPE_PRICE_MONTHLY STRIPE_PRICE_YEARLY; do
  [[ -n "$(get "$name")" ]] && stripe_set=$((stripe_set + 1))
done
case $stripe_set in
  5) [[ "$(get STRIPE_SECRET_KEY)" == sk_live_* ]] && ok "Stripe: live keys" || warn "Stripe: test keys (no real charges)" ;;
  0) warn "Stripe is not set up: nobody can start Pro" ;;
  *) fail "Stripe is half set up ($stripe_set of 5 values); billing stays off" ;;
esac

echo "DNS"
domain="${app_url#https://}"
domain="${domain%%/*}"
here=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -vE '^(10|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\.' | grep -E '^[0-9.]+$' | head -n 1)
there=$(getent ahostsv4 "$domain" 2>/dev/null | awk 'NR==1 {print $1}')
if [[ -z "$there" ]]; then
  fail "$domain does not resolve yet; add an A record pointing at this server"
elif [[ -n "$here" && "$there" != "$here" ]]; then
  warn "$domain points at $there but this server looks like $here"
else
  ok "$domain resolves to $there"
fi

echo "Outbound mail"
probe() { timeout 6 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null; }
smtp_host=$(get SMTP_HOST)
smtp_port=$(get SMTP_PORT)
if [[ -z "$smtp_host" || -z "$(get MAIL_FROM)" ]]; then
  warn "SMTP_HOST / MAIL_FROM empty: password reset is hidden"
elif probe "$smtp_host" "${smtp_port:-587}"; then
  ok "server mail: $smtp_host:${smtp_port:-587} is reachable"
else
  fail "server mail: cannot reach $smtp_host:${smtp_port:-587} (blocked port? try your provider's alternate port, often 2525)"
fi
if [[ -n "$smtp_host" ]]; then
  [[ -n "$(get SMTP_USER)" && -n "$(get SMTP_PASS)" ]] && ok "server mail: username and app password are set"     || fail "server mail: SMTP_USER or SMTP_PASS is empty"
  # Gmail and iCloud only send as the signed-in address; anything else is rejected or rewritten.
  if [[ "$smtp_host" == smtp.gmail.com || "$smtp_host" == smtp.mail.me.com ]]; then
    sender=$(get MAIL_FROM)
    sender="${sender##*<}"
    sender="${sender%>*}"
    if [[ "${sender,,}" == "$(get SMTP_USER | tr '[:upper:]' '[:lower:]')" ]]; then
      ok "server mail: sends as $sender"
    else
      warn "server mail: MAIL_FROM ($sender) is not SMTP_USER; $smtp_host only sends as the signed-in address"
    fi
  fi
fi
if probe smtp.gmail.com 587; then
  ok "books' mail: port 587 is open (Gmail, iCloud, and others can send)"
else
  fail "books' mail: port 587 is blocked by this host, so Mail and automations cannot send. MusterLog needs a host that allows outbound 587 (Vultr does)"
fi
probe imap.gmail.com 993 && ok "books' inboxes: IMAP 993 is open" || warn "IMAP 993 looks blocked: inboxes cannot be read"

echo "Docker"
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  docker compose config -q && ok "docker-compose.yml is valid with this .env" || fail "docker compose config failed"
  [[ "$(docker info --format '{{.LoggingDriver}}' 2>/dev/null)" == journald ]] \
    && ok "container logs go to the journal (kept 14 days, capped)" \
    || warn "container logs are not capped or kept across deploys: sudo bash deploy/logging.sh"
else
  fail "Docker with the compose plugin is not installed (sudo bash deploy/setup-server.sh)"
fi
command -v caddy >/dev/null && ok "Caddy is installed" || warn "Caddy is not installed (sudo bash deploy/setup-server.sh)"

echo
if (( fails > 0 )); then
  echo "$fails problem(s) to fix and $warns warning(s)."
  exit 1
fi
echo "Ready, with $warns warning(s). Next: sudo bash deploy/caddy.sh, then docker compose --profile guard up -d --build"
