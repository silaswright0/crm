// Mail as an assistant needs it: one contact's whole picture before writing, the letters still waiting
// on a reply, search, and a single letter in full. Everything is scoped to one workspace.
import { and, asc, desc, eq, gte, ilike, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, automations, cards, messages, nextActions, organizations, people, pipelines, scheduledSends, stages } from "@/lib/db/schema";
import { emailAddress } from "@/lib/format";
import { isRecordId } from "@/lib/ids";
import { mailDeliveryFor, syncMailbox } from "@/lib/mail";
import { contactNotes, daysBetween, hoursBetween, isAutomatedSender, messageIdOf, readableText, replySubject, snippet } from "@/lib/email-text";

export class ContextError extends Error {
  code: "missing" | "invalid";
  constructor(message: string, code: "missing" | "invalid" = "invalid") {
    super(message);
    this.code = code;
  }
}

const THREAD_DEFAULT = 10;
const THREAD_MAX = 30;
const SCAN_FOR_REPLIES = 600;

function clamp(value: unknown, fallback: number, max: number) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : fallback;
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(number)));
}

function addressesIn(value: string) {
  return (value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []).map((address) => address.toLowerCase());
}

/** Letters to or from one address (or filed under one person), newest first. */
function mentions(address: string | null, personId: string | null) {
  const clauses = [];
  if (personId) clauses.push(eq(messages.personId, personId));
  if (address) {
    clauses.push(sql`position(${address} in lower(${messages.fromAddress})) > 0`);
    clauses.push(sql`position(${address} in lower(${messages.toAddress})) > 0`);
  }
  return or(...clauses);
}

async function ownAddress(workspaceId: string) {
  const delivery = await mailDeliveryFor(workspaceId);
  return { delivery, own: emailAddress(delivery?.fromAddress) };
}

type Target = { personId?: unknown; email?: unknown; messageId?: unknown; limit?: unknown };

/** Everything worth knowing before writing to someone, in one call: who they are, their organization
 * and open cards, the recent conversation (new text only, quotes stripped), what is already scheduled
 * to go to them, whether they are waiting on a reply, and a ready reply address and subject. */
