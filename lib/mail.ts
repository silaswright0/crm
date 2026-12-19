import nodemailer from "nodemailer";
import { isStaging } from "@/lib/runtime";
import { ImapFlow, type MessageEnvelopeObject, type MessageStructureObject } from "imapflow";
import { simpleParser } from "mailparser";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { mailAccounts, messages, people, type LetterAttachment } from "@/lib/db/schema";
import { emailAddress } from "@/lib/format";
import { googleMailboxToken } from "@/lib/google-mail";
import { IMAP_PORT, mailPortAllowed, pinMailHost } from "@/lib/mail-host";
import { microsoftMailboxToken } from "@/lib/microsoft-mail";
import { isPro } from "@/lib/plan";
import { isSealed, open, seal } from "@/lib/secret-box";

export type MailDelivery = {
  host: string;
  port: number;
  username: string | null;
  password: string;
  fromAddress: string;
  refreshToken: string | null;
  /** google: a book's Google sign-in. microsoft: Outlook through Graph. book: a host the book saved. server: this server's SMTP_* settings. */
  source: "google" | "microsoft" | "book" | "server";
};

/** In production the server's own SMTP account is only lent to books when SMTP_SHARED=1. */
function serverSmtpShared() {
  return process.env.NODE_ENV !== "production" || process.env.SMTP_SHARED === "1";
}

export async function mailDeliveryFor(workspaceId: string): Promise<MailDelivery | null> {
  const [row] = await db.select().from(mailAccounts).where(eq(mailAccounts.workspaceId, workspaceId));
  if (row && (!isSealed(row.password) || !isSealed(row.googleRefreshToken) || !isSealed(row.microsoftRefreshToken))) {
    await db
      .update(mailAccounts)
      .set({
        password: isSealed(row.password) ? row.password : seal(row.password),
        googleRefreshToken: !row.googleRefreshToken || isSealed(row.googleRefreshToken) ? row.googleRefreshToken : seal(row.googleRefreshToken),
        microsoftRefreshToken:
          !row.microsoftRefreshToken || isSealed(row.microsoftRefreshToken) ? row.microsoftRefreshToken : seal(row.microsoftRefreshToken),
      })
      .where(eq(mailAccounts.workspaceId, workspaceId));
  }
  const password = readSecret(row?.password);
  const refreshToken = row?.googleRefreshToken ? readSecret(row.googleRefreshToken) : "";
  const microsoftToken = row?.microsoftRefreshToken ? readSecret(row.microsoftRefreshToken) : "";
  if (row?.microsoftRefreshToken && row.microsoftEmail && microsoftToken) {
    return {
      host: "outlook.office365.com",
      port: 587,
      username: row.microsoftEmail,
      password,
      fromAddress: row.fromAddress || row.microsoftEmail,
      refreshToken: microsoftToken,
      source: "microsoft",
    };
  }
  if (row?.googleRefreshToken && row.googleEmail && refreshToken) {
    return {
      host: "smtp.gmail.com",
      port: 587,
      username: row.googleEmail,
      password,
      fromAddress: row.fromAddress || row.googleEmail,
      refreshToken,
      source: "google",
    };
  }

  if (row?.host && row.fromAddress) {
    return {
      host: row.host,
      port: row.port,
      username: row.username,
      password,
      fromAddress: row.fromAddress,
      refreshToken: null,
      source: "book",
    };
  }

  if (!serverSmtpShared()) return null;
  const host = process.env.SMTP_HOST?.trim();
  const fromAddress = process.env.MAIL_FROM?.trim();
  if (!host || !fromAddress) return null;
  return {
    host,
    port: Number(process.env.SMTP_PORT || 587),
    username: process.env.SMTP_USER?.trim() || null,
    password: process.env.SMTP_PASS ?? "",
    fromAddress,
    refreshToken: null,
    source: "server",
  };
}

function readSecret(stored: string | null | undefined) {
  try {
    return open(stored);
  } catch (error) {
    console.error("mailbox secret unreadable", error instanceof Error ? error.message : "unknown");
    return "";
  }
}

