# Run MusterLog on a Vultr server

One Vultr server runs the web app and Postgres together with Docker Compose, and Caddy in front of them for HTTPS. Moving to a managed database later is a change of `DATABASE_URL`.

## Quick path

With the server created and an A record pointing at it (section 1), from the project folder on the server:

```bash
sudo bash deploy/setup-server.sh      # updates, swap, firewall, Docker, Caddy, log limits (safe to re-run)
bash deploy/init-env.sh               # writes .env with fresh secrets; then fill in legal, mail, Stripe
bash deploy/preflight.sh              # checks settings, DNS, mail ports, Compose; changes nothing
sudo bash deploy/caddy.sh             # HTTPS for the domain in APP_URL
docker compose --profile guard up -d --build
bash deploy/smoke.sh                  # HTTPS, health, headers, closed database port
```

Later: `bash deploy/update.sh` ships a new version (backup, pull, rebuild, wait for healthy, smoke test), `bash deploy/backup.sh` dumps the database, and `bash deploy/restore.sh <dump>` puts one back. At boot the app prints a `[setup]` line in `docker compose logs web` for anything a public launch still needs (mail, Stripe, legal details).

### A separate marketing domain

To serve the public pages (home, features, pricing, help, privacy, terms) on the main domain while the app stays on its own, point the main domain and its `www.` at the server (two A records), then on the server:

```bash
echo 'MARKETING_URL=https://example.com' >> .env   # the app stays at APP_URL, e.g. https://crm.example.com
sudo bash deploy/caddy.sh                           # adds the domain, and www. redirecting to it
docker compose --profile guard up -d                # the app reads MARKETING_URL at start
```

The app then sends each page to its own host: public pages on the app host move to the main domain, sign-in and the app on the main domain move to the app host, and search engines are pointed at the main domain. Leave `MARKETING_URL` out and everything stays on `APP_URL`.

The sections below explain each step and do the same things by hand.

## 1. Server, DNS, and firewall

MusterLog runs on Vultr because Vultr leaves outbound mail ports **465 and 587** open (it blocks only port 25), and each book sends its email through its own provider on those ports. DigitalOcean, Linode, and several others block them and do not lift the block on request.

