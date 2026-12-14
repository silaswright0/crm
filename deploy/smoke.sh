#!/usr/bin/env bash
# Checks the live site from outside: HTTPS, health, public pages, security headers, and that the
# database port is not exposed. Usage:  bash deploy/smoke.sh   (or  bash deploy/smoke.sh https://crm.example.com)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

base="${1:-$(grep -E '^APP_URL=' .env 2>/dev/null | tail -n 1 | cut -d= -f2-)}"
base="${base%/}"
[[ "$base" == https://* ]] || { echo "Give the https address, or run from the project folder with .env" >&2; exit 1; }
authority="${base#https://}"
authority="${authority%%/*}"
# The port checks need the bare host name: "crm.example.com:8443" is not a host to dial port 5432 on.
host="${authority%%:*}"
[[ "$authority" == *:* ]] || authority="$host:443"
fails=0
check() { if eval "$2"; then printf '  ok    %s\n' "$1"; else printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); fi; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$base$1"; }
# Follows redirects: with a separate marketing site, the app host sends /privacy and /terms there.
final_code() { curl -sL -o /dev/null -w '%{http_code}' --max-time 15 "$base$1"; }

check "health answers 200"                  '[[ "$(code /api/health)" == 200 ]]'
check "login page answers 200"              '[[ "$(code /login)" == 200 ]]'
check "privacy and terms answer 200"        '[[ "$(final_code /privacy)" == 200 && "$(final_code /terms)" == 200 ]]'
check "http redirects to https"             '[[ "$(curl -s -o /dev/null -w "%{redirect_url}" --max-time 15 "http://$host/")" == https://* ]]'
# shellcheck disable=SC2034 # read by the checks below, through eval
headers=$(curl -sI --max-time 15 "$base/login")
check "HSTS header is sent"                 'grep -qi "^strict-transport-security:" <<< "$headers"'
check "pages cannot be framed"              'grep -qi "^x-frame-options: DENY" <<< "$headers"'
check "Postgres (5432) is not reachable"    '! timeout 5 bash -c "exec 3<>/dev/tcp/$host/5432" 2>/dev/null'
check "the app port (3000) is not exposed"  '! timeout 5 bash -c "exec 3<>/dev/tcp/$host/3000" 2>/dev/null'
# With a separate marketing site, it serves the public pages and the app host sends them there.
marketing="$(grep -E '^MARKETING_URL=' .env 2>/dev/null | tail -n 1 | cut -d= -f2-)"
marketing="${marketing%/}"
if [[ -n "$marketing" && "$marketing" != "$base" && -z "${1:-}" ]]; then
  check "marketing home answers 200"        '[[ "$(curl -s -o /dev/null -w "%{http_code}" --max-time 15 "$marketing/")" == 200 ]]'
  check "app's public pages go to marketing" '[[ "$(curl -s -o /dev/null -w "%{redirect_url}" --max-time 15 "$base/pricing")" == "$marketing/pricing" ]]'
  check "marketing sends sign-in to the app" '[[ "$(curl -s -o /dev/null -w "%{redirect_url}" --max-time 15 "$marketing/login")" == "$base/login" ]]'
fi
expiry=$(echo | timeout 10 openssl s_client -servername "$host" -connect "$authority" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
[[ -n "$expiry" ]] && printf '  info  certificate valid until %s\n' "$expiry"

echo
(( fails == 0 )) && echo "All checks passed for $base." || { echo "$fails check(s) failed for $base."; exit 1; }