export const mailProblems = {
  "second-factor": {
    label: "App password needed",
    text: "This account uses two-step verification, so it will not accept its normal password from another app. Create an app password in your mail provider's security settings and enter it here instead.",
  },
  "basic-auth-off": {
    label: "Passwords not accepted",
    text: "This provider no longer lets other apps sign in with a password. Outlook and Microsoft 365 use the Microsoft sign-in on this page.",
  },
  microsoft: {
    label: "Microsoft sign-in expired",
    text: "Microsoft stopped accepting this book's sign-in. In Config, disconnect Outlook and sign in again.",
  },
  "microsoft-scope": {
    label: "Mailbox access missing",
    text: "Microsoft did not allow this book to open the mailbox. In Config, disconnect Outlook and sign in again, and accept mail access.",
  },
  google: {
    label: "Google sign-in expired",
    text: "Google stopped accepting this book's sign-in. In Config, disconnect Google and connect the mailbox with an app password.",
  },
  "google-scope": {
    label: "Mailbox access missing",
    text: "Google did not allow this book to open the mailbox. In Config, disconnect Google and connect the mailbox with an app password.",
  },
  password: {
    label: "Password rejected",
    text: "The username or password was not accepted. If the account uses two-step verification, use an app password from your mail provider, not your normal password. The username is usually your full email address.",
  },
  "imap-off": {
    label: "IMAP is off",
    text: "Turn on IMAP for this account, then open Inbox again.",
  },
  browser: {
    label: "Browser sign-in",
    text: "Google wants a sign-in in the browser before this mailbox can be opened.",
  },
  reach: {
    label: "Host unreachable",
    text: "The mailbox host could not be reached.",
  },
  login: {
    label: "Sign-in missing",
    text: "Save a mailbox username and password to read older letters.",
  },
  send: {
    label: "Letter refused",
    text: "The host refused the letter.",
  },
  "host-port": {
    label: "Port not allowed",
    text: "Use a mail submission port: 587 (most providers), 465, or 2525.",
  },
  plan: {
    label: "Pro plan",
    text: "Mail sends and reads on the Pro plan. Upgrade in Settings.",
  },
  "host-blocked": {
    label: "Host not allowed",
    text: "That host points at a private or local network address. Use your mail provider's public SMTP host.",
  },
} as const;

export type MailProblem = keyof typeof mailProblems;

export function isMailProblem(value: string): value is MailProblem {
  return Object.prototype.hasOwnProperty.call(mailProblems, value);
}

export function classifyMailError(error: unknown): MailProblem | "read" {
  const response =
    error && typeof error === "object" && "response" in error && typeof error.response === "string" ? error.response : "";
  const code = error && typeof error === "object" && "code" in error && (typeof error.code === "string" || typeof error.code === "number") ? String(error.code) : "";
  const message = error instanceof Error ? error.message : "";
  const blob = `${response}\n${message}\n${code}`;
  if (/invalid_grant|token has been expired or revoked/i.test(blob)) return "google";
  if (/application-specific password|invalidsecondfactor|5\.7\.9/i.test(blob)) return "second-factor";
  if (/basic auth(entication)? is disabled|smtpclientauthentication is disabled|5\.7\.139/i.test(blob)) return "basic-auth-off";
  if (/imap (access )?is disabled|enable imap|imap is not enabled/i.test(blob)) return "imap-off";
  if (/web login required|log in via your web browser|log in with your web browser/i.test(blob)) return "browser";
  const authenticationFailed =
    error && typeof error === "object" && "authenticationFailed" in error && error.authenticationFailed === true;
  if (authenticationFailed || code === "EAUTH" || /invalid credentials|username and password not accepted|authentication failed|\b535\b/i.test(blob)) {
    return "password";
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ESOCKET|EDNS|ECONNRESET|certificate|greeting timeout|connect timeout|timed out/i.test(blob)) {
    return "reach";
  }
  return "read";
}

