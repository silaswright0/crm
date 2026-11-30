# MusterLog

A shop-counter CRM. People and organizations sit on a Sales board and an Onboarding board, with next steps, notes, and checklists on each card. Each workspace only sees its own book.

Built with Next.js 16, Postgres 16 (Drizzle), and Auth.js. It runs as two containers: the web app and Postgres.

## What is in it

**Free**

- Sales and Onboarding boards with movable, renamable columns, plus a list view
- People, organizations, cards, notes, next steps, and checklists, with search across them
- A sample studio in every new book, so the boards are not empty

**Pro** ($7.99 CAD / month or $79.99 CAD / year, through Stripe)

- **Mail:** send from the book and read the inbox and sent folders, through the book's own SMTP / IMAP mailbox
- **Automations:** one email per rule, sent when a card enters a stage or when another system calls the book's webhook (`POST /api/hooks`); due letters leave on the hour
- **MCP:** an MCP server at `/api/mcp` so an AI assistant can work in the book, using a token minted on the MCP page

**Accounts**

- Email and password sign-in, with password reset by email
- Settings opens Stripe Checkout to start Pro and Stripe's billing portal to change or cancel it

**Hidden for now:** Google sign-in for a Gmail mailbox. It needs Google's app verification for the Gmail scope, so on a public host it stays off until `GOOGLE_MAIL_ENABLED=1`. Gmail still works through the mail host form with an app password.

## Running it

- **Production:** [deploy/README.md](deploy/README.md) covers a DigitalOcean droplet with Docker Compose and Caddy.
- **Local development:** see the end of the same file.
- **Configuration:** every environment variable is described in [.env.example](.env.example).

## How it is put together

- `app/`: pages and route handlers. Signed-in pages live under `app/(app)/`. The API routes are `api/auth` (Auth.js), `api/hooks` (webhook automations), `api/mcp`, `api/stripe/webhook`, `api/billing/portal`, `api/google/mail`, `api/issued`, and `api/search`.
- `lib/book.ts`: every change to a book, always scoped to one workspace. The web forms (`lib/actions.ts`) and the MCP tools (`lib/mcp/`) both go through it.
- `lib/db/queries.ts`: reads. `lib/db/schema.ts`: tables.
- `drizzle/*.sql`: hand-written migrations. The web container applies new ones on boot (`scripts/migrate.mjs`), one transaction per file.
- `lib/schedule.ts`: queued automation letters, sent hourly from inside the web process.
- `lib/billing.ts`: Stripe. `workspaces.plan` is the switch the app reads. In production only the Stripe webhook and the checkout return change it; local runs also have a plan switch.

It is built for **one web process**. Rate limits, the mailbox sync cache, and the hourly scheduler live in that process's memory, so do not run more than one `web` container without moving those into Postgres first.

## Security notes

- Production refuses to boot without an https `APP_URL`, an `AUTH_SECRET` of 32 characters or more, and a separate `SECRETS_KEY`.
- Mailbox passwords and Google tokens are encrypted at rest (AES-256-GCM). MCP tokens, webhook tokens, and password reset links are stored only as SHA-256 hashes; a token is shown once, when it is made.
- Mail hosts a book saves must resolve to public addresses on mail ports, and passwords only travel over TLS.
- A password reset signs out every session that signed in before it.

## License

You may clone this and run it for your own book, or your organization's, including hosting it yourself. The [license](LICENSE) reserves offering it to other people for payment, and the MusterLog name.