In the Vultr console: **Deploy → Cloud Compute**, location **Toronto** (keeps Canadian customers' data in Canada), image **Ubuntu 24.04 LTS x64**, a plan with at least **2 GB** of memory, your **SSH key**, and **Automatic Backups** on. Point an A record at the server's IPv4 address, for example `crm.example.com`.

Under **Network → Firewall**, create a firewall group that allows inbound **22, 80, and 443** only and attach it to the server. Compose binds Postgres and the web app to `127.0.0.1`, so they are not reachable from outside anyway; the firewall keeps it that way if a port mapping changes.

Vultr's Ubuntu image logs you in as `root`. The scripts work as root; if you add a regular user with sudo later, `setup-server.sh` puts it in the docker group.

## 2. Docker and swap

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
```

Open a new shell so the docker group applies.

On a 2 GB server, add swap before the first build, or `next build` can run out of memory:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 3. Configuration

Copy this project onto the server (`git clone`, or `scp`). In the project folder, write `.env`. Compose reads `.env` as plain text and does not run commands in it, so generate the secrets with the shell while writing the file:

```bash
cat > .env <<EOF
APP_URL=https://crm.example.com
AUTH_SECRET=$(openssl rand -base64 32)
SECRETS_KEY=$(openssl rand -base64 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
EOF
chmod 600 .env
```

These four are required. The app refuses to start in production without an https `APP_URL`, an `AUTH_SECRET` of at least 32 characters, and a `SECRETS_KEY` that differs from it. `SECRETS_KEY` encrypts saved mailbox passwords: keep it, because changing it later makes those unreadable. `POSTGRES_PASSWORD` is hex because it goes into a database URL. `DATABASE_URL` itself is set by Compose and points at the `postgres` service.

Then add what you need from [.env.example](../.env.example), which describes every variable:

**Who runs it (`LEGAL_NAME`, `CONTACT_EMAIL`, `LEGAL_JURISDICTION`).** Shown on `/privacy`, `/terms`, and the footer of every public page. Set all three, and have the two pages reviewed, before launch.

**Free setup call (`CONSULT_URL`, optional).** A booking page such as `https://calendly.com/you/setup-call`. It appears under Help in the header, as one dismissable line on Home for new books, on the import pages, and in Settings, on every plan. Leave it unset and none of these show. "Email us" in the same menu uses `CONTACT_EMAIL`.

**Server mail (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`).** Sends password reset links. The simplest, free setup is a mailbox you already have, signed in with an app password, the same way books connect theirs: `deploy/init-env.sh` asks for it (Gmail, iCloud, or another provider) and writes these lines. For Gmail: turn on 2-Step Verification, make an app password, and set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=you@gmail.com`, `SMTP_PASS='<app password>'`, `MAIL_FROM="MusterLog <you@gmail.com>"` (Gmail only sends as the signed-in address; about 500 recipients a day). For a sender on your own domain, use a transactional provider's free plan (Brevo, Resend, SMTP2GO, Mailjet, Mailgun) and add the SPF and DKIM records it gives you. Without `SMTP_HOST` and `MAIL_FROM`, the "Forgot password?" link is hidden. This account is not lent to books for their own letters unless you set `SMTP_SHARED=1`; leave that off on a public instance.

**Pro billing (`STRIPE_*`, five values).** Without all five, Settings says billing is not set up and nobody can reach Pro. In the Stripe Dashboard:

1. Create a product with two recurring Prices: CAD 7.99 / month and CAD 79.99 / year. Their ids go in `STRIPE_PRICE_MONTHLY` and `STRIPE_PRICE_YEARLY`.
2. Add a webhook endpoint at `https://crm.example.com/api/stripe/webhook` with the events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, and `customer.subscription.resumed`. Its signing secret goes in `STRIPE_WEBHOOK_SECRET`.
3. Turn on the Customer portal (Settings › Billing › Customer portal) with cancellation allowed. "Manage billing" and the Free card in Settings open it.
4. Copy the secret and publishable keys into `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY`.

Or let the script do steps 1–3 with your secret key; it prints the values for `.env` (run it once with test keys and again with live keys):

```bash
STRIPE_SECRET_KEY=sk_test_... APP_URL=https://crm.example.com node --experimental-strip-types scripts/stripe-setup.ts
```

It also prints `STRIPE_PORTAL_CONFIGURATION`, so the portal it made is the one "Manage billing" opens. Run it end to end with test keys and the card `4242 4242 4242 4242` before switching to live keys and live Prices.

**Books' mailboxes** need no server settings for Gmail, iCloud, Fastmail, Yahoo, and Zoho. They send over ports 587 and 465, which Vultr leaves open; `bash deploy/preflight.sh` checks this on the server. On a host that blocks them, Mail and automations cannot send for those providers (reading the inbox over IMAP still works). Each book enters its provider's SMTP host on the Mail page; accounts with two-step verification use an app password (the page lists where to make one). Google sign-in is not offered; leave `GOOGLE_MAIL_ENABLED` and the `GOOGLE_*` values unset.

**Outlook and Microsoft 365** do not accept app passwords. Set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` from one app registration (see [.env.example](../.env.example)), then recreate the web container so Compose passes those values in. The Mail page then shows **Sign in with Microsoft**. The Entra app must allow the redirect URI `{APP_URL}/api/microsoft/mail/callback`. Mail then goes through Microsoft Graph, so a host that blocks ports 587 and 465 still sends and reads Outlook. Leave the two values unset and the button stays hidden. A work account whose company blocks user consent needs a Microsoft 365 admin to open **Admin approval** once; after that, each person signs in on their own.

**Mail hosts that books save** must resolve to public addresses and use port 587, 465, or 2525, and their passwords only go over TLS. `MAIL_ALLOW_PRIVATE_HOSTS=1` lifts the address check, for a private network you control only.

## 4. Build and start

```bash
docker compose --profile guard up -d --build
```

The web container applies any new SQL files in `drizzle/` on boot, then listens on `127.0.0.1:3000`. If a required setting is missing, it exits and the reason is the last line of `docker compose logs web` (and `docker compose ps` shows `web` as healthy once `/api/health` answers).

`--profile guard` also starts `disk-guard`. It watches free space on the database disk. When less than 1 GB is free, it stops the app, then asks Postgres to shut down while there is still room to finish its checkpoint. The containers stay stopped (`restart: unless-stopped` does not bring them back). Free some disk, then start again with the same command. Set `DISK_FREE_MIN_BYTES` in `.env` to change the cutoff. The guard mounts the Docker socket, so it can stop containers on this machine; it is not published to the internet. Logs are capped too, so they cannot fill the disk (see Logs below).

## 5. HTTPS with Caddy

Install Caddy:

```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy
```

Put your domain into `deploy/Caddyfile` and reload:

```bash
DOMAIN=crm.example.com
sed "s/{\$DOMAIN}/$DOMAIN/" deploy/Caddyfile | sudo tee /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Caddy gets a certificate from Let's Encrypt and proxies to `localhost:3000`.

Open `https://crm.example.com`, open a workspace, and sign in. Every new book starts with a sample studio so the boards are not empty. New workspaces are on Free; Pro opens through Settings once billing is set up.

## Updating

```bash
bash deploy/update.sh
```

It backs up the database, pulls, rebuilds, waits for the `web` healthcheck, and runs the smoke test. By hand: `bash deploy/backup.sh`, `git pull`, `docker compose --profile guard up -d --build`. New migrations run on boot.

## Backups

The database lives in the `pgdata` Docker volume. Vultr's Automatic Backups cover it. For a file you can restore anywhere, `bash deploy/backup.sh` writes a checked dump to `deploy/backups/` (git-ignored, private) and keeps 14 days. Run it nightly from `crontab -e`:

```bash
15 3 * * * cd /root/crm && bash deploy/backup.sh >> deploy/backups/backup.log 2>&1
```

Copy dumps off the server too (for example to Vultr Object Storage): a backup on the same disk does not survive losing the server. Try a restore once before launch; it asks you to type RESTORE first:

```bash
bash deploy/restore.sh deploy/backups/musterlog-YYYY-MM-DDTHHMMSSZ.dump
```

## Logs

`setup-server.sh` runs `deploy/logging.sh`, which keeps two weeks of logs and caps their size. On a server set up before it existed, run it once (it restarts Docker, so the app is down for a few seconds):

```bash
sudo bash deploy/logging.sh
sudo bash deploy/caddy.sh             # starts Caddy's access log
```

- **App, Postgres and disk-guard** log to the systemd journal, so the log survives `update.sh` replacing the container. The journal keeps 14 days, uses at most 1 GB, and always leaves 2 GB of disk free. Read it with `bash deploy/users.sh logs 3d` or `journalctl CONTAINER_NAME=crm-web-1 --since "3 days ago"`. `docker compose logs web` still works, but only back to the container's last start.
- **Caddy** writes one JSON line per request to `/var/log/caddy/access.log`, rolled at 50 MB and kept 14 days (at most 10 files). It leaves out IP addresses, headers, query strings and reset-link tokens. `bash deploy/users.sh requests 24` sums it up: traffic per site and status, busiest pages, server errors, slow requests.

Two weeks matches the privacy policy's "short-lived logs". Change the retention in `deploy/logging.sh` and `deploy/Caddyfile` if that changes.

`bash deploy/users.sh` also reports on accounts, read-only: signups, active workspaces, one account's book, and the automation queue. Run it with no argument for the overview, or `help` for the list.

## Staging

A small, temporary test copy on the same server, for trying a branch before it goes live: one app container (`deploy/staging.compose.yml`) on `127.0.0.1:3001`, capped at 128 MB of memory (about 76 MB idle, 95–100 MB while in use; a 100 MB cap got it killed under load). It has no Postgres of its own: its data is a separate database, `musterlog_staging`, inside the live Postgres, under its own login, which cannot connect to the live book's database or any other. Its code is in `../crm-staging`, a git worktree of this folder (not a second clone). `STAGING=1` in its settings means **nothing leaves it**: book letters, account emails, digests, Slack/Teams/webhook posts go to its log instead, Calendly cannot be connected, search engines are told to stay out, a yellow strip says "Staging", and any book can be switched to Pro without paying. Caddy puts it behind a password (user `staging`), except the booking-webhook, calendar-feed and health links, which carry their own token.

Once, from `~/crm`:

```bash
bash deploy/staging.sh setup      # asks for the address (staging.<your domain>), prints the password once
# add an A record for that address pointing at this server, then:
sudo bash deploy/caddy.sh
bash deploy/staging.sh deploy
```

Then:

```bash
bash deploy/staging.sh deploy my-branch   # any branch pushed to GitHub; default main
bash deploy/staging.sh status
bash deploy/staging.sh logs 6h
bash deploy/staging.sh stop               # frees its memory; data stays
bash deploy/staging.sh reset              # wipes its data
bash deploy/staging.sh down               # between tests: no container, data or image left; deploy brings it back
bash deploy/staging.sh remove             # retire it; then sudo bash deploy/caddy.sh
```

Down, it uses no memory and no disk beyond its settings and code folder (~10 MB). Up, its data is a few MB, plus its app image (~100–150 MB on top of what live already shares). It starts empty: sign up there with a test address. It is not in the nightly backup (`backup.sh` dumps only the live book). Building it uses the same memory as a live build for a few minutes, so deploy it when the server is otherwise quiet. Its settings, with their own secrets, are in `../crm-staging/.env`; mail is left out on purpose, and Stripe is too (add Stripe *test* keys there to try payments).

## Limits

MusterLog runs as one web process. Rate limits, the mailbox sync cache, and the hourly letter scheduler live in its memory, so run one `web` container.

## Local development

Start only Postgres, migrate, and run the Next.js dev server:

```bash
cp .env.example .env
docker compose up -d postgres
npm install
npm run db:migrate
npm run dev
```

Keep `APP_URL=http://localhost:3000` in `.env`. Locally:

- `SECRETS_KEY` may be left out; it falls back to `AUTH_SECRET`.
- Password reset links are printed to the dev server's terminal when `SMTP_HOST` is not set.
- `/preview` has a plan switch that flips a book between Free and Pro without a card. Settings has the same switch while no Stripe keys are set; with test keys set, it uses Stripe Checkout instead. To test the webhook locally, use the Stripe CLI: `stripe listen --forward-to localhost:3000/api/stripe/webhook`, and put the secret it prints in `STRIPE_WEBHOOK_SECRET`.
- Mail hosts on private addresses (a local mail catcher, say) are allowed.
