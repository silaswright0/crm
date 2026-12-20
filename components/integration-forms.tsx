"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { addDigest, connectBooking } from "@/lib/integration-actions";
import { PendingButton } from "@/components/pending-button";
import { StageSelect } from "@/components/automation-fields";
import { buttonClass, fieldClass, labelClass } from "@/components/ui";

type Channel = "email" | "slack" | "teams" | "webhook";

const CHANNEL_HELP: Record<Channel, string> = {
  email: "Goes to your sign-in address.",
  slack: "In Slack: create an app → Incoming Webhooks → Add New Webhook to Workspace → pick a channel → copy the URL (https://hooks.slack.com/…).",
  teams:
    "In Teams: open the channel → ⋯ → Workflows → “Post to a channel when a webhook request is received” → copy the URL it gives you.",
  webhook:
    "Any https address: Zapier or Make (Catch Hook), n8n, a Discord channel webhook, or your own code. It receives JSON with the deals, plus a ready-to-read text.",
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function DigestForm({ pro, timeZones, defaultZone }: { pro: boolean; timeZones: string[]; defaultZone: string }) {
  const [channel, setChannel] = useState<Channel>("email");
  const [zone, setZone] = useState(defaultZone);

  // Start with the browser's own time zone when it is one we know. The server cannot see it, so this
  // runs after the first render rather than in it (which would not match the server's HTML).
  useEffect(() => {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one sync from the browser after hydration
    if (local && timeZones.includes(local)) setZone(local);
  }, [timeZones]);

  return (
    <form action={addDigest} className="space-y-4">
      <fieldset>
        <legend className={labelClass}>Send it to</legend>
        <div className="flex flex-wrap gap-2">
          {(["email", "slack", "teams", "webhook"] as const).map((option) => {
            const locked = option !== "email" && !pro;
            return (
              <label
                key={option}
                className={`relative flex cursor-pointer items-center gap-2 border px-3 py-1.5 text-sm ${channel === option ? "border-ink bg-paper" : "border-line text-muted"} ${locked ? "opacity-60" : ""}`}
              >
                <input
                  type="radio"
                  name="channel"
                  value={option}
                  checked={channel === option}
                  disabled={locked}
                  onChange={() => setChannel(option)}
                  className="sr-only"
                />
                {option === "email" ? "Email" : option === "slack" ? "Slack" : option === "teams" ? "Microsoft Teams" : "Webhook"}
                {locked ? <span className="font-mono text-[10px] text-lacquer">Pro</span> : null}
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-sm leading-6 text-muted">{CHANNEL_HELP[channel]}</p>
      </fieldset>

      {channel !== "email" ? (
        <label className="block">
          <span className={labelClass}>{channel === "slack" ? "Slack webhook URL" : channel === "teams" ? "Teams workflow URL" : "Webhook URL"}</span>
          <input name="target" type="url" required placeholder="https://" autoComplete="off" spellCheck={false} className={`${fieldClass} font-mono text-xs`} />
        </label>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={labelClass}>At</span>
          <select name="hour" defaultValue="8" className={fieldClass}>
            {Array.from({ length: 24 }, (_, hour) => (
              <option key={hour} value={hour}>
                {`${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour < 12 ? "am" : "pm"}`}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelClass}>Time zone</span>
          <select name="timeZone" value={zone} onChange={(event) => setZone(event.target.value)} className={fieldClass}>
            {timeZones.map((name) => (
              <option key={name} value={name}>
                {name.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </label>
      </div>

      {pro ? (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <fieldset>
            <legend className={labelClass}>On</legend>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((day, index) => (
                <label key={day} className="flex items-center gap-1.5 border border-line px-2 py-1 text-sm">
                  <input type="checkbox" name="weekday" value={index} defaultChecked={index >= 1 && index <= 5} />
                  {day}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className={labelClass}>Quiet after (days)</span>
            <input name="quietDays" type="number" min={1} max={90} defaultValue={7} className={fieldClass} />
          </label>
        </div>
      ) : (
        <p className="text-sm text-muted">Weekdays, for deals quiet more than 7 days. Pro picks the days and the threshold, and adds Slack, Teams, and webhooks.</p>
      )}

      <PendingButton className={buttonClass} pending="Saving…">
        Add digest
      </PendingButton>
    </form>
  );
}

type StageChoice = { id: string; name: string; pipelineName: string; pipelineKind: "sales" | "onboarding" };

export function BookingForm({ stages }: { stages: StageChoice[] }) {
  const [source, setSource] = useState<"calcom" | "calendly">("calcom");
  return (
    <form action={connectBooking} className="space-y-4">
      <fieldset>
        <legend className={labelClass}>Booking page</legend>
        <div className="flex flex-wrap gap-2">
          {(["calcom", "calendly"] as const).map((option) => (
            <label
              key={option}
              className={`relative flex cursor-pointer items-center border px-3 py-1.5 text-sm ${source === option ? "border-ink bg-paper" : "border-line text-muted"}`}
            >
              <input type="radio" name="source" value={option} checked={source === option} onChange={() => setSource(option)} className="sr-only" />
              {option === "calcom" ? "Cal.com" : "Calendly"}
            </label>
          ))}
        </div>
      </fieldset>
      <StageSelect name="stageId" label="Add a card for each booking in" choices={stages} />
      {source === "calendly" ? (
        <div className="space-y-2">
          <label className="block">
            <span className={labelClass}>Calendly personal access token</span>
            <input name="calendlyToken" type="password" required autoComplete="off" spellCheck={false} className={`${fieldClass} font-mono text-xs`} />
            <span className="mt-1.5 block text-[11px] leading-5 text-muted">
              Calendly → Integrations &amp; apps → API &amp; webhooks → Generate new token. Used once to set up the webhook, then forgotten. Calendly
              webhooks need a paid Calendly plan.
            </span>
          </label>
          <p className="text-[11px] leading-5 text-muted">
            Not comfortable pasting a token here? Make a webhook rule on{" "}
            <Link href="/automations" className="underline underline-offset-2">
              Automations
            </Link>
            , copy the link it shows once, and point Calendly at that link yourself, or through Zapier.
          </p>
        </div>
      ) : (
        <p className="text-sm leading-6 text-muted">You get a link to paste into Cal.com → Settings → Developer → Webhooks, with the Booking created trigger.</p>
      )}
      <PendingButton className={buttonClass} pending="Connecting…">
        {source === "calendly" ? "Connect Calendly" : "Make the Cal.com link"}
      </PendingButton>
    </form>
  );
}
