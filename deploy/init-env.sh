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

# Account emails (password reset, email verification) can go out through a mailbox you already have,
# signed in with an app password: the same way books connect theirs on the Mail page. Free, and no
# mail service to sign up for. Switch to a transactional provider later by editing the SMTP_* lines.
email_like='^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
smtp_host=""; smtp_port=587; smtp_user=""; smtp_pass=""; mail_from=""
echo
echo "Account emails (password reset, verification) can be sent from your own mailbox:"
echo "  1) Gmail    2) iCloud Mail    3) another provider (SMTP)    4) skip, I'll set it later"
read -r -p "Choose 1-4 [4]: " mail_choice
case "${mail_choice:-4}" in
  1)
    smtp_host="smtp.gmail.com"
    read -r -p "Gmail address: " smtp_user
    echo "Needs 2-Step Verification, then an app password: myaccount.google.com > Security > 2-Step Verification > App passwords"
    ;;
  2)
    smtp_host="smtp.mail.me.com"
    read -r -p "iCloud Mail address (name@icloud.com, not a non-Apple Apple ID): " smtp_user
    echo "Needs an app-specific password: account.apple.com > Sign-In and Security > App-Specific Passwords"
    ;;
  3)
    read -r -p "SMTP host (for example smtp.fastmail.com): " smtp_host
    read -r -p "SMTP port [587]: " smtp_port
    smtp_port="${smtp_port:-587}"
    read -r -p "Username (usually the full email address): " smtp_user
    ;;
  *) ;;
esac
if [[ -n "$smtp_host" ]]; then
  if [[ ! "$smtp_user" =~ $email_like && "${mail_choice}" != 3 ]]; then
    echo "That does not look like an email address." >&2
    exit 1
  fi
  read -r -s -p "App password (hidden as you type): " smtp_pass
  echo
  smtp_pass="${smtp_pass// /}"   # Gmail shows it in groups of four; the spaces are not part of it
  if [[ -z "$smtp_pass" || "$smtp_pass" == *"'"* ]]; then
    echo "The app password is empty or contains a single quote; set SMTP_PASS in .env by hand instead." >&2
    exit 1
  fi
  # Gmail and iCloud only send as the signed-in address, so the sender is that address with a name.
  mail_from="MusterLog <${smtp_user}>"
  [[ "$smtp_user" =~ $email_like ]] || read -r -p "Sender address shown to users (you@example.com): " sender
  [[ -n "${sender:-}" ]] && mail_from="MusterLog <${sender}>"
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

# Server mail for password reset and email verification: your own mailbox with an app password, or a
# transactional provider. 587 works on Vultr; most providers also accept 2525 if a host blocks 587.
# The password is in single quotes so Compose does not treat characters such as \$ in it as variables.
SMTP_HOST=${smtp_host}
SMTP_PORT=${smtp_port}
SMTP_USER=${smtp_user}
SMTP_PASS='${smtp_pass}'
MAIL_FROM="${mail_from}"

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
if [[ -n "$smtp_host" ]]; then
  echo "Wrote .env for https://${domain}, with account emails sent from ${smtp_user} through ${smtp_host}."
  echo "Fill in the legal and Stripe sections, then run: bash deploy/preflight.sh"
else
  echo "Wrote .env for https://${domain}. Fill in the legal, mail, and Stripe sections, then run: bash deploy/preflight.sh"
fi