export async function deliverMail(
  workspaceId: string,
  input: {
    to: string;
    subject: string;
    text: string;
    inReplyTo?: string | null;
    /** A formatted copy of the letter (Markdown from the Mail page); the text stays the plain part. */
    html?: string | null;
    /** Files sent with it. A file with a cid is shown inline where the HTML refers to it. */
    attachments?: { filename: string; content: Buffer; contentType: string; cid?: string }[];
  },
): Promise<{ ok: true } | { ok: false; problem: MailProblem }> {
  // Last check before anything leaves: every path that sends (forms, MCP, the scheduler) ends here.
  if (!(await isPro(workspaceId))) return { ok: false, problem: "plan" };
  const account = await mailDeliveryFor(workspaceId);
  if (!account) return { ok: false, problem: "login" };
  if (isStaging()) {
    console.log(`[staging, letter not sent] to=${input.to} subject=${input.subject}`);
    return { ok: true };
  }
  if (account.source === "microsoft") return deliverMicrosoft(workspaceId, account, input);

  const ready = await mailTransport(account);
  if (!ready.ok) return ready;
  const transporter = ready.transport;

  try {
    await transporter.sendMail({
      from: account.fromAddress,
      to: input.to,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      // A reply carries the original's Message-ID so mail apps file it in the same conversation.
      ...(input.inReplyTo ? { inReplyTo: input.inReplyTo, references: input.inReplyTo } : {}),
    });
    return { ok: true };
  } catch (error) {
    const problem = classifyMailError(error);
    console.error("letter refused", problem);
    return { ok: false, problem: problem === "read" ? "send" : problem };
  }
}

const RECENT = 80;
const NEW_PER_FOLDER = 40;
const SYNC_FRESH_MS = 60_000;

/** `added`: letters stored by this sync (0 when a recent sync was reused). */
type SyncResult = { ok: true; added?: number } | { ok: false; problem: MailProblem | "read" };

const syncedAt = new Map<string, number>();
const syncing = new Map<string, Promise<SyncResult>>();

export function shownMailProblem(problem: MailProblem | "read") {
  if (problem === "read") return null;
  return mailProblems[problem];
}

export function syncMailbox(workspaceId: string): Promise<SyncResult> {
  const at = syncedAt.get(workspaceId) ?? 0;
  if (Date.now() - at < SYNC_FRESH_MS) return Promise.resolve({ ok: true, added: 0 });
  const current = syncing.get(workspaceId);
  if (current) return current;
  const run = syncMailboxNow(workspaceId)
    .then((result) => {
      if (result.ok) syncedAt.set(workspaceId, Date.now());
      return result;
    })
    .finally(() => {
      syncing.delete(workspaceId);
    });
  syncing.set(workspaceId, run);
  return run;
}

async function syncMailboxNow(workspaceId: string): Promise<SyncResult> {
  try {
    if (!(await isPro(workspaceId))) return { ok: false, problem: "plan" };
    const account = await mailDeliveryFor(workspaceId);
    if (!account) return { ok: true };
    if (!account.refreshToken && (!account.username || !account.password)) {
      return { ok: false, problem: "login" };
    }
    if (account.source === "microsoft") return syncMicrosoft(workspaceId, account);

    const client = await connectImap(account);
    if (!client.ok) return client;

    try {
      const boxes = await client.client.list();
      const inbox = boxes.find((box) => box.specialUse === "\\Inbox")?.path ?? "INBOX";
      const sent =
        boxes.find((box) => box.specialUse === "\\Sent")?.path ??
        boxes.find((box) => /(^|[/.])sent$/i.test(box.path) && !/draft/i.test(box.path))?.path ??
        null;
      const known = await knownExternalIds(workspaceId);
      const peopleByEmail = await peopleInBook(workspaceId);
      let added = await pullFolder(client.client, inbox, "in", workspaceId, account.fromAddress, known, peopleByEmail);
      if (sent) {
        added += await pullFolder(client.client, sent, "out", workspaceId, account.fromAddress, known, peopleByEmail);
      }
      return { ok: true, added };
    } finally {
      try {
        await client.client.logout();
      } catch {
        /* The mailbox already closed. */
      }
    }
  } catch (error) {
    const problem = classifyMailError(error);
    console.error("mailbox sync failed", problem);
    return { ok: false, problem };
  }
}

/** Graph, not SMTP. Many Microsoft 365 tenants turn IMAP off, and a password is no longer accepted. */
async function deliverMicrosoft(
  workspaceId: string,
  account: MailDelivery,
  input: {
    to: string;
    subject: string;
    text: string;
    inReplyTo?: string | null;
    html?: string | null;
    attachments?: { filename: string; content: Buffer; contentType: string; cid?: string }[];
  },
) {
  const granted = await microsoftAccess(workspaceId, account);
  if (!granted.ok) return granted;
  try {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const built = await transport.sendMail({
      from: account.fromAddress,
      to: input.to,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      ...(input.inReplyTo ? { inReplyTo: input.inReplyTo, references: input.inReplyTo } : {}),
    });
    transport.close();
    const mime = Buffer.isBuffer(built.message) ? built.message : Buffer.from(String(built.message ?? ""));
    if (mime.length < 1 || mime.length > 3_500_000) return { ok: false as const, problem: "send" as const };
    const response = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
      method: "POST",
      headers: { authorization: `Bearer ${granted.accessToken}`, "content-type": "text/plain" },
      body: mime.toString("base64"),
    });
    if (!response.ok) throw await graphError(response);
    return { ok: true as const };
  } catch (error) {
    const problem = outlookProblem(error, "send");
    console.error("letter refused", problem);
    return { ok: false as const, problem: problem === "read" ? "send" : problem };
  }
}

