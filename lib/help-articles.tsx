// The help guides at /help. Each article is task-first and short, and says plainly what MusterLog
// does not do yet. Keep the facts in step with the app: stage names (lib/pipelines.ts), limits
// (lib/api/rest.ts, lib/api/keys.ts, lib/book.ts), mail providers (lib/mail-providers.ts), and prices.
import type { ReactNode } from "react";
import Link from "next/link";
import { Block, Code, H2, List, P, Steps, Table, Tip, Ui } from "@/components/help-page";
import { MAX_ROWS } from "@/lib/import-fields";
import { MAIL_PROVIDERS } from "@/lib/mail-providers";
import { QUIET_DAYS } from "@/lib/format";
import { MAIL_PER_HOUR, REQUESTS_PER_MINUTE } from "@/lib/api/rest";
import { MAX_KEYS } from "@/lib/api/keys";

export type HelpContext = { appUrl: string };

export type HelpArticle = {
  slug: string;
  group: "Getting started" | "Pro features" | "Account";
  title: string;
  summary: string;
  body: (context: HelpContext) => ReactNode;
};

const linkClass = "underline underline-offset-2 hover:text-lacquer";

function Guide({ slug, children }: { slug: string; children: ReactNode }) {
  return (
    <Link href={`/help/${slug}`} className={linkClass}>
      {children}
    </Link>
  );
}

export const HELP_GROUPS: HelpArticle["group"][] = ["Getting started", "Pro features", "Account"];