export async function getEmailContext(workspaceId: string, target: Target) {
  await syncMailbox(workspaceId);
  const { delivery, own } = await ownAddress(workspaceId);
  const limit = clamp(target.limit, THREAD_DEFAULT, THREAD_MAX);

  let personId: string | null = null;
  let address: string | null = null;
  let anchor: { id: string; subject: string } | null = null;

  if (typeof target.messageId === "string" && target.messageId) {
    if (!isRecordId(target.messageId)) throw new ContextError("That letter id is not valid.");
    const [letter] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, target.messageId), eq(messages.workspaceId, workspaceId)));
    if (!letter) throw new ContextError("That letter is not on this book.", "missing");
    const counterpart = (letter.direction === "in" ? addressesIn(letter.fromAddress) : addressesIn(letter.toAddress)).find((item) => item !== own);
    address = counterpart ?? null;
    personId = letter.personId;
    anchor = { id: letter.id, subject: letter.subject };
  }
  if (typeof target.personId === "string" && target.personId) {
    if (!isRecordId(target.personId)) throw new ContextError("That person id is not valid.");
    personId = target.personId;
  }
  if (typeof target.email === "string" && target.email) {
    const given = emailAddress(target.email);
    if (!given) throw new ContextError("That is not an email address.");
    address = given;
  }

  let person: typeof people.$inferSelect | null = null;
  if (personId) {
    [person] = await db.select().from(people).where(and(eq(people.id, personId), eq(people.workspaceId, workspaceId)));
    if (!person && !address) throw new ContextError("That person is not on this book.", "missing");
  }
  if (!person && address) {
    [person] = await db
      .select()
      .from(people)
      .where(and(eq(people.workspaceId, workspaceId), sql`lower(${people.email}) = ${address}`))
      .limit(1);
  }
  person ??= null;
  if (person) {
    personId = person.id;
    address ??= emailAddress(person.email);
  }
  if (!address && !personId) throw new ContextError("Give a personId, an email, or a messageId.");

  const domain = address?.split("@")[1] ?? null;
  const organization = person?.organizationId
    ? (await db.select().from(organizations).where(eq(organizations.id, person.organizationId)))[0] ?? null
    : domain
      ? (await db.select().from(organizations).where(and(eq(organizations.workspaceId, workspaceId), eq(organizations.domain, domain))).limit(1))[0] ?? null
      : null;

  const where = and(eq(messages.workspaceId, workspaceId), mentions(address, personId));
  const [recent, totals, openCards, actions, notes, scheduled] = await Promise.all([
    db.select().from(messages).where(where).orderBy(desc(messages.createdAt)).limit(limit),
    db
      .select({
        direction: messages.direction,
        count: sql<number>`count(*)::int`,
        first: sql<Date>`min(${messages.createdAt})`,
        last: sql<Date>`max(${messages.createdAt})`,
      })
      .from(messages)
      .where(where)
      .groupBy(messages.direction),
    person || organization
      ? db
          .select({ id: cards.id, title: cards.title, valueCents: cards.valueCents, stage: stages.name, stageKind: stages.kind, pipeline: pipelines.kind, updatedAt: cards.updatedAt })
          .from(cards)
          .innerJoin(stages, eq(cards.stageId, stages.id))
          .innerJoin(pipelines, eq(cards.pipelineId, pipelines.id))
          .where(
            and(
              eq(cards.workspaceId, workspaceId),
              person && organization
                ? or(eq(cards.personId, person.id), eq(cards.organizationId, organization.id))
                : person
                  ? eq(cards.personId, person.id)
                  : eq(cards.organizationId, organization!.id),
            ),
          )
          .orderBy(desc(cards.updatedAt))
      : Promise.resolve([]),
    person
      ? db
          .select({ id: nextActions.id, text: nextActions.text, dueOn: nextActions.dueOn })
          .from(nextActions)
          .where(and(eq(nextActions.workspaceId, workspaceId), eq(nextActions.personId, person.id), eq(nextActions.done, false)))
          .orderBy(asc(nextActions.dueOn))
          .limit(5)
      : Promise.resolve([]),
    person
      ? db
          .select({ id: activities.id, body: activities.body, createdAt: activities.createdAt })
          .from(activities)
          .where(and(eq(activities.workspaceId, workspaceId), eq(activities.personId, person.id), eq(activities.kind, "note")))
          .orderBy(desc(activities.createdAt))
          .limit(5)
      : Promise.resolve([]),
    address
      ? db
          .select({ id: scheduledSends.id, subject: scheduledSends.subject, dueAt: scheduledSends.dueAt, automation: automations.name })
          .from(scheduledSends)
          .leftJoin(automations, eq(scheduledSends.automationId, automations.id))
          .where(
            and(
              eq(scheduledSends.workspaceId, workspaceId),
              sql`lower(${scheduledSends.toAddress}) = ${address}`,
              isNull(scheduledSends.sentAt),
              isNull(scheduledSends.abandonedAt),
            ),
          )
          .orderBy(asc(scheduledSends.dueAt))
      : Promise.resolve([]),
  ]);

  const thread = [...recent].reverse().map((letter) => {
    const readable = readableText(letter.body, 1500);
    return {
      id: letter.id,
      direction: letter.direction,
      at: letter.createdAt,
      from: letter.fromAddress,
      to: letter.toAddress,
      subject: letter.subject,
      text: readable.text,
      truncated: readable.truncated,
      quotedHistoryRemoved: readable.quotedRemoved,
    };
  });
  const inbound = totals.find((row) => row.direction === "in");
  const outbound = totals.find((row) => row.direction === "out");
  const lastInboundAt = inbound?.last ? new Date(inbound.last) : null;
  const lastOutboundAt = outbound?.last ? new Date(outbound.last) : null;
  const lastIn = [...recent].find((letter) => letter.direction === "in") ?? null;
  const awaitingReply = Boolean(lastInboundAt && (!lastOutboundAt || lastInboundAt > lastOutboundAt));
  const lastContact = [lastInboundAt, lastOutboundAt].filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const replyTo = anchor && recent.find((letter) => letter.id === anchor.id)?.direction === "in" ? recent.find((letter) => letter.id === anchor.id)! : lastIn;
  const open = openCards.filter((card) => card.stageKind === "open");

  return {
    contact: {
      address,
      onBook: Boolean(person),
      automated: address ? isAutomatedSender(address) : false,
      person: person ? { id: person.id, name: person.name, email: person.email, phone: person.phone, title: person.title } : null,
      organization: organization
        ? { id: organization.id, name: organization.name, domain: organization.domain, industry: organization.industry, matchedBy: person?.organizationId ? "person" : "email domain" }
        : null,
    },
    insights: {
      awaitingReply,
      waitingHours: awaitingReply && lastInboundAt ? hoursBetween(lastInboundAt) : null,
      lastInboundAt,
      lastOutboundAt,
      daysSinceLastContact: lastContact ? daysBetween(lastContact) : null,
      firstContactAt: [inbound?.first, outbound?.first].filter(Boolean).map((value) => new Date(value as Date)).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
      lettersIn: inbound?.count ?? 0,
      lettersOut: outbound?.count ?? 0,
      notes: contactNotes({
        onBook: Boolean(person),
        automated: address ? isAutomatedSender(address) : false,
        lastInboundAt,
        lastOutboundAt,
        lastInboundAsks: Boolean(lastIn && readableText(lastIn.body, 4000).text.includes("?")),
        scheduled: scheduled.map((letter) => ({ subject: letter.subject, dueAt: letter.dueAt, automation: letter.automation })),
        canSend: Boolean(delivery),
        openCards: open.length,
        nextActionDue: actions[0]?.dueOn ?? null,
      }),
    },
    thread,
    threadShown: thread.length,
    threadTotal: (inbound?.count ?? 0) + (outbound?.count ?? 0),
    cards: openCards.map((card) => ({ id: card.id, title: card.title, stage: card.stage, stageKind: card.stageKind, pipeline: card.pipeline, valueCents: card.valueCents })),
    nextActions: actions,
    recentNotes: notes.map((note) => ({ id: note.id, at: note.createdAt, body: readableText(note.body, 600).text })),
    scheduledLetters: scheduled.map((letter) => ({ subject: letter.subject, dueAt: letter.dueAt, automation: letter.automation })),
    reply: {
      canSend: Boolean(delivery),
      from: delivery?.fromAddress ?? null,
      to: address,
      // A first contact has nothing to reply to, so no subject is suggested.
      subject: replyTo || anchor || thread.length ? replySubject(replyTo?.subject ?? anchor?.subject ?? thread[thread.length - 1]?.subject ?? "") : null,
      replyToId: replyTo?.id ?? null,
      threads: Boolean(replyTo && messageIdOf(replyTo.externalId)),
    },
  };
}