async function syncMicrosoft(workspaceId: string, account: MailDelivery): Promise<SyncResult> {
  const granted = await microsoftAccess(workspaceId, account);
  if (!granted.ok) return granted;
  try {
    const known = await knownExternalIds(workspaceId);
    const peopleByEmail = await peopleInBook(workspaceId);
    let added = await pullGraphFolder(granted.accessToken, "inbox", "in", workspaceId, account.fromAddress, known, peopleByEmail);
    added += await pullGraphFolder(granted.accessToken, "sentitems", "out", workspaceId, account.fromAddress, known, peopleByEmail);
    return { ok: true, added };
  } catch (error) {
    const problem = outlookProblem(error, "read");
    console.error("mailbox sync failed", problem);
    return { ok: false, problem };
  }
}

async function microsoftAccess(workspaceId: string, account: MailDelivery) {
  if (!account.refreshToken) return { ok: false as const, problem: "microsoft" as const };
  const granted = await microsoftMailboxToken(account.refreshToken);
  if (!granted.ok) return granted;
  if (granted.refreshToken !== account.refreshToken) {
    await db
      .update(mailAccounts)
      .set({ microsoftRefreshToken: seal(granted.refreshToken), updatedAt: new Date() })
      .where(eq(mailAccounts.workspaceId, workspaceId));
  }
  return { ok: true as const, accessToken: granted.accessToken };
}