export const HELP_ARTICLES: HelpArticle[] = [
  {
    slug: "first-steps",
    group: "Getting started",
    title: "Your first ten minutes",
    summary: "Add your people, put a deal on Sales, and see it on Home.",
    body: () => (
      <>
        <P>
          A new book starts with two empty boards: <Ui>Sales</Ui> for deals you are chasing, and <Ui>Onboarding</Ui> for customers who said
          yes.
        </P>
        <Steps>
          <li>
            <Ui>Add your people.</Ui> Go to <Ui>People → Import</Ui> and drop in a spreadsheet, an export from another CRM, or your phone&apos;s
            contacts. Or add one person at a time with <Ui>Add</Ui>.
          </li>
          <li>
            <Ui>Put a deal on Sales.</Ui> Open <Ui>Sales</Ui>, press <Ui>Add</Ui> under a stage, and give the card an organization, a person,
            and a value.
          </li>
          <li>
            <Ui>Move it when the conversation moves.</Ui> Drag the card to the next stage, or use its <Ui>···</Ui> menu.
          </li>
          <li>
            <Ui>Check Home.</Ui> It compares this month&apos;s new deals and their value with last month&apos;s, and lists the deals that have
            gone quiet.
          </li>
        </Steps>
        <Tip>
          Press <Code>Ctrl K</Code> (<Code>Cmd K</Code> on a Mac) anywhere to search the book or jump to a page.
        </Tip>
      </>
    ),
  },
  {
    slug: "boards",
    group: "Getting started",
    title: "Sales and Onboarding boards",
    summary: "Stages, cards, quiet deals, next actions, and the onboarding checklist.",
    body: () => (
      <>
        <P>
          <Ui>Sales</Ui> starts with the stages New, Talking, Proposal, Won, and Lost. <Ui>Onboarding</Ui> starts with Welcome, Setup, First
          win, and Steady.
        </P>
        <H2>Cards</H2>
        <P>
          Each card is one deal, or one customer you are onboarding. It belongs to an organization, can have a person, and on Sales can
          have a value in dollars. Open a card to see its timeline, notes, next action, and checklist.
        </P>
        <P>
          Drag a card between stages, or open its <Ui>···</Ui> menu to move or edit it. Switch between <Ui>Board</Ui> and <Ui>List</Ui> at
          the top right of each board.
        </P>
        <H2>Quiet deals</H2>
        <P>
          An open card with nothing new for {QUIET_DAYS} days is marked quiet, and Home lists it, so stuck deals are easy to spot. A note, a
          next action, or a move counts as something new.
        </P>
        <H2>Next actions</H2>
        <P>Give a card one next step and a due date, like &quot;Send the quote, Friday&quot;. Overdue steps stand out.</P>
        <H2>The onboarding checklist</H2>
        <P>New Onboarding cards come with a short checklist: kickoff note sent, access shared, first win logged. Tick items off on the card.</P>
        <H2>Changing stages</H2>
        <P>
          Hold a stage, then drag it to rearrange the board. The <Ui>···</Ui> menu can still rename a stage or move it one place, and the
          field at the end of the board adds one. Won, Lost, and Steady are end stages: cards there are finished and never count as quiet.
        </P>
      </>
    ),
  },
  {
    slug: "people",
    group: "Getting started",
    title: "People and organizations",
    summary: "Who is on the book, the companies they belong to, and their timelines.",
    body: () => (
      <>
        <P>
          <Ui>People</Ui> are everyone on the book, whether or not they have a card. <Ui>Organizations</Ui> are the shops, studios, and
          companies they belong to.
        </P>
        <List>
          <li>A person belongs to one organization at most. Set it on the person&apos;s page.</li>
          <li>Each person and organization has a timeline: notes, cards, and mail with them, newest first.</li>
          <li>Adding a card with a new organization or person name adds them for you.</li>
          <li>Search finds people by name or email, organizations by name or website, and cards by title.</li>
        </List>
        <H2>Editing</H2>
        <P>
          Click any detail on a person&apos;s or organization&apos;s page to change it. Press Enter or click away to save, or Escape to
          leave it as it was. Two people cannot share an email: if you type one that is already on the book, MusterLog says who has it
          and offers to merge the two.
        </P>
        <P>
          On the <Ui>People</Ui> and <Ui>Organizations</Ui> lists you can change a person&apos;s title and organization, or an
          organization&apos;s industry, right in the table. Tick rows to change many at once: set their organization or industry, export
          them as a CSV the import page reads back, or delete them, up to 500 at a time.
        </P>
        <H2>Duplicates</H2>
        <P>
          When two records look like the same person (same email or name) or the same organization (same name or website), their pages
          say so. <Ui>Merge</Ui> moves the cards, notes, next steps and mail onto the record you keep, lets you pick which details to
          keep where the two differ, and then deletes the other one. A merge cannot be undone.
        </P>
        <H2>Deleting</H2>
        <P>
          Deleting a person removes their own notes and next steps. Their cards stay, with no contact, and their mail stays in Mail. An
          organization that still has cards cannot be deleted, because every card needs one: merge it into another organization
          instead, and its cards move with it.
        </P>
      </>
    ),
  },
  {
    slug: "import",
    group: "Getting started",
    title: "Importing contacts and deals",
    summary: "Bring in people, organizations, and deals from a spreadsheet, another CRM, or your phone.",
    body: () => (
      <>
        <P>
          Open <Ui>Import</Ui> from People, Organizations, Sales, or Onboarding. One page reads all of them: a row can be a person, an
          organization, a deal, or all three, and they are linked as the row has them.
        </P>
        <H2>What it reads</H2>
        <P>
          CSV, Excel (.xlsx), contacts (.vcf), JSON, or rows pasted from a spreadsheet. Up to {MAX_ROWS.toLocaleString()} rows and 5 MB a
          file. Old Excel files (.xls) need saving as .xlsx or CSV first. A MusterLog download (Settings → Download my data) brings a whole
          book across, deals and all.
        </P>
        <H2>How it works</H2>
        <Steps>
          <li>Drop the file. Your column headings can be called anything: MusterLog recognizes the ones spreadsheets, Google, Apple, and most CRMs use.</li>
          <li>Check the columns. Point any column somewhere else, keep it as a note, or skip it.</li>
          <li>If the file has deals, pick the board and check where each stage in the file goes. Won and lost deals go to the Won and Lost stages.</li>
          <li>
            Choose what happens to <Ui>duplicates</Ui>: skip them, fill in only their empty fields, or overwrite them. People match by email
            (or name), organizations by website (or name), and deals by name and organization on the same board.
          </li>
          <li>
            Press <Ui>Import</Ui>. Nothing is saved before that.
          </li>
        </Steps>
        <H2>Deals</H2>
        <List>
          <li>A row is a deal when it has a deal name, a value, or a stage. With no deal name, the deal is named after its organization.</li>
          <li>Every deal needs an organization. With none, MusterLog uses the person&apos;s organization, their work email&apos;s domain, or else their name.</li>
          <li>Values are read as written (&quot;$1,200&quot;, &quot;1200.50&quot;); currencies are not converted. Onboarding cards have no value.</li>
          <li>A <Ui>Last activity</Ui> date keeps quiet-deal alerts right: a deal that went quiet in your old CRM shows as quiet here too.</li>
          <li>A <Ui>Next step</Ui> becomes the card&apos;s next action, due on the <Ui>Next step due</Ui> date or today.</li>
          <li>Importing never sends letters or starts automations, even when a deal lands in a stage that has them.</li>
        </List>
        <H2>Undoing an import</H2>
        <P>
          For 24 hours after an import, <Ui>Undo this import</Ui> (on the results, on the Import page, and in Settings) removes the deals,
          people, and organizations it added, and the notes and next steps it wrote. Anything someone has changed, moved, written to, or
          noted since is kept. What the import updated on records that were already on the book stays as it is.
        </P>
        <H2>Getting a file out of another tool</H2>
        <List>
          <li>Google Contacts: Export → Google CSV.</li>
          <li>iPhone or Mac Contacts: select the contacts → Export vCard.</li>
          <li>Pipedrive, HubSpot, Salesforce: export the deals list (in Salesforce, an opportunities report) to CSV or Excel. People and companies come along in the same file.</li>
          <li>Most other CRMs: look for Export, or Download as CSV, on the deals, contacts, or companies list.</li>
        </List>
      </>
    ),
  },
  {
    slug: "mail",
    group: "Pro features",
    title: "Connecting your mailbox",
    summary: "Send and read mail from your own address.",
    body: () => (
      <>
        <P>
          Connect a mailbox on the <Ui>Mail</Ui> page to send letters from MusterLog and read your inbox there. MusterLog sends as you, from
          your own address, through your own provider. Mail is part of Pro.
        </P>
        <H2>App passwords</H2>
        <P>
          Most accounts use two-step verification, so they need an <Ui>app password</Ui>: a separate password made for one app. Your normal
          password will not work. Use your full email address as the username.
        </P>
        <Table
          head={["Provider", "SMTP server", "Port", "Make an app password at"]}
          rows={MAIL_PROVIDERS.filter((provider) => provider.appPassword).map((provider) => [
            provider.name,
            <Code key="host">{provider.host}</Code>,
            String(provider.port),
            provider.appPassword,
          ])}
        />
        <H2>Reading your inbox</H2>
        <P>Reading mail needs IMAP turned on in your provider&apos;s settings. In Gmail: Settings → See all settings → Forwarding and POP/IMAP.</P>
        <H2>Outlook and Microsoft 365</H2>
        <P>
          Outlook.com, Hotmail, and Microsoft 365 do not take an app password. On the Mail page, use <Ui>Sign in with Microsoft</Ui>. A work
          account may ask a Microsoft 365 admin to approve MusterLog for the organization first. After that, each person signs in on their own.
          The button is there once the server has a Microsoft app, which is set up by whoever runs MusterLog.
        </P>
        <H2>Common problems</H2>
        <List>
          <li>
            <Ui>&quot;The username or password was not accepted&quot;</Ui>: use an app password, not your normal password, and your full email
            address as the username.
          </li>
          <li>
            <Ui>&quot;IMAP is off&quot;</Ui>: turn on IMAP in your provider&apos;s settings, then open Inbox again.
          </li>
        </List>
      </>
    ),
  },
  {
    slug: "automations",
    group: "Pro features",
    title: "Automations",
    summary: "Follow-up letters and card moves on a timer, and cards from your website forms.",
    body: () => (
      <>
        <P>Automations do the follow-up for you. There are two kinds, and both are part of Pro.</P>
        <H2>Stage rules</H2>
        <P>A stage rule runs when a card arrives in a stage, whether it is moved there or added there (cards brought in by an import do not set rules off). It can send a letter to the card&apos;s person after a timer, move the card to another stage on the same board after a timer, or both.</P>
        <Tip>
          Example: when a card lands in <Ui>Proposal</Ui>, email the person 3 days later (&quot;Any questions about the quote?&quot;), and
          move the card back to <Ui>Talking</Ui> after 10 days.
        </Tip>
        <H2>Webhook rules</H2>
        <P>
          A webhook rule runs when another system calls MusterLog: a contact form on your website, a booking tool, or Zapier. It can add a
          card to a stage on Sales or Onboarding (adding the person and organization if they are new), send the person a letter after a
          wait, or both.
        </P>
        <P>If the same person comes in again while they already have an open card on that board, MusterLog adds a note to that card instead of making a second one.</P>
        <H2>Timing</H2>
        <P>Waits are whole days and hours, up to 90 days. Letters that are due go out on the hour. Moving a card away before its wait ends cancels what was waiting for it.</P>
        <H2>Editing, pausing and removing</H2>
        <P>
          Press <Ui>Edit</Ui> on a rule to change its name, stage, letter, waits or what it does. A stage rule stays a stage rule and a
          webhook rule keeps its address and token. If the rule already has letters or moves waiting, choose whether they take the new
          wording and stage or go out as they were. Either way, the times they were due to send stay the same.
        </P>
        <P>
          <Ui>Pause</Ui> stops a rule without losing it. While it is paused it queues nothing new, calls to its webhook are refused, and what
          was already waiting holds until you press <Ui>Resume</Ui>. Anything that came due while it was paused then goes out within the hour.
        </P>
        <P>
          <Ui>Remove</Ui> deletes the rule and cancels everything it still had waiting. It asks first and cannot be undone.
        </P>
        <H2>Before you start</H2>
        <P>
          Letters need a <Guide slug="mail">connected mailbox</Guide>. Every rule needs at least one thing to do.
        </P>
        <H2>Setting up a webhook</H2>
        <P>
          After you create a webhook rule, MusterLog shows its address and token <Ui>once</Ui>. Copy both into the other system. It sends a
          JSON body like this, with the token as <Code>Authorization: Bearer &lt;token&gt;</Code>:
        </P>
        <Block>{`{ "email": "ada@example.com", "name": "Ada Lovelace", "company": "Acme",
  "title": "Website redesign", "note": "From the contact form" }`}</Block>
        <P>
          Only <Code>email</Code> is required.
        </P>
        <H2>Be a good sender</H2>
        <P>
          Canada&apos;s anti-spam law (CASL) covers commercial email: have consent to email the people you contact, say who you are, and
          honour requests to stop.
        </P>
      </>
    ),
  },
  {
    slug: "mcp",
    group: "Pro features",
    title: "Connecting an AI assistant (MCP)",
    summary: "Let Claude or another assistant read and work in your book.",
    body: ({ appUrl }) => (
      <>
        <P>
          MCP lets an AI assistant such as Claude work in your book: look people up, read the conversation before you reply, add notes and
          cards, and set up automations. It can only see this book. MCP is part of Pro.
        </P>
        <Steps>
          <li>
            Open <Ui>MCP</Ui> and mint a token. Copy it: it is shown <Ui>once</Ui>, and minting again replaces it.
          </li>
          <li>
            In your assistant, add a custom connector (an MCP server) with the address <Code>{`${appUrl}/api/mcp`}</Code> and the token as a
            Bearer token.
          </li>
          <li>Ask it things like &quot;Who is waiting on a reply?&quot; or &quot;Draft a follow-up to Jane about the spring order.&quot;</li>
        </Steps>
        <P>
          The assistant can send mail from your connected mailbox when you ask it to, so read drafts before you say yes. To cut off access,
          mint a new token.
        </P>
      </>
    ),
  },
  {
    slug: "api",
    group: "Pro features",
    title: "The REST API",
    summary: "Connect your own code, a website, or Zapier over HTTP and JSON.",
    body: ({ appUrl }) => (
      <>
        <P>
          The API connects your own code, a website, or a tool like Zapier to your book. Every endpoint, with examples, is on the{" "}
          <Ui>API</Ui> page in the app. The API is part of Pro.
        </P>
        <List>
          <li>
            Create a key on the <Ui>API</Ui> page. It is shown <Ui>once</Ui>; MusterLog keeps only a fingerprint. A book can hold up to{" "}
            {MAX_KEYS} keys, so revoke ones you no longer use.
          </li>
          <li>
            Send it on every request: <Code>Authorization: Bearer mlk_…</Code>
          </li>
          <li>
            The address is <Code>{`${appUrl}/api/v1`}</Code>. Try <Code>GET /me</Code> to check a key works.
          </li>
          <li>
            Up to {REQUESTS_PER_MINUTE} requests a minute per key, and {MAIL_PER_HOUR} letters an hour per book through <Code>POST /mail</Code>.
          </li>
          <li>
            Errors come back as JSON with a <Code>code</Code>, a plain <Code>message</Code>, and a <Code>requestId</Code> to quote if you
            write to us.
          </li>
          <li>
            If the book leaves Pro, its keys answer <Code>403 plan_required</Code> until it upgrades again.
          </li>
        </List>
        <Block>{`curl ${appUrl}/api/v1/me \\
  -H "Authorization: Bearer mlk_..."`}</Block>
        <Tip>
          For a website form, a <Guide slug="automations">webhook rule</Guide> is simpler than the API: no code, one address, and it adds
          cards for you.
        </Tip>
      </>
    ),
  },
  {
    slug: "billing",
    group: "Account",
    title: "Plans and billing",
    summary: "What Free and Pro include, upgrading, switching, and cancelling.",
    body: () => (
      <>
        <Table
          head={["", "Free", "Pro"]}
          rows={[
            ["Sales and Onboarding boards, people, organizations, import", "Yes", "Yes"],
            ["Mail from your own mailbox", "", "Yes"],
            ["Automations", "", "Yes"],
            ["MCP assistant and REST API", "", "Yes"],
            ["Price", "Free", "CA$7.99 a month, or CA$79.99 a year"],
          ]}
        />
        <List>
          <li>
            Upgrade from <Ui>Settings → Subscription</Ui>. Payment is handled by Stripe; MusterLog never sees your card number.
          </li>
          <li>
            <Ui>Manage billing</Ui> in Settings opens Stripe&apos;s portal: change your card, see invoices, switch between monthly and yearly,
            or cancel.
          </li>
          <li>Cancelling keeps Pro until the end of the period you paid for, then the book goes back to Free. Your data stays; the Pro pages lock until you upgrade again.</li>
          <li>The free setup call is free on every plan.</li>
        </List>
      </>
    ),
  },
  {
    slug: "account",
    group: "Account",
    title: "Your account, password, and data",
    summary: "Passwords, secure mode, renaming the book, downloading your data, and closing your account.",
    body: () => (
      <>
        <List>
          <li>
            <Ui>Forgot your password?</Ui> Use the link on the sign-in page. The emailed link works once and for a limited time.
          </li>
          <li>
            <Ui>Change your password</Ui> in Settings → Account.
          </li>
          <li>
            <Ui>Secure mode</Ui> in Settings, just above Download my data. Off: cookies keep you signed in on this browser. On: no
            cookies save the login, so you sign in again the next time you open the site.
          </li>
          <li>
            <Ui>Rename the book</Ui> at the top of Settings.
          </li>
          <li>
            <Ui>Download your data</Ui> in Settings → Your data: everything in the book as one JSON file (people, organizations, cards,
            notes, mail, and automations). Passwords and tokens are left out.
          </li>
          <li>
            <Ui>Delete your account</Ui> at the bottom of Settings. This deletes the book and everything in it, and cancels Pro at once with
            no refund for the rest of the period. It cannot be undone, so download your data first.
          </li>
        </List>
        <P>
          See also the{" "}
          <Link href="/privacy" className={linkClass}>
            privacy policy
          </Link>{" "}
          and the{" "}
          <Link href="/terms" className={linkClass}>
            terms
          </Link>
          .
        </P>
      </>
    ),
  },
];

export function helpArticle(slug: string) {
  return HELP_ARTICLES.find((article) => article.slug === slug) ?? null;
}

export function helpContext(): HelpContext {
  return { appUrl: (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "") };
}
