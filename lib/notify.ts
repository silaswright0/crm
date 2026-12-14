import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { notificationSubscriptions, users, workspaces } from "@/lib/db/schema";
import { money } from "@/lib/format";
import { addressHint, httpsUrl, postJson } from "@/lib/outbound";
import { open, seal } from "@/lib/secret-box";
import { appUrl } from "@/lib/site";
import { sendSystemMail } from "@/lib/system-mail";

// Quiet-deal digests: once a day, at the hour and on the weekdays a user picked in their own time zone,
// a list of open deals nobody has touched for a while goes to their email, a Slack or Teams channel,
// or a webhook. A day with no quiet deals sends nothing. Email is free; the other channels, other
// weekdays, and another quiet threshold are Pro.

export const CHANNELS = ["email", "slack", "teams", "webhook"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABELS: Record<Channel, string> = {
  email: "Email",
  slack: "Slack",
  teams: "Microsoft Teams",
  webhook: "Webhook",
};
export const FREE_WEEKDAYS = 62; // Monday to Friday
export const FREE_QUIET_DAYS = 7;
export const MAX_SUBSCRIPTIONS = 10;
export const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const LISTED = 25;

export type QuietDeal = {
  id: string;
  title: string;
  organization: string;
  stage: string;
  board: "sales" | "onboarding";
  valueCents: number | null;
  quietDays: number;
};

export function isChannel(value: string): value is Channel {
  return (CHANNELS as readonly string[]).includes(value);
}

export function validTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zone });
    return zone.length <= 64;
  } catch {
    return false;
  }
}

/** The local calendar date, hour, and weekday (Sunday = 0) at `now` in a time zone. */
export function localParts(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
    weekday: WEEKDAY_NAMES.indexOf(get("weekday") as (typeof WEEKDAY_NAMES)[number]),
  };
}

/** Due once the chosen hour has come on a chosen weekday, if nothing went out on that local date yet.
 * A server that was down at the hour catches up later the same day, never the next. */
export function isDue(sub: { hour: number; timeZone: string; weekdays: number; lastSentOn: string | null }, now: Date) {
  const local = localParts(now, sub.timeZone);
  if (local.weekday < 0 || (sub.weekdays & (1 << local.weekday)) === 0) return false;
  return local.hour >= sub.hour && sub.lastSentOn !== local.date;
}

export function weekdaysLabel(mask: number) {
  if (mask === 127) return "every day";
  if (mask === 62) return "weekdays";
  if (mask === 65) return "weekends";
  return WEEKDAY_NAMES.filter((_, index) => mask & (1 << index)).join(", ");
}