async function pullGraphFolder(
  accessToken: string,
  folder: "inbox" | "sentitems",
  direction: "in" | "out",
  workspaceId: string,
  ours: string,
  known: Set<string>,
  peopleByEmail: Map<string, string>,
) {
  const url = new URL(`https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages`);
  url.searchParams.set("$top", String(RECENT));
  url.searchParams.set("$select", "id,internetMessageId");
  url.searchParams.set("$orderby", direction === "out" ? "sentDateTime desc" : "receivedDateTime desc");
  const response = await fetch(url, { headers: { authorization: `Bearer ${accessToken}` } });
  if (response.status === 404) return 0;
  if (!response.ok) throw await graphError(response);
  const json = (await response.json()) as { value?: { id?: unknown; internetMessageId?: unknown }[] };
  const items = Array.isArray(json.value) ? json.value : [];
  let stored = 0;
  for (const item of items) {
    if (stored >= NEW_PER_FOLDER) break;
    if (typeof item.id !== "string") continue;
    const externalId = graphExternalId(item.internetMessageId, item.id);
    if (known.has(externalId)) continue;
    const mime = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(item.id)}/$value`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!mime.ok) continue;
    const source = Buffer.from(await mime.arrayBuffer()).subarray(0, 1_000_000);
    const saved = await storeLetter({
      workspaceId,
      direction,
      ours,
      externalId,
      envelope: undefined,
      internalDate: undefined,
      source,
      peopleByEmail,
    });
    if (saved) {
      known.add(externalId);
      stored += 1;
    }
  }
  return stored;
}

function graphExternalId(internetMessageId: unknown, id: string) {
  if (typeof internetMessageId === "string" && internetMessageId.trim()) {
    const value = internetMessageId.trim();
    const token = value.includes("<") ? value : value.includes("@") ? `<${value}>` : value;
    return `ms:${token}`;
  }
  return `ms:${id}`;
}

async function graphError(response: Response) {
  const body = (await response.text()).slice(0, 500);
  return Object.assign(new Error(body || `Microsoft Graph ${response.status}`), { status: response.status, response: body });
}

/** Microsoft's token and Graph errors, named for Outlook rather than the Google sign-in path. */
export function outlookProblem(error: unknown, fallback: MailProblem | "read"): MailProblem | "read" {
  const response =
    error && typeof error === "object" && "response" in error && typeof error.response === "string" ? error.response : "";
  const status = error && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : 0;
  const message = error instanceof Error ? error.message : "";
  const blob = `${response}\n${message}`;
  if (/invalid_grant|AADSTS70008|AADSTS50173|AADSTS700082|token has been expired or revoked/i.test(blob)) return "microsoft";
  if (status === 403 || /ErrorAccessDenied|Authorization_RequestDenied|ErrorInsufficientPermissions|AADSTS65001/i.test(blob)) {
    return "microsoft-scope";
  }
  const classified = classifyMailError(error);
  if (classified === "google" || classified === "google-scope" || classified === "password" || classified === "second-factor" || classified === "basic-auth-off") {
    return "microsoft";
  }
  return classified === "read" ? fallback : classified;
}

function imapHosts(host: string) {
  const hosts = host.toLowerCase().startsWith("smtp.") ? [`imap.${host.slice(5)}`, host] : [host];
  return [...new Set(hosts)];
}

async function mailTransport(account: MailDelivery) {
  if (account.refreshToken) {
    const granted = await googleMailboxToken(account.refreshToken);
    if (!granted.ok) return granted;
    return {
      ok: true as const,
      transport: nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 587,
        secure: false,
        requireTLS: true,
        auth: {
          type: "OAuth2",
          user: account.username ?? "",
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          refreshToken: account.refreshToken,
          accessToken: granted.accessToken,
        },
      }),
    };
  }

  let host = account.host;
  let servername: string | undefined;
  if (account.source === "book") {
    if (!mailPortAllowed(account.port)) return { ok: false as const, problem: "host-port" as const };
    const pinned = await pinMailHost(account.host);
    if (!pinned.ok) return { ok: false as const, problem: pinned.reason === "private" ? ("host-blocked" as const) : ("reach" as const) };
    host = pinned.address;
    servername = pinned.servername;
  }

  const secure = account.port === 465;
  return {
    ok: true as const,
    transport: nodemailer.createTransport({
      host,
      servername,
      port: account.port,
      secure,
      // Without this, a server (or anyone in the path) that leaves out STARTTLS gets the password in the clear.
      requireTLS: !secure && !(account.source === "server" && process.env.SMTP_REQUIRE_TLS === "0"),
      auth: account.username ? { user: account.username, pass: account.password } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    }),
  };
}

/** Sign in to a mail host the way sending will, without sending anything, so a bad password, a
 * two-step account without an app password, or an unreachable host is caught when the settings
 * are saved instead of when the first letter fails. */
export async function verifyMailLogin(input: {
  host: string;
  port: number;
  username: string | null;
  password: string;
}): Promise<{ ok: true } | { ok: false; problem: MailProblem }> {
  const ready = await mailTransport({
    host: input.host,
    port: input.port,
    username: input.username,
    password: input.password,
    fromAddress: "",
    refreshToken: null,
    source: "book",
  });
  if (!ready.ok) return ready;
  try {
    await ready.transport.verify();
    return { ok: true };
  } catch (error) {
    const problem = classifyMailError(error);
    return { ok: false, problem: problem === "read" ? "send" : problem };
  } finally {
    ready.transport.close();
  }
}

async function connectImap(account: MailDelivery) {
  if (account.refreshToken) return connectImapToken(account);
  let last: unknown;
  for (const name of imapHosts(account.host)) {
    let host = name;
    let servername: string | undefined;
    if (account.source === "book") {
      const pinned = await pinMailHost(name);
      if (!pinned.ok) {
        last = pinned.reason === "private" ? { code: "host-blocked" } : { code: "ENOTFOUND" };
        continue;
      }
      host = pinned.address;
      servername = pinned.servername;
    }
    const client = new ImapFlow({
      host,
      servername,
      port: IMAP_PORT,
      secure: true,
      auth: { user: account.username ?? "", pass: account.password },
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
    try {
      await client.connect();
      return { ok: true as const, client };
    } catch (error) {
      last = error;
      try {
        await client.logout();
      } catch {
        /* The attempt never opened. */
      }
      if (error && typeof error === "object" && "authenticationFailed" in error && error.authenticationFailed === true) break;
    }
  }
  const problem: MailProblem | "read" =
    last && typeof last === "object" && "code" in last && last.code === "host-blocked" ? "host-blocked" : classifyMailError(last);
  console.error("mailbox sync failed", problem);
  return { ok: false as const, problem };
}

async function connectImapToken(account: MailDelivery) {
  const granted = account.refreshToken ? await googleMailboxToken(account.refreshToken) : null;
  if (!granted?.ok || !account.username) return { ok: false as const, problem: granted && !granted.ok ? granted.problem : "google" };
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: account.username, accessToken: granted.accessToken },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  try {
    await client.connect();
    return { ok: true as const, client };
  } catch (error) {
    try {
      await client.logout();
    } catch {
      /* The attempt never opened. */
    }
    const classified = classifyMailError(error);
    const problem = classified === "password" || classified === "second-factor" ? "google-scope" : classified;
    console.error("mailbox sync failed", problem);
    return { ok: false as const, problem };
  }
}

async function knownExternalIds(workspaceId: string) {
  const rows = await db
    .select({ externalId: messages.externalId })
    .from(messages)
    .where(eq(messages.workspaceId, workspaceId));
  return new Set(rows.flatMap((row) => (row.externalId ? [row.externalId] : [])));
}

async function peopleInBook(workspaceId: string) {
  const rows = await db
    .select({ id: people.id, email: people.email })
    .from(people)
    .where(eq(people.workspaceId, workspaceId));
  const byEmail = new Map<string, string>();
  for (const person of rows) {
    const address = emailAddress(person.email);
    if (address) byEmail.set(address, person.id);
  }
  return byEmail;
}

async function pullFolder(
  client: ImapFlow,
  path: string,
  direction: "in" | "out",
  workspaceId: string,
  ours: string,
  known: Set<string>,
  peopleByEmail: Map<string, string>,
) {
  let lock: { release: () => void } | null = null;
  let stored = 0;
  try {
    lock = await client.getMailboxLock(path);
  } catch (error) {
    console.error("mailbox folder skipped", error instanceof Error ? error.message : "unknown");
    return stored;
  }

  try {
    const box = client.mailbox;
    if (!box || box.exists < 1) return stored;
    const start = Math.max(1, box.exists - (RECENT - 1));
    const listed = await client.fetchAll(`${start}:*`, { uid: true, envelope: true, internalDate: true });
    for (const item of [...listed].reverse()) {
      if (stored >= NEW_PER_FOLDER) break;
      const envelope = item.envelope;
      const externalId = `${path}:${envelope?.messageId || item.uid}`;
      if (known.has(externalId)) continue;
      const full = await client.fetchOne(
        String(item.uid),
        { uid: true, source: { maxLength: 1_000_000 }, envelope: true, internalDate: true, bodyStructure: true },
        { uid: true },
      );
      const saved = await storeLetter({
        workspaceId,
        direction,
        ours,
        externalId,
        envelope: full && full.envelope ? full.envelope : envelope,
        internalDate: full && full.internalDate ? full.internalDate : item.internalDate,
        source: full && full.source ? full.source : null,
        attachments: attachmentsOf(full ? full.bodyStructure : undefined),
        peopleByEmail,
      });
      if (saved) {
        known.add(externalId);
        stored += 1;
      }
    }
  } finally {
    lock.release();
  }
  return stored;
}

/** The files a letter carries, from the server's outline of it: parts sent as attachments, or
 * inline parts with a file name (images in the text). Read from the outline rather than the content
 * because the content is cut off at 1 MB. */
export function attachmentsOf(structure: MessageStructureObject | undefined): LetterAttachment[] {
  const found: LetterAttachment[] = [];
  const walk = (part: MessageStructureObject | undefined) => {
    if (!part || found.length >= 20) return;
    if (part.childNodes?.length) {
      part.childNodes.forEach(walk);
      return;
    }
    const name = part.dispositionParameters?.filename || part.parameters?.name || "";
    const attached = part.disposition === "attachment" || (Boolean(name) && !/^text\//i.test(part.type || ""));
    if (!attached) return;
    found.push({ name: (name || "attachment").slice(0, 200), size: Math.max(0, Number(part.size) || 0), type: (part.type || "application/octet-stream").toLowerCase().slice(0, 100) });
  };
  walk(structure);
  return found;
}

async function storeLetter(input: {
  workspaceId: string;
  direction: "in" | "out";
  ours: string;
  externalId: string;
  envelope: MessageEnvelopeObject | undefined;
  internalDate: Date | string | undefined;
  source: Buffer | null;
  attachments?: LetterAttachment[];
  peopleByEmail: Map<string, string>;
}) {
  let fromAddress = addressesOf(input.envelope?.from);
  let toAddress = [addressesOf(input.envelope?.to), addressesOf(input.envelope?.cc)].filter(Boolean).join(", ");
  let subject = (input.envelope?.subject || "(no subject)").slice(0, 500);
  let body = "";
  let when = messageDate(input.envelope?.date, input.internalDate);
  let attachments = input.attachments ?? [];

  if (input.source) {
    try {
      const parsed = await simpleParser(input.source);
      fromAddress = headerText(parsed.from) || fromAddress;
      toAddress = [headerText(parsed.to), headerText(parsed.cc)].filter(Boolean).join(", ") || toAddress;
      subject = (parsed.subject || subject).slice(0, 500);
      body = (parsed.text || "").replace(/\u0000/g, "").slice(0, 20000);
      if (parsed.date) when = messageDate(parsed.date, when);
      if (!input.attachments) {
        attachments = parsed.attachments
          .filter((part) => part.contentDisposition === "attachment" || (Boolean(part.filename) && part.contentDisposition !== "inline"))
          .slice(0, 20)
          .map((part) => ({
            name: (part.filename || "attachment").slice(0, 200),
            size: Math.max(0, part.size || part.content?.length || 0),
            type: (part.contentType || "application/octet-stream").split(";")[0].toLowerCase().slice(0, 100),
          }));
      }
    } catch (error) {
      console.error("letter parse skipped", error instanceof Error ? error.message : "unknown");
    }
  }

  if (!fromAddress) fromAddress = input.direction === "out" ? input.ours : "(unknown)";
  if (!toAddress) toAddress = input.direction === "in" ? input.ours : "(unknown)";

  const personId = personForLetter(fromAddress, toAddress, input.ours, input.peopleByEmail);
  const linked = await linkExistingLetter(input.workspaceId, input.direction, input.externalId, toAddress, subject, when, personId);
  if (linked) return true;

  await db
    .insert(messages)
    .values({
      workspaceId: input.workspaceId,
      direction: input.direction,
      fromAddress,
      toAddress,
      subject,
      body,
      personId,
      delivered: input.direction === "out",
      externalId: input.externalId,
      createdAt: when,
      attachments,
    })
    .onConflictDoNothing({ target: [messages.workspaceId, messages.externalId] });
  return true;
}

async function linkExistingLetter(
  workspaceId: string,
  direction: "in" | "out",
  externalId: string,
  toAddress: string,
  subject: string,
  when: Date,
  personId: string | null,
) {
  if (direction !== "out") return false;
  const toEmail = emailsIn(toAddress)[0];
  if (!toEmail) return false;
  const [existing] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.workspaceId, workspaceId),
        eq(messages.direction, "out"),
        eq(messages.subject, subject),
        isNull(messages.externalId),
        sql`position(${toEmail} in lower(${messages.toAddress})) > 0`,
        sql`abs(extract(epoch from (${messages.createdAt} - ${when}::timestamptz))) < 600`,
      ),
    )
    .limit(1);
  if (!existing) return false;
  await db
    .update(messages)
    .set({ externalId, delivered: true, ...(personId ? { personId } : {}) })
    .where(eq(messages.id, existing.id));
  return true;
}

function personForLetter(fromAddress: string, toAddress: string, ours: string, peopleByEmail: Map<string, string>) {
  const own = emailAddress(ours);
  const candidates = [...emailsIn(fromAddress), ...emailsIn(toAddress)].filter((address) => address !== own);
  for (const address of candidates) {
    const personId = peopleByEmail.get(address);
    if (personId) return personId;
  }
  return null;
}

function emailsIn(value: string) {
  return (value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []).map((address) => address.toLowerCase());
}

function addressesOf(list: MessageEnvelopeObject["from"]) {
  return (list ?? [])
    .flatMap((item) => (item.address ? [item.name ? `${item.name} <${item.address}>` : item.address] : []))
    .join(", ");
}

function headerText(value: { text?: string } | Array<{ text?: string }> | undefined) {
  if (!value) return "";
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((item) => item.text ?? "")
    .filter(Boolean)
    .join(", ");
}

function messageDate(value: Date | string | undefined, fallback: Date | string | undefined) {
  const candidate = value ?? fallback;
  const date = candidate instanceof Date ? candidate : candidate ? new Date(candidate) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}
