# MusterLog

A shop-counter CRM. People and organizations sit on a Sales board and an Onboarding board, with next steps, notes, and checklists on each card. Each workspace only sees its own book.

Built with Next.js 16, Postgres 16 (Drizzle), and Auth.js. It runs as two containers: the web app and Postgres.

## What is in it

**Free**

- Sales and Onboarding boards with movable, renamable columns, plus a list view
- People, organizations, cards, notes, next steps, and checklists, with search across them
- New books start with empty Sales and Onboarding boards; local development books get a sample studio to click around in

**Pro** ($7.99 CAD / month or $79.99 CAD / year, through Stripe)

- **Mail:** send from the book and read the inbox and sent folders, through the book's own SMTP / IMAP mailbox
- **Automations:** a stage rule emails the person, moves the card on, or both when a card enters a stage; a webhook rule (`POST /api/hooks` from a form, Zapier, etc.) adds a card to Sales or Onboarding, emails the person, or both. Due letters and moves happen on the hour
- **MCP:** an MCP server at `/api/mcp` so an AI assistant can work in the book, using a token minted on the MCP page
- **REST API:** plain HTTP and JSON at `/api/v1` (people, organizations, cards, notes, mail) for your own code and tools like Zapier, with named API keys made on the API page. Pro only. The reference is on that page

**Accounts**

- Email and password sign-in, with password reset by email
- Settings: change password, secure mode (do not keep the sign-in cookie after the browser closes), download all workspace data as JSON, delete the account
- Privacy policy and terms at `/privacy` and `/terms`, filled in from `LEGAL_NAME`, `CONTACT_EMAIL`, and `LEGAL_JURISDICTION`
- Settings opens Stripe Checkout to start Pro and Stripe's billing portal to change or cancel it

**Connecting a mailbox:** each book saves its provider's SMTP settings on the Mail page. Accounts with two-step verification (Gmail, Google Workspace, iCloud, Fastmail, Yahoo, Zoho) use an app password from the provider. Outlook.com and Microsoft 365 use **Sign in with Microsoft** once `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` are set. There is no "Sign in with Google": it needs Google's restricted-scope review and a yearly paid security assessment, so it is not offered.

## Running it

- **Production:** [deploy/README.md](deploy/README.md) covers a Vultr server (chosen because it leaves outbound mail ports 465 and 587 open) with Docker Compose and Caddy. Scripts in `deploy/` set up the server, write `.env`, check readiness, back up and restore, ship updates, and smoke-test the live site; `scripts/stripe-setup.ts` creates the Stripe product, prices, portal, and webhook.
- **Local development:** see the end of the same file.
- **Configuration:** every environment variable is described in [.env.example](.env.example).

## How it is put together

- `app/`: pages and route handlers. Signed-in pages live under `app/(app)/`. The API routes are `api/auth` (Auth.js), `api/hooks` (webhook automations), `api/mcp`, `api/v1` (the REST API, routed in `lib/api/rest.ts`), `api/stripe/webhook`, `api/billing/portal`, `api/issued`, and `api/search`.
- `lib/book.ts`: every change to a book, always scoped to one workspace. The web forms (`lib/actions.ts`), the MCP tools (`lib/mcp/`), and the REST API (which calls the MCP handlers) all go through it.
- `lib/db/queries.ts`: reads. `lib/db/schema.ts`: tables.
- `drizzle/*.sql`: hand-written migrations. The web container applies new ones on boot (`scripts/migrate.mjs`), one transaction per file.
- `lib/schedule.ts`: queued automation letters, sent hourly from inside the web process.
- `lib/billing.ts`: Stripe. `workspaces.plan` is the switch the app reads. In production only the Stripe webhook and the checkout return change it; local runs also have a plan switch.

- `tests/`: `npm test` runs the unit tests; with `TEST_DATABASE_URL` set to a migrated, throwaway database it also runs the workspace-isolation and plan tests. `.github/workflows/ci.yml` runs typecheck, lint, migrations, all tests, the dependency audit, and the Docker build on every push.

It is built for **one web process**. Rate limits, the mailbox sync cache, and the hourly scheduler live in that process's memory, so do not run more than one `web` container without moving those into Postgres first.

## Security notes

- Production refuses to boot without an https `APP_URL`, an `AUTH_SECRET` of 32 characters or more, and a separate `SECRETS_KEY`.
- Mailbox passwords and Google tokens are encrypted at rest (AES-256-GCM). MCP tokens, API keys, webhook tokens, and password reset links are stored only as SHA-256 hashes; a token is shown once, when it is made.
- Mail hosts a book saves must resolve to public addresses on mail ports, and passwords only travel over TLS.
- A password reset signs out every session that signed in before it.
- By default the sign-in cookie lasts 30 days. Secure mode in Settings makes it a session cookie, so the next browser session asks for the password again.

## License

You may clone this and run it for your own book, or your organization's, including hosting it yourself. The [license](LICENSE) reserves offering it to other people for payment, and the MusterLog name.