export function hourLabel(hour: number) {
  const suffix = hour < 12 ? "am" : "pm";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve} ${suffix}`;
}

/** Open deals (both boards) whose card and contact's mail have been still for longer than `quietDays`. */
export async function quietDeals(workspaceId: string, quietDays: number, now = new Date()): Promise<QuietDeal[]> {
  const result = await db.execute(sql`
    select id, title, organization, stage, board, value_cents, last_touch from (
      select c.id, c.title, c.value_cents, o.name as organization, s.name as stage, pl.kind as board,
        greatest(c.updated_at, (
          select max(m.created_at) from messages m
          where m.workspace_id = c.workspace_id and pe.email is not null and pe.email <> ''
            and (m.direction = 'in' or m.delivered)
            and position(lower(pe.email) in lower(case when m.direction = 'in' then m.from_address else m.to_address end)) > 0
        )) as last_touch
      from cards c
      join stages s on s.id = c.stage_id and s.kind = 'open'
      join pipelines pl on pl.id = c.pipeline_id
      join organizations o on o.id = c.organization_id
      left join people pe on pe.id = c.person_id
      where c.workspace_id = ${workspaceId}
    ) deals
    where last_touch < ${new Date(now.getTime() - quietDays * 86_400_000).toISOString()}::timestamptz
    order by value_cents desc nulls last, last_touch asc
    limit 500
  `);
  const rows = (Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows ?? []) as Array<{
    id: string;
    title: string;
    organization: string;
    stage: string;
    board: "sales" | "onboarding";
    value_cents: number | null;
    last_touch: Date | string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    organization: row.organization,
    stage: row.stage,
    board: row.board,
    valueCents: row.value_cents,
    quietDays: Math.floor((now.getTime() - new Date(row.last_touch).getTime()) / 86_400_000),
  }));
}

type Digest = { workspaceName: string; quietDays: number; deals: QuietDeal[]; test?: boolean };

function headline({ deals, workspaceName, test }: Digest) {
  const count = deals.length === 1 ? "1 quiet deal" : `${deals.length} quiet deals`;
  return `${test ? "Test: " : ""}${deals.length ? count : "No quiet deals"} in ${workspaceName}`;
}

function dealLine(deal: QuietDeal) {
  const value = deal.valueCents != null ? ` · ${money(deal.valueCents)}` : "";
  return `${deal.organization} · ${deal.stage} · ${deal.quietDays} days quiet${value}`;
}

const cardUrl = (deal: QuietDeal) => `${appUrl()}/cards/${deal.id}`;
const settingsUrl = () => `${appUrl()}/integrations`;

export function emailText(digest: Digest) {
  const shown = digest.deals.slice(0, LISTED);
  const lines = [
    `${headline(digest)}: open deals with nothing new for more than ${digest.quietDays} days.`,
    "",
    ...shown.flatMap((deal) => [`- ${deal.title}`, `  ${dealLine(deal)}`, `  ${cardUrl(deal)}`, ""]),
  ];
  if (digest.deals.length > shown.length) lines.push(`…and ${digest.deals.length - shown.length} more on your boards.`, "");
  if (!digest.deals.length) lines.push("Nothing has gone quiet. This is what the digest looks like when it does.", "");
  lines.push(`Change or turn off this digest: ${settingsUrl()}`);
  return lines.join("\n");
}

const slackEscape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function slackPayload(digest: Digest) {
  const shown = digest.deals.slice(0, LISTED);
  const lines = shown.map((deal) => `• <${cardUrl(deal)}|${slackEscape(deal.title)}>  ${slackEscape(dealLine(deal))}`);
  if (digest.deals.length > shown.length) lines.push(`…and ${digest.deals.length - shown.length} more.`);
  const text = [`*${slackEscape(headline(digest))}* (nothing new for ${digest.quietDays}+ days)`, ...lines, `<${settingsUrl()}|Change this digest>`].join("\n");
  return { text };
}

export function teamsPayload(digest: Digest) {
  const shown = digest.deals.slice(0, LISTED);
  const body: unknown[] = [
    { type: "TextBlock", size: "Medium", weight: "Bolder", wrap: true, text: headline(digest) },
    { type: "TextBlock", isSubtle: true, wrap: true, spacing: "None", text: `Open deals with nothing new for more than ${digest.quietDays} days.` },
    ...shown.map((deal) => ({ type: "TextBlock", wrap: true, text: `[${deal.title}](${cardUrl(deal)})  \n${dealLine(deal)}` })),
  ];
  if (digest.deals.length > shown.length) body.push({ type: "TextBlock", wrap: true, text: `…and ${digest.deals.length - shown.length} more.` });
  body.push({ type: "TextBlock", wrap: true, isSubtle: true, text: `[Change this digest](${settingsUrl()})` });
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body },
      },
    ],
  };
}

/** For Zapier, Make, n8n, Discord, or your own code: the deals as data, plus `text` and `content`
 * so a chat app that reads either shows a readable message. */
export function webhookPayload(digest: Digest, now = new Date()) {
  const text = emailText(digest);
  return {
    event: "quiet_deals.digest",
    test: Boolean(digest.test),
    generatedAt: now.toISOString(),
    workspace: digest.workspaceName,
    quietDays: digest.quietDays,
    count: digest.deals.length,
    deals: digest.deals.slice(0, 100).map((deal) => ({ ...deal, url: cardUrl(deal) })),
    text,
    content: text.slice(0, 1900),
  };
}

export type Subscription = typeof notificationSubscriptions.$inferSelect;

/** Sends one digest. Returns an error to show on the Integrations page, or null. */
export async function deliverDigest(sub: Subscription, to: { email: string; workspaceName: string; plan: string }, digest: Digest) {
  if (sub.channel !== "email" && to.plan !== "pro") return "Slack, Teams, and webhooks are on Pro. This digest is waiting until the book is on Pro again.";
  if (sub.channel === "email") {
    const sent = await sendSystemMail(to.email, headline(digest), emailText(digest));
    return sent === "failed" ? "The server could not send email. Ask the operator to set up SMTP." : null;
  }
  let target = "";
  try {
    target = open(sub.target);
  } catch {
    return "The saved address can no longer be read. Remove this digest and add it again.";
  }
  const payload = sub.channel === "slack" ? slackPayload(digest) : sub.channel === "teams" ? teamsPayload(digest) : webhookPayload(digest);
  const result = await postJson(target, payload);
  return result.ok ? null : result.error;
}

/** Check the address a user typed for a channel. Returns the sealed value and hint, or an error. */
export function checkTarget(channel: Channel, raw: string): { ok: true; target: string; hint: string } | { ok: false; error: string } {
  if (channel === "email") return { ok: true, target: "", hint: "" };
  const url = httpsUrl(raw);
  if (!url || raw.length > 2000) return { ok: false, error: "Paste the full https address." };
  if (channel === "slack" && url.hostname !== "hooks.slack.com") {
    return { ok: false, error: "A Slack address starts with https://hooks.slack.com/. Make one under Incoming Webhooks in your Slack app." };
  }
  return { ok: true, target: seal(url.toString()), hint: addressHint(url.toString()) };
}

type DueRow = { sub: Subscription; email: string; workspaceName: string; plan: string };

/** Runs every few minutes from lib/schedule.ts. */
export async function dispatchDigests(now = new Date()) {
  const rows: DueRow[] = await db
    .select({ sub: notificationSubscriptions, email: users.email, workspaceName: workspaces.name, plan: workspaces.plan })
    .from(notificationSubscriptions)
    .innerJoin(users, eq(users.id, notificationSubscriptions.userId))
    .innerJoin(workspaces, eq(workspaces.id, notificationSubscriptions.workspaceId));
  const cache = new Map<string, QuietDeal[]>();
  for (const row of rows) {
    const { sub } = row;
    const weekdays = row.plan === "pro" ? sub.weekdays : FREE_WEEKDAYS;
    if (!validTimeZone(sub.timeZone) || !isDue({ ...sub, weekdays }, now)) continue;
    const today = localParts(now, sub.timeZone).date;
    // Claim the day first, so a second tick (or a crash after sending) never sends it twice.
    const [claimed] = await db
      .update(notificationSubscriptions)
      .set({ lastSentOn: today, lastCheckedAt: now })
      .where(and(eq(notificationSubscriptions.id, sub.id), sql`${notificationSubscriptions.lastSentOn} is distinct from ${today}`))
      .returning({ id: notificationSubscriptions.id });
    if (!claimed) continue;

    const pro = row.plan === "pro";
    const quietFor = pro ? sub.quietDays : FREE_QUIET_DAYS;
    const key = `${sub.workspaceId}:${quietFor}`;
    let deals = cache.get(key);
    if (!deals) {
      deals = await quietDeals(sub.workspaceId, quietFor, now);
      cache.set(key, deals);
    }
    if (deals.length === 0) {
      await db.update(notificationSubscriptions).set({ lastError: null }).where(eq(notificationSubscriptions.id, sub.id));
      continue;
    }
    let error: string | null;
    try {
      error = await deliverDigest(sub, row, { workspaceName: row.workspaceName, quietDays: quietFor, deals });
    } catch (caught) {
      console.error("digest failed", caught instanceof Error ? caught.message : "unknown");
      error = "The digest could not be sent.";
    }
    await db.update(notificationSubscriptions).set({ lastError: error }).where(eq(notificationSubscriptions.id, sub.id));
  }
}
