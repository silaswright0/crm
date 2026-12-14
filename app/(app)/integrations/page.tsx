import Link from "next/link";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { feedFor, feedUrl } from "@/lib/calendar-feed";
import { db } from "@/lib/db";
import { notificationSubscriptions } from "@/lib/db/schema";
import { listAutomationStages } from "@/lib/db/queries";
import { formatWhen } from "@/lib/format";
import { makeCalendarFeed, removeDigest, stopCalendarFeed, testDigest } from "@/lib/integration-actions";
import { CHANNEL_LABELS, FREE_QUIET_DAYS, FREE_WEEKDAYS, hourLabel, isChannel, weekdaysLabel } from "@/lib/notify";
import { requireWorkspace } from "@/lib/session";
import { appUrl } from "@/lib/site";
import { systemMailConfigured } from "@/lib/system-mail";
import { CopyButton } from "@/components/copy-button";
import { ForgetIssuedToken } from "@/components/forget-issued-token";
import { BookingForm, DigestForm } from "@/components/integration-forms";
import { PendingButton } from "@/components/pending-button";
import { PageHeader, buttonClass, ghostClass, kickerClass } from "@/components/ui";

export const metadata = { title: "Integrations" };
export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  "digest-added": "Digest saved. It goes out at the next time you picked, on a day with quiet deals.",
  "digest-tested": "Test sent. Check where it went.",
  "calendar-off": "Calendar link turned off. Calendars that subscribed to it stop updating.",
  "calendly-connected": "Calendly connected. New bookings add a card; the rule is on the Automations page.",
};

