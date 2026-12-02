import { redirect } from "next/navigation";
import { renameWorkspace, setPlan } from "@/lib/actions";
import { billingConfigured, publishableKey, syncCheckout } from "@/lib/billing";
import { planSwitchAllowed } from "@/lib/runtime";
import { requireWorkspace } from "@/lib/session";
import { UpgradeToPro } from "@/components/billing";
import { PageHeader, buttonClass, fieldClass, labelClass } from "@/components/ui";

const tiers = [
  {
    id: "free",
    name: "Free",
    prices: ["Free"],
    points: ["The book and both boards", "People and organizations", "Mail, Automations, and MCP stay locked"],
  },
  {
    id: "pro",
    name: "Pro",
    prices: ["$7.99 CAD / month", "$79.99 CAD / year"],
    points: ["Everything in Free", "Mail leaves this book", "Automations and the MCP door"],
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

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ billing?: string }>;
}) {
  const { workspace, user } = await requireWorkspace();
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
  // Without Stripe keys, a local run keeps the old free switch so Pro pages can still be built.
  const local = !billing && planSwitchAllowed();

  return (
    <div>
      <PageHeader title="Settings" lede="The name on the sign, the person who keeps this book, and the tier it sits on." />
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
          <h2 className="font-sign text-2xl tracking-[-0.03em]">Keeper</h2>
          <p className="mt-3 text-sm">
            {user.name} <span className="text-muted">· {user.email}</span>
          </p>
        </section>
      </div>
    </div>
  );
}
