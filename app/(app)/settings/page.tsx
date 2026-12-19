import Link from "next/link";
import { redirect } from "next/navigation";
import { changePassword, deleteAccount, renameWorkspace, setPlan, setSecureMode } from "@/lib/actions";
import { billingConfigured, publishableKey, syncCheckout } from "@/lib/billing";
import { helpLinks } from "@/lib/help";
import { planSwitchAllowed } from "@/lib/runtime";
import { requireWorkspace } from "@/lib/session";
import { UpgradeToPro } from "@/components/billing";
import { RecentImports } from "@/components/import-history";
import { recentImports } from "@/lib/import-undo";
import { PendingButton } from "@/components/pending-button";
import { PageHeader, buttonClass, fieldClass, ghostClass, labelClass } from "@/components/ui";

const tiers = [
  {
    id: "free",
    name: "Free",
    prices: ["Free"],
    points: [
      "Sales and onboarding boards",
      "People, organizations, notes, and next actions",
      "Import from spreadsheets, other CRMs, and phones",
      "Quiet-deal alerts, a daily quiet-deal email, and a calendar feed of next steps",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    prices: ["$7.99 CAD / month", "$79.99 CAD / year"],
    points: [
      "Everything in Free",
      "Send and read mail from your own mailbox, filed on each person's timeline",
      "Automations: letters and card moves by stage, and website forms that add cards",
      "Quiet-deal digests to Slack, Teams, or a webhook; Calendly and Cal.com bookings",
      "An MCP server for your own AI assistant, and a REST API",
    ],
  },
] as const;

const billingChoices = [
  { interval: "month" as const, label: "Monthly", price: "$7.99 CAD / month" },
  { interval: "year" as const, label: "Yearly", price: "$79.99 CAD / year" },
];

const billingNotes: Record<string, string> = {
  open: "Pro is open. Thank you.",
  pending: "Payment is still being confirmed. Pro opens as soon as Stripe says it went through.",
  none: "This book has no billing account yet.",
  upgrade: "That needs Pro. Mail, Automations, and MCP open on the Pro plan; the boards and the rest of the book stay free.",
};

const passwordNotes: Record<string, { ok: boolean; text: string }> = {
  changed: { ok: true, text: "Password changed. Other sessions on this account are signed out." },
  current: { ok: false, text: "The current password is not right." },
  match: { ok: false, text: "The two new passwords do not match." },
  length: { ok: false, text: "Use 10 to 72 characters." },
  slow: { ok: false, text: "Too many tries. Wait a few minutes." },
};

const deleteNotes: Record<string, string> = {
  name: "Type the workspace name exactly as it is shown.",
  password: "The password is not right.",
  billing: "The Pro subscription could not be cancelled, so nothing was deleted. Try again, or cancel it under Manage billing first.",
  slow: "Too many tries. Wait a few minutes.",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ billing?: string; password?: string; delete?: string }>;
}) {
  const { workspace, user } = await requireWorkspace();
  const history = await recentImports(workspace.id);
  const help = helpLinks();
  const params = await searchParams;
  const billing = billingConfigured();

  // Stripe sends the browser back here with ?billing=<checkout session id>. Read that session now so
  // Pro opens without waiting for the webhook, then drop the id from the address bar.
  if (billing && params.billing?.startsWith("cs_")) {
    let opened = false;
    try {
      opened = await syncCheckout(workspace.id, params.billing);
    } catch (error) {
      console.error("checkout sync failed", error instanceof Error ? error.message : "unknown");
    }
    redirect(`/settings?billing=${opened ? "open" : "pending"}`);
  }
  const note = params.billing ? billingNotes[params.billing] : undefined;
  const passwordNote = params.password ? passwordNotes[params.password] : undefined;
  const deleteNote = params.delete ? deleteNotes[params.delete] : undefined;
  // Without Stripe keys, a local run keeps the old free switch so Pro pages can still be built.
  const local = !billing && planSwitchAllowed();

  return (
    <div>
      <PageHeader title="Settings" lede="The name on the sign, the tier it sits on, and your account." />
      <div className="grid max-w-3xl gap-10">
        <form action={renameWorkspace} className="max-w-xl space-y-3">
          <label className="block">
            <span className={labelClass}>Workspace</span>
            <input name="name" required defaultValue={workspace.name} className={fieldClass} />
          </label>
          <button type="submit" className={buttonClass}>
            Save the name
          </button>
        </form>
        <section>
          <h2 className="font-sign text-2xl tracking-[-0.03em]">Subscription</h2>
          {note ? <p className="mt-2 text-sm text-lacquer">{note}</p> : null}
          {!billing && !local ? (
            <p className="mt-2 text-sm text-muted">Billing is not set up on this server yet.</p>
          ) : null}
          {billing && workspace.stripeCustomerId ? (
            <p className="mt-2 text-sm">
              <a href="/api/billing/portal" className="text-lacquer underline underline-offset-2">
                Manage billing
              </a>
              <span className="text-muted"> · card, invoices, monthly or yearly, cancel</span>
            </p>
          ) : null}
          <div className="mt-4 grid grid-cols-2 gap-3">
            {tiers.map((tier) => {
              const current = workspace.plan === tier.id;
              const body = (
                <>
                  <p className="flex items-baseline justify-between gap-3">
                    <span className={`font-mono text-[11px] ${current ? "text-lacquer" : "text-muted"}`}>
                      {current ? "Current" : "Switch"}
                    </span>
                    <span className="flex flex-col items-end gap-1 text-right font-mono text-[11px] text-muted">
                      {tier.prices.map((price) => (
                        <span key={price}>{price}</span>
                      ))}
                    </span>
                  </p>
                  <h3 className="mt-3 font-sign text-3xl leading-none tracking-[-0.03em]">{tier.name}</h3>
                  <ul className="mt-4 space-y-1.5 text-sm leading-5">
                    {tier.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                  <p className={`mt-5 text-sm ${current ? "text-ink" : "text-muted"}`}>
                    {current ? "This book" : `Switch to ${tier.name}`}
                  </p>
                </>
              );

              if (current) {
                return (
                  <article
                    key={tier.id}
                    aria-current="true"
                    className="border-2 border-ink bg-paper px-4 py-4 text-ink shadow-[4px_4px_0_#102033]"
                  >
                    {body}
                  </article>
                );
              }

              const shaded = "h-full w-full border border-line bg-paper-2 px-4 py-4 text-left text-muted";
              const hover = "transition-colors hover:border-ink hover:bg-paper hover:text-ink";
              if (billing && tier.id === "pro") {
                return (
                  <UpgradeToPro
                    key={tier.id}
                    publishableKey={publishableKey()}
                    choices={billingChoices}
                    className={`${shaded} ${hover}`}
                  >
                    {body}
                  </UpgradeToPro>
                );
              }
              if (billing && tier.id === "free" && workspace.stripeCustomerId) {
                // Leaving Pro goes through Stripe, so the subscription is cancelled where it is billed.
                return (
                  <a key={tier.id} href="/api/billing/portal" className={`block ${shaded} ${hover}`}>
                    {body}
                  </a>
                );
              }
              if (!local) {
                return (
                  <article key={tier.id} className={shaded}>
                    {body}
                  </article>
                );
              }

              return (
                <form key={tier.id} action={setPlan} className="min-w-0">
                  <button
                    type="submit"
                    name="plan"
                    value={tier.id}
                    className={`${shaded} ${hover}`}
                  >
                    {body}
                  </button>
                </form>
              );
            })}
          </div>
        </section>
        <section>
          <h2 className="font-sign text-2xl tracking-[-0.03em]">Account</h2>
          <p className="mt-3 text-sm">
            {user.name} <span className="text-muted">· {user.email}</span>
          </p>

          <form action={setSecureMode} className="mt-6 max-w-xl space-y-3">
            <h3 className="text-sm font-medium">Secure mode</h3>
            <p className="text-sm leading-6 text-muted">
              Off: you stay signed in on this browser. On: you sign in again the next time you open the site.
            </p>
            <label className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                name="secureMode"
                defaultChecked={user.secureMode}
                className="h-4 w-4 accent-lacquer"
              />
              Turn on secure mode
            </label>
            <PendingButton className={buttonClass} pending="Saving…">
              Save secure mode
            </PendingButton>
          </form>

          <form action={changePassword} className="mt-6 max-w-xl space-y-3">
            <h3 className="text-sm font-medium">Change password</h3>
            {passwordNote ? (
              <p className={`text-sm ${passwordNote.ok ? "text-steady" : "text-lacquer"}`}>{passwordNote.text}</p>
            ) : null}
            <label className="block">
              <span className={labelClass}>Current password</span>
              <input name="current" type="password" required autoComplete="current-password" className={fieldClass} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={labelClass}>New password</span>
                <input name="password" type="password" required minLength={10} autoComplete="new-password" className={fieldClass} />
              </label>
              <label className="block">
                <span className={labelClass}>New password again</span>
                <input name="confirm" type="password" required minLength={10} autoComplete="new-password" className={fieldClass} />
              </label>
            </div>
            <PendingButton className={buttonClass} pending="Saving…">
              Change password
            </PendingButton>
          </form>

          <div className="mt-8 max-w-xl">
            <h3 className="text-sm font-medium">Your data</h3>
            <p className="mt-1 text-sm leading-6 text-muted">
              Everything in this book as one JSON file: people, organizations, cards, notes, mail, and automations. Passwords and
              tokens are left out.
            </p>
            <a href="/api/export" className={`${ghostClass} mt-3 inline-block`}>
              Download my data
            </a>
          </div>
        </section>

        {history.length ? (
          <section>
            <h2 className="font-sign text-2xl tracking-[-0.03em]">Imports</h2>
            <p className="mt-1 text-sm text-muted">
              Imports from the last 24 hours, each of which can be undone. After 24 hours the import&apos;s record is deleted and what it added stays as ordinary records. <Link href="/import" className="underline underline-offset-2 hover:text-ink">Import more</Link>
            </p>
            <RecentImports imports={history} bare />
          </section>
        ) : null}
        <section>
          <h2 className="font-sign text-2xl tracking-[-0.03em]">Help</h2>
          <p className="mt-3 text-sm">
            <Link href="/help" className="text-lacquer underline underline-offset-2">
              Help guides
            </Link>
            {help.consultUrl ? (
              <>
                <span className="text-muted"> · </span>
                <a href={help.consultUrl} target="_blank" rel="noopener noreferrer" className="text-lacquer underline underline-offset-2">
                  Book a free setup call
                </a>
              </>
            ) : null}
            {help.contact ? (
              <>
                <span className="text-muted"> · </span>
                <a href={`mailto:${help.contact}`} className="text-lacquer underline underline-offset-2">
                  Email us
                </a>
              </>
            ) : null}
          </p>
          <p className="mt-1 text-sm text-muted">
            {help.consultUrl ? "The setup call is free on any plan: twenty minutes to set up your boards, import, or mail." : "Short guides to setup, mail, automations, and billing."}
          </p>
        </section>

        <section className="border-t border-line pt-8">
          <h2 className="font-sign text-2xl tracking-[-0.03em]">Delete account</h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
            Deletes this book and everything in it: people, organizations, cards, notes, mail, automations, and your login. A Pro
            subscription is cancelled at once, with no refund for the rest of the period. This cannot be undone, so download your data
            first if you want a copy.
          </p>
          {deleteNote ? <p className="mt-3 text-sm text-lacquer">{deleteNote}</p> : null}
          <form action={deleteAccount} className="mt-4 max-w-xl space-y-3">
            <label className="block">
              <span className={labelClass}>Type the workspace name ({workspace.name})</span>
              <input name="confirm" required autoComplete="off" className={fieldClass} />
            </label>
            <label className="block">
              <span className={labelClass}>Password</span>
              <input name="password" type="password" required autoComplete="current-password" className={fieldClass} />
            </label>
            <PendingButton
              className="bg-lacquer-deep px-3 py-2 text-sm font-medium text-paper hover:bg-ink disabled:opacity-40"
              pending="Deleting…"
            >
              Delete this account
            </PendingButton>
          </form>
        </section>
      </div>
    </div>
  );
}
