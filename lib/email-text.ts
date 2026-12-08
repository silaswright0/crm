// Small, pure helpers that make stored letters easier for an assistant to read and answer: the new
// part of a reply without the quoted history, a reply subject, the Message-ID to thread a reply on,
// and whether a sender is a machine. No database here, so it is easy to test.

const QUOTE_HEADERS = [
  /^On .{4,200}wrote:\s*$/i, // Gmail, Apple Mail: "On Mon, 3 Jun 2026 at 10:02, Jane <j@x.ca> wrote:"
  /^Le .{4,200}a écrit\s*:\s*$/i,
  /^Am .{4,200}schrieb .{0,200}:\s*$/i,
  /^-{2,}\s*Original Message\s*-{2,}\s*$/i, // Outlook (older)
  /^-{2,}\s*Forwarded message\s*-{2,}\s*$/i,
  /^_{10,}\s*$/, // Outlook's rule above the quoted header
];

const SIGNATURE = [/^--\s*$/, /^Sent from my (iPhone|iPad|Android|phone|mobile)/i, /^Get Outlook for (iOS|Android)/i];

export type ReadableText = { text: string; truncated: boolean; quotedRemoved: boolean };

/** The part of a letter the sender actually wrote this time: quoted replies and the usual signature
 * lines go, whitespace is tidied, and long letters are cut to `max` characters. */
export function readableText(body: string, max = 1500): ReadableText {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  let quotedRemoved = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    if (SIGNATURE.some((pattern) => pattern.test(trimmed))) break;
    // Outlook quotes under "From: Jane <j@x.ca>" followed by Sent:/To:/Subject: lines.
    const isOutlookHeader =
      /^From:\s/i.test(trimmed) && lines.slice(index + 1, index + 5).some((next) => /^(Sent|Date|To|Subject):\s/i.test(next.trim()));
    if (QUOTE_HEADERS.some((pattern) => pattern.test(trimmed)) || isOutlookHeader) {
      quotedRemoved = true;
      break;
    }
    if (trimmed.startsWith(">")) {
      quotedRemoved = true;
      continue;
    }
    kept.push(line.trimEnd());
  }
  let text = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  // A letter that is only a quote (a bare forward) is better shown whole than as nothing.
  if (!text) text = body.trim();
  const truncated = text.length > max;
  if (truncated) text = `${text.slice(0, max - 1).trimEnd()}…`;
  return { text, truncated, quotedRemoved };
}

/** First line or so of a letter, for lists. */
export function snippet(body: string, max = 160) {
  return readableText(body, max).text.replace(/\s+/g, " ");
}

/** "Re: Spring order" for a reply, without piling up "Re: Re: Fwd:". */
export function replySubject(subject: string) {
  const base = subject.replace(/^\s*((re|fw|fwd|aw|sv|antw)\s*(\[\d+\])?\s*:\s*)+/i, "").trim();
  return `Re: ${base || "(no subject)"}`;
}

/** The Message-ID a synced letter carried, from its stored id ("INBOX:<abc@mail.example>"). */
export function messageIdOf(externalId: string | null | undefined) {
  const found = externalId?.match(/<[^<>\s]+@[^<>\s]+>/)?.[0];
  return found ?? null;
}

const AUTOMATED_LOCAL = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?|notify|alerts?|newsletter|news|info-noreply|automated|system)([+._-]|$)/i;

/** Addresses no person reads: no-reply senders, bounces, notification robots. */
export function isAutomatedSender(address: string) {
  const local = address.trim().toLowerCase().split("@")[0] ?? "";
  return AUTOMATED_LOCAL.test(local);
}

/** Whole days between two moments, rounded down; never negative. */
export function daysBetween(from: Date, to = new Date()) {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

/** Whole hours between two moments, rounded down; never negative. */
export function hoursBetween(from: Date, to = new Date()) {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 3_600_000));
}

export type ContactFacts = {
  onBook: boolean;
  automated: boolean;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  lastInboundAsks: boolean;
  scheduled: { subject: string; dueAt: Date; automation: string | null }[];
  canSend: boolean;
  openCards: number;
  nextActionDue: string | null;
  now?: Date;
};

/** Plain-language cautions and cues for an assistant about to write to someone. */
export function contactNotes(facts: ContactFacts) {
  const now = facts.now ?? new Date();
  const notes: string[] = [];
  if (facts.automated) notes.push("This address looks automated (no-reply or notifications). A reply will probably not be read.");
  if (!facts.onBook) notes.push("This address is not on the book. Consider create_person before writing, so the letter is filed under them.");
  if (!facts.canSend) notes.push("This book cannot send mail yet: a mailbox has to be set up on the Mail page first.");
  const awaiting = facts.lastInboundAt && (!facts.lastOutboundAt || facts.lastInboundAt > facts.lastOutboundAt);
  if (awaiting && facts.lastInboundAt) {
    const hours = hoursBetween(facts.lastInboundAt, now);
    notes.push(
      `They wrote last and are waiting on a reply (${hours < 48 ? `${hours} hours` : `${daysBetween(facts.lastInboundAt, now)} days`})${facts.lastInboundAsks ? ", and their letter asks a question" : ""}.`,
    );
  }
  if (facts.lastOutboundAt && hoursBetween(facts.lastOutboundAt, now) < 24 && !awaiting) {
    notes.push(`The book already wrote to them ${hoursBetween(facts.lastOutboundAt, now)} hours ago and has not heard back. Another letter now may be too soon.`);
  }
  for (const letter of facts.scheduled) {
    const hours = Math.max(0, Math.round((letter.dueAt.getTime() - now.getTime()) / 3_600_000));
    notes.push(
      `An automation${letter.automation ? ` (${letter.automation})` : ""} will send "${letter.subject}" in about ${hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`}. Avoid repeating it.`,
    );
  }
  if (facts.nextActionDue) notes.push(`There is an open next action due ${facts.nextActionDue}.`);
  if (!facts.lastInboundAt && !facts.lastOutboundAt) notes.push("No letters with this address are on the book yet: this would be a first contact.");
  return notes;
}