/** People (and strangers) whose latest letter is to the book and has no answer yet, longest wait first.
 * Automated senders are left out unless asked for. */
export async function lettersNeedingReply(workspaceId: string, input: { limit?: unknown; includeAutomated?: unknown; minHours?: unknown }) {
  await syncMailbox(workspaceId);
  const { own } = await ownAddress(workspaceId);
  const limit = clamp(input.limit, 20, 50);
  const minHours = typeof input.minHours === "number" && input.minHours > 0 ? input.minHours : 0;
  const includeAutomated = input.includeAutomated === true;

  const rows = await db
    .select({ letter: messages, personName: people.name, organizationName: organizations.name })
    .from(messages)
    .leftJoin(people, eq(messages.personId, people.id))
    .leftJoin(organizations, eq(people.organizationId, organizations.id))
    .where(eq(messages.workspaceId, workspaceId))
    .orderBy(desc(messages.createdAt))
    .limit(SCAN_FOR_REPLIES);

  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const side = row.letter.direction === "in" ? row.letter.fromAddress : row.letter.toAddress;
    for (const address of addressesIn(side)) {
      if (address === own || latest.has(address)) continue;
      latest.set(address, row);
    }
  }

  const now = new Date();
  const waiting = [...latest.entries()]
    .filter(([address, row]) => row.letter.direction === "in" && (includeAutomated || !isAutomatedSender(address)))
    .map(([address, row]) => ({
      address,
      messageId: row.letter.id,
      subject: row.letter.subject,
      snippet: snippet(row.letter.body),
      receivedAt: row.letter.createdAt,
      waitingHours: hoursBetween(row.letter.createdAt, now),
      asksQuestion: readableText(row.letter.body, 4000).text.includes("?"),
      onBook: Boolean(row.letter.personId),
      personId: row.letter.personId,
      personName: row.personName,
      organizationName: row.organizationName,
      automated: isAutomatedSender(address),
    }))
    .filter((item) => item.waitingHours >= minHours)
    .sort((a, b) => b.waitingHours - a.waitingHours);
  return { total: waiting.length, letters: waiting.slice(0, limit) };
}