function Section({ id, title, tag, children }: { id: string; title: string; tag: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-line pt-8">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-sign text-2xl tracking-[-0.03em]">{title}</h2>
        <span className="font-mono text-[11px] text-muted">{tag}</span>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { workspace, user } = await requireWorkspace();
  const pro = workspace.plan === "pro";
  const params = await searchParams;
  const jar = await cookies();

  const calendarIssued = jar.get("ml_calendar_issued")?.value ?? "";
  const calendarToken = /^mlc_[0-9a-f]{40}$/.test(calendarIssued) ? calendarIssued : null;
  const bookingIssued = (jar.get("ml_booking_issued")?.value ?? "").match(/^[0-9a-f-]{36}\.([0-9a-f]{32})$/i);
  const bookingLink = bookingIssued ? `${appUrl()}/api/hooks/${bookingIssued[1]}` : null;

  const [subs, feed, stageChoices] = await Promise.all([
    db.select().from(notificationSubscriptions).where(eq(notificationSubscriptions.userId, user.id)).orderBy(notificationSubscriptions.createdAt),
    feedFor(user.id),
    pro ? listAutomationStages(workspace.id) : Promise.resolve([]),
  ]);
  const timeZones = Intl.supportedValuesOf("timeZone");
  const mailReady = systemMailConfigured() || process.env.NODE_ENV !== "production";

  return (
    <div>
      <PageHeader
        title="Integrations"
        lede="Connect MusterLog to the places you already work: a daily nudge about deals going quiet, your next steps in your calendar, bookings that open cards, and your data from another CRM."
      />
      {params.notice && NOTICES[params.notice] ? (
        <p role="status" className="mb-6 border-l-4 border-steady pl-4 text-sm">
          {NOTICES[params.notice]}
        </p>
      ) : null}
      {params.error ? (
        <p role="alert" className="mb-6 border-l-4 border-lacquer pl-4 text-sm text-lacquer">
          {params.error.slice(0, 300)}
        </p>
      ) : null}

      <div className="space-y-12">
        <Section id="digest" title="Quiet-deal digest" tag={pro ? "Email, Slack, Teams, webhook" : "Email free · more on Pro"}>
          <p className="max-w-2xl text-sm leading-6 text-muted">
            Once a day, a list of open deals with nothing new (no card change, no letter) for a while. Days with nothing quiet send nothing.
          </p>
          {!mailReady ? (
            <p className="mt-3 text-sm text-lacquer">This server cannot send email yet, so email digests will not arrive. Slack, Teams, and webhooks still work.</p>
          ) : null}
          {subs.length ? (
            <ul className="mt-5 divide-y divide-line border-y border-line">
              {subs.map((sub) => {
                const channel = isChannel(sub.channel) ? sub.channel : "email";
                const weekdays = pro ? sub.weekdays : FREE_WEEKDAYS;
                const quiet = pro ? sub.quietDays : FREE_QUIET_DAYS;
                const waiting = channel !== "email" && !pro;
                return (
                  <li key={sub.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {CHANNEL_LABELS[channel]}
                        <span className="font-normal text-muted"> · {channel === "email" ? user.email : sub.targetHint}</span>
                      </p>
                      <p className="mt-0.5 text-sm text-muted">
                        {hourLabel(sub.hour)} {sub.timeZone.replace(/_/g, " ")}, {weekdaysLabel(weekdays)} · deals quiet {quiet}+ days
                        {sub.lastSentOn ? ` · last checked ${formatWhen(sub.lastSentOn)}` : ""}
                      </p>
                      {waiting ? <p className="mt-1 text-sm text-lacquer">Waiting: Slack, Teams, and webhooks are on Pro.</p> : null}
                      {sub.lastError && !waiting ? <p className="mt-1 text-sm text-lacquer">Last try: {sub.lastError}</p> : null}
                    </div>
                    <div className="flex gap-2">
                      <form action={testDigest}>
                        <input type="hidden" name="id" value={sub.id} />
                        <PendingButton className={ghostClass} pending="Sending…">
                          Send a test
                        </PendingButton>
                      </form>
                      <form action={removeDigest}>
                        <input type="hidden" name="id" value={sub.id} />
                        <PendingButton className={ghostClass} pending="Removing…">
                          Remove
                        </PendingButton>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <div className="mt-6 max-w-2xl border border-line bg-paper-2 p-5">
            <p className={`${kickerClass} mb-4`}>{subs.length ? "Add another" : "Turn it on"}</p>
            <DigestForm pro={pro} timeZones={timeZones} defaultZone="America/Toronto" />
          </div>
        </Section>

        <Section id="calendar" title="Next steps in your calendar" tag="Free">
          <p className="max-w-2xl text-sm leading-6 text-muted">
            A private link your calendar subscribes to: each open next step shows as an all-day event on its due date, linked back to the deal.
            Google Calendar refreshes it every few hours; Outlook and Apple Calendar more often. Anyone with the link can read it, so keep it to
            yourself and replace it if it gets out.
          </p>
          {calendarToken ? (
            <div className="mt-4 max-w-2xl border-l-4 border-steady pl-4">
              <p className="text-sm">Copy this link now. It is shown once.</p>
              <div className="mt-2 flex items-start justify-between gap-3">
                <p className="break-all font-mono text-xs leading-6">{feedUrl(calendarToken)}</p>
                <CopyButton value={feedUrl(calendarToken)} label="Copy link" />
              </div>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6 text-muted">
                <li>Google Calendar: Other calendars → + → From URL → paste.</li>
                <li>Outlook: Add calendar → Subscribe from web → paste.</li>
                <li>Apple Calendar: File → New Calendar Subscription → paste.</li>
              </ul>
              <ForgetIssuedToken kind="calendar" />
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {feed ? <p className="text-sm text-muted">A link is on, made {formatWhen(feed.createdAt)}.</p> : null}
            <form action={makeCalendarFeed}>
              <PendingButton className={feed ? ghostClass : buttonClass} pending="Making…">
                {feed ? "Replace the link" : "Make a calendar link"}
              </PendingButton>
            </form>
            {feed ? (
              <form action={stopCalendarFeed}>
                <PendingButton className={ghostClass} pending="Turning off…">
                  Turn off
                </PendingButton>
              </form>
            ) : null}
          </div>
        </Section>

        <Section id="booking" title="Bookings open cards" tag={pro ? "Cal.com, Calendly" : "Pro"}>
          <p className="max-w-2xl text-sm leading-6 text-muted">
            When someone books a meeting, they are added as a person (with their company, when the booking form asks) and get a card in the
            stage you pick, noting what they booked and when. It is a webhook rule, so you can also have it send them a letter from the{" "}
            <Link href="/automations" className="underline underline-offset-2">
              Automations
            </Link>{" "}
            page.
          </p>
          {bookingLink ? (
            <div className="mt-4 max-w-2xl border-l-4 border-steady pl-4">
              <p className="text-sm">Paste this into Cal.com → Settings → Developer → Webhooks → New, as the Subscriber URL, with Booking created ticked. It is shown once.</p>
              <div className="mt-2 flex items-start justify-between gap-3">
                <p className="break-all font-mono text-xs leading-6">{bookingLink}</p>
                <CopyButton value={bookingLink} label="Copy link" />
              </div>
              <ForgetIssuedToken kind="booking" />
            </div>
          ) : null}
          {pro ? (
            <div className="mt-6 max-w-2xl border border-line bg-paper-2 p-5">
              <BookingForm stages={stageChoices} />
            </div>
          ) : (
            <p className="mt-4 text-sm">
              <Link href="/settings?billing=upgrade" className="underline underline-offset-2">
                Upgrade to Pro
              </Link>{" "}
              to connect a booking page.
            </p>
          )}
        </Section>

        <Section id="import" title="Bring your data from another CRM" tag="Free">
          <p className="max-w-2xl text-sm leading-6 text-muted">
            Read people, organizations, and deals straight from Pipedrive or HubSpot with a token, or import an export file from Salesforce or
            anything else. You see a preview first, and an import can be undone for 24 hours.
          </p>
          <Link href="/import#from-crm" className={`${buttonClass} mt-4 inline-block`}>
            Open Import
          </Link>
        </Section>

        <Section id="more" title="Build your own" tag="Pro">
          <ul className="space-y-2 text-sm leading-6">
            <li>
              <Link href="/automations" className="underline underline-offset-2">
                Webhook rules
              </Link>{" "}
              take contacts from website forms, Zapier, or Make.
            </li>
            <li>
              <Link href="/developers" className="underline underline-offset-2">
                REST API
              </Link>{" "}
              reads and writes the book from your own code.
            </li>
            <li>
              <Link href="/mcp" className="underline underline-offset-2">
                MCP
              </Link>{" "}
              lets an AI assistant like Claude work in the book.
            </li>
          </ul>
        </Section>
      </div>
    </div>
  );
}
