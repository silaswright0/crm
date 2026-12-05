#!/usr/bin/env bash
# Writes .env with the four required settings and freshly generated secrets, plus commented
# placeholders for the rest. Refuses to overwrite an existing .env.  Usage: bash deploy/init-env.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -e .env ]]; then
  echo ".env already exists. Move it aside first if you really want a new one (the secrets in it must be kept)." >&2
  exit 1
fi

read -r -p "Public domain for MusterLog (for example crm.example.com): " domain
domain="${domain#https://}"
domain="${domain#http://}"
domain="${domain%%/*}"
if [[ ! "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo "That does not look like a domain name." >&2
  exit 1
fi

umask 077
cat > .env <<EOF
# Written by deploy/init-env.sh on $(date -u +%Y-%m-%d). Keep this file private (chmod 600).
APP_URL=https://${domain}
AUTH_SECRET=$(openssl rand -base64 32)
# Encrypts saved mailbox passwords. Never change it once books have connected mailboxes.
SECRETS_KEY=$(openssl rand -base64 32)
# Letters and digits only: Compose puts it in a database URL.
POSTGRES_PASSWORD=$(openssl rand -hex 24)

# Who runs this service, shown on /privacy and /terms.
LEGAL_NAME=
CONTACT_EMAIL=
LEGAL_JURISDICTION=

# Server mail for password reset and email verification, through a transactional mail provider.
# 587 works on Vultr; most providers also accept 2525 if a host ever blocks 587.
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
MAIL_FROM=

# Stripe (all five, or billing stays off). node --experimental-strip-types scripts/stripe-setup.ts
# can create the product, prices, portal, and webhook and print these.
STRIPE_SECRET_KEY=
STRIPE_PUBLISHABLE_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_MONTHLY=
STRIPE_PRICE_YEARLY=
STRIPE_PORTAL_CONFIGURATION=
EOF
chmod 600 .env
echo "Wrote .env for https://${domain}. Fill in the legal, mail, and Stripe sections, then run: bash deploy/preflight.sh"