export async function searchMail(workspaceId: string, input: { query?: unknown; personId?: unknown; box?: unknown; limit?: unknown }) {
  const query = typeof input.query === "string" ? input.query.trim() : "";
  if (query.length < 2) throw new ContextError("Search for at least two characters.");
  if (query.length > 200) throw new ContextError("Keep the search under 200 characters.");
  if (input.box !== undefined && input.box !== "in" && input.box !== "out") throw new ContextError("Box is in or out.");
  if (input.personId !== undefined && (typeof input.personId !== "string" || !isRecordId(input.personId))) throw new ContextError("That person id is not valid.");
  await syncMailbox(workspaceId);
  const limit = clamp(input.limit, 20, 50);
  const pattern = `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const rows = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.workspaceId, workspaceId),
        input.box ? eq(messages.direction, input.box as "in" | "out") : undefined,
        typeof input.personId === "string" ? eq(messages.personId, input.personId) : undefined,
        or(ilike(messages.subject, pattern), ilike(messages.body, pattern), ilike(messages.fromAddress, pattern), ilike(messages.toAddress, pattern)),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(limit);
  const lower = query.toLowerCase();
  return rows.map((letter) => {
    const at = letter.body.toLowerCase().indexOf(lower);
    const excerpt =
      at === -1 ? snippet(letter.body) : `${at > 80 ? "…" : ""}${letter.body.slice(Math.max(0, at - 80), at + lower.length + 80).replace(/\s+/g, " ").trim()}…`;
    return { id: letter.id, direction: letter.direction, at: letter.createdAt, from: letter.fromAddress, to: letter.toAddress, subject: letter.subject, excerpt, personId: letter.personId };
  });
}

export async function getLetter(workspaceId: string, id: unknown) {
  if (typeof id !== "string" || !isRecordId(id)) throw new ContextError("That letter id is not valid.");
  const [row] = await db
    .select({ letter: messages, personName: people.name })
    .from(messages)
    .leftJoin(people, eq(messages.personId, people.id))
    .where(and(eq(messages.id, id), eq(messages.workspaceId, workspaceId)));
  if (!row) throw new ContextError("That letter is not on this book.", "missing");
  const readable = readableText(row.letter.body, 20000);
  return {
    id: row.letter.id,
    direction: row.letter.direction,
    at: row.letter.createdAt,
    from: row.letter.fromAddress,
    to: row.letter.toAddress,
    subject: row.letter.subject,
    body: row.letter.body,
    newText: readable.text,
    quotedHistoryRemoved: readable.quotedRemoved,
    personId: row.letter.personId,
    personName: row.personName,
    delivered: row.letter.delivered,
    canThreadReply: Boolean(messageIdOf(row.letter.externalId)),
  };
}

// Listing ------------------------------------------------------------------------------------------

export const MAIL_DETAILS = ["subjects", "snippet", "readable", "full"] as const;
export type MailDetail = (typeof MAIL_DETAILS)[number];

/** Default and largest page per detail level. Sizes are picked so one page stays around 10-20k tokens:
 * a subject line is ~30-40 tokens, a snippet line ~80, a readable letter up to ~400, a full one up to ~5,000. */
export const MAIL_PAGE: Record<MailDetail, { fallback: number; max: number }> = {
  subjects: { fallback: 100, max: 500 },
  snippet: { fallback: 50, max: 200 },
  readable: { fallback: 20, max: 50 },
  full: { fallback: 10, max: 25 },
};

export type MailListInput = {
  box?: unknown;
  detail?: unknown;
  personId?: unknown;
  address?: unknown;
  subject?: unknown;
  since?: unknown;
  before?: unknown;
  limit?: unknown;
  offset?: unknown;
};

function dateFilter(value: unknown, name: string) {
  if (value === undefined || value === null || value === "") return null;
  const date = typeof value === "string" ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) throw new ContextError(`${name} is a date, like 2026-12-01 or 2026-12-01T09:00:00Z.`);
  return date;
}

function textFilter(value: unknown, name: string) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > 200) throw new ContextError(`${name} is text, up to 200 characters.`);
  return `%${value.trim().toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
}

/** "2026-12-07 14:02Z": short, sortable, and unambiguous. */
function stamp(date: Date) {
  return `${date.toISOString().slice(0, 16).replace("T", " ")}Z`;
}

function cell(value: string, max: number) {
  const flat = value.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Mail, filtered and paged, at the level of detail asked for. "subjects" is a compact index (one text
 * line per letter, no bodies) for scanning a lot of mail cheaply; "snippet" adds the first words;
 * "readable" adds the new text with quoted history stripped; "full" is the whole stored body. */
export async function listMail(workspaceId: string, input: MailListInput, fallbackDetail: MailDetail = "readable") {
  const detail = (input.detail ?? fallbackDetail) as MailDetail;
  if (!MAIL_DETAILS.includes(detail)) throw new ContextError("detail is subjects, snippet, readable, or full.");
  const box = input.box ?? "all";
  if (box !== "in" && box !== "out" && box !== "all") throw new ContextError("Box is in, out, or all.");
  if (input.personId !== undefined && input.personId !== null && (typeof input.personId !== "string" || !isRecordId(input.personId))) {
    throw new ContextError("That person id is not valid.");
  }
  const page = MAIL_PAGE[detail];
  const limit = clamp(input.limit, page.fallback, page.max);
  const offset = input.offset === undefined || input.offset === null || input.offset === "" ? 0 : Number(input.offset);
  if (!Number.isInteger(offset) || offset < 0) throw new ContextError("offset is a whole number.");
  const since = dateFilter(input.since, "since");
  const before = dateFilter(input.before, "before");
  const address = textFilter(input.address, "address");
  const subject = textFilter(input.subject, "subject");

  await syncMailbox(workspaceId);
  const where = and(
    eq(messages.workspaceId, workspaceId),
    box === "all" ? undefined : eq(messages.direction, box),
    // Sent shows only letters the mail server accepted, as the Mail page does.
    box === "out" ? eq(messages.delivered, true) : undefined,
    typeof input.personId === "string" ? eq(messages.personId, input.personId) : undefined,
    address ? or(ilike(messages.fromAddress, address), ilike(messages.toAddress, address)) : undefined,
    subject ? ilike(messages.subject, subject) : undefined,
    since ? gte(messages.createdAt, since) : undefined,
    before ? lt(messages.createdAt, before) : undefined,
  );

  const [[{ total }], rows] = await Promise.all([
    db.select({ total: sql<number>`count(*)::int` }).from(messages).where(where),
    db.select().from(messages).where(where).orderBy(desc(messages.createdAt), desc(messages.id)).limit(limit).offset(offset),
  ]);
  const paging = { detail, total, offset, returned: rows.length, nextOffset: offset + rows.length < total ? offset + rows.length : null };

  if (detail === "subjects") {
    return {
      ...paging,
      columns: "id | when (UTC) | in/out | with | subject",
      rows: rows.map((letter) =>
        [letter.id, stamp(letter.createdAt), letter.direction, cell(letter.direction === "in" ? letter.fromAddress : letter.toAddress, 80), cell(letter.subject, 120)].join(" | "),
      ),
    };
  }

  return {
    ...paging,
    letters: rows.map((letter) => {
      const base = {
        id: letter.id,
        direction: letter.direction,
        at: letter.createdAt,
        from: letter.fromAddress,
        to: letter.toAddress,
        subject: letter.subject,
        personId: letter.personId,
      };
      if (detail === "snippet") return { ...base, snippet: snippet(letter.body) };
      if (detail === "readable") {
        const readable = readableText(letter.body, 1500);
        return { ...base, text: readable.text, truncated: readable.truncated, quotedHistoryRemoved: readable.quotedRemoved };
      }
      return { ...base, body: letter.body };
    }),
  };
}
