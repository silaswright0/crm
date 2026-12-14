import { randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { calendarFeeds, cards, nextActions, organizations, people, users } from "@/lib/db/schema";
import { appUrl } from "@/lib/site";
import { tokenHash } from "@/lib/tokens";

// A private calendar link (iCalendar) of each user's open next steps, one all-day event per step on
// its due date. Google Calendar, Outlook, and Apple Calendar subscribe to it and refresh it on their
// own schedule (Google: every few hours). Anyone with the link can read it, so it can be replaced,
// which turns the old link off. Free.

export const FEED_LIMIT = 500;
const TOKEN = /^mlc_[0-9a-f]{40}$/;

export function feedUrl(token: string) {
  return `${appUrl()}/api/calendar/${token}.ics`;
}

/** Makes a new link for the user, replacing any old one. The token is returned once, never stored. */
export async function issueFeed(userId: string, workspaceId: string) {
  const token = `mlc_${randomBytes(20).toString("hex")}`;
  await db
    .insert(calendarFeeds)
    .values({ userId, workspaceId, tokenHash: tokenHash(token) })
    .onConflictDoUpdate({ target: calendarFeeds.userId, set: { tokenHash: tokenHash(token), createdAt: new Date() } });
  return token;
}

export async function removeFeed(userId: string) {
  await db.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId));
}

export async function feedFor(userId: string) {
  const [row] = await db.select({ createdAt: calendarFeeds.createdAt }).from(calendarFeeds).where(eq(calendarFeeds.userId, userId));
  return row ?? null;
}

/** RFC 5545 text: backslash, semicolon, comma, and line breaks are escaped. */
export function icsText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Lines longer than 75 octets continue on the next line after a space (RFC 5545 §3.1). */
export function foldLine(line: string) {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const length = Buffer.byteLength(char, "utf8");
    if (size + length > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += length;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const compactDate = (iso: string) => iso.replace(/-/g, "");

function nextDay(iso: string) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function stamp(date: Date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export type FeedEvent = { id: string; text: string; dueOn: string; about: string | null; href: string | null };

export function buildCalendar(name: string, events: FeedEvent[], now = new Date()) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MusterLog//Next steps//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const event of events) {
    const summary = event.about ? `${event.text} (${event.about})` : event.text;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${event.id}@musterlog`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${compactDate(event.dueOn)}`,
      `DTEND;VALUE=DATE:${compactDate(nextDay(event.dueOn))}`,
      `SUMMARY:${icsText(summary)}`,
      "TRANSP:TRANSPARENT",
    );
    if (event.href) lines.push(`URL:${event.href}`, `DESCRIPTION:${icsText(`Open in MusterLog: ${event.href}`)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/** The calendar for a feed token, or null when the token is not (or no longer) a feed. */
export async function calendarForToken(token: string, now = new Date()) {
  if (!TOKEN.test(token)) return null;
  const [feed] = await db
    .select({ workspaceId: calendarFeeds.workspaceId, userWorkspace: users.workspaceId })
    .from(calendarFeeds)
    .innerJoin(users, eq(users.id, calendarFeeds.userId))
    .where(eq(calendarFeeds.tokenHash, tokenHash(token)));
  if (!feed || feed.userWorkspace !== feed.workspaceId) return null;

  const rows = await db
    .select({
      id: nextActions.id,
      text: nextActions.text,
      dueOn: nextActions.dueOn,
      cardId: nextActions.cardId,
      cardTitle: cards.title,
      personId: nextActions.personId,
      personName: people.name,
      organizationId: nextActions.organizationId,
      organizationName: organizations.name,
    })
    .from(nextActions)
    .leftJoin(cards, eq(cards.id, nextActions.cardId))
    .leftJoin(people, eq(people.id, nextActions.personId))
    .leftJoin(organizations, eq(organizations.id, nextActions.organizationId))
    .where(and(eq(nextActions.workspaceId, feed.workspaceId), eq(nextActions.done, false)))
    .orderBy(asc(nextActions.dueOn))
    .limit(FEED_LIMIT);

  const base = appUrl();
  const events: FeedEvent[] = rows.map((row) => ({
    id: row.id,
    text: row.text,
    dueOn: String(row.dueOn).slice(0, 10),
    about: row.cardTitle ?? row.personName ?? row.organizationName ?? null,
    href: row.cardId
      ? `${base}/cards/${row.cardId}`
      : row.personId
        ? `${base}/people/${row.personId}`
        : row.organizationId
          ? `${base}/organizations/${row.organizationId}`
          : null,
  }));
  return buildCalendar("MusterLog next steps", events, now);
}
