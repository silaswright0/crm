"use server";

import { and, count, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import * as book from "@/lib/book";
import { subscribeCalendly } from "@/lib/booking";
import { issueFeed, removeFeed } from "@/lib/calendar-feed";
import { CRM_SOURCES, readCrm, type CrmResult, type CrmSource } from "@/lib/crm-import";
import { db } from "@/lib/db";
import { notificationSubscriptions } from "@/lib/db/schema";
import { text } from "@/lib/format";
import { isRecordId } from "@/lib/ids";
import {
  FREE_QUIET_DAYS,
  FREE_WEEKDAYS,
  MAX_SUBSCRIPTIONS,
  checkTarget,
  deliverDigest,
  isChannel,
  quietDeals,
  validTimeZone,
} from "@/lib/notify";
import { allow } from "@/lib/rate-limit";
import { requireWorkspace } from "@/lib/session";
import { appUrl } from "@/lib/site";

const HOUR_MS = 60 * 60 * 1000;
const PAGE = "/integrations";

function back(params: Record<string, string>): never {
  redirect(`${PAGE}?${new URLSearchParams(params)}`);
}

function issuedCookie(maxAge = 120) {
  return { httpOnly: true, sameSite: "lax" as const, secure: appUrl().startsWith("https://"), path: PAGE, maxAge };
}

// Digests -----------------------------------------------------------------------------------------

export async function addDigest(formData: FormData) {
  const { workspace, user } = await requireWorkspace();
  const pro = workspace.plan === "pro";
  const channel = text(formData.get("channel"));
  if (!isChannel(channel)) back({ error: "Choose where the digest goes." });
  if (channel !== "email" && !pro) redirect("/settings?billing=upgrade");

  const hour = Number(text(formData.get("hour")));
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) back({ error: "Choose an hour." });
  const timeZone = text(formData.get("timeZone"));
  if (!validTimeZone(timeZone)) back({ error: "Choose a time zone." });

  let weekdays = FREE_WEEKDAYS;
  let quietDays = FREE_QUIET_DAYS;
  if (pro) {
    weekdays = formData.getAll("weekday").reduce<number>((mask, day) => {
      const index = Number(day);
      return Number.isInteger(index) && index >= 0 && index <= 6 ? mask | (1 << index) : mask;
    }, 0);
    if (weekdays === 0) back({ error: "Choose at least one day." });
    quietDays = Number(text(formData.get("quietDays")));
    if (!Number.isInteger(quietDays) || quietDays < 1 || quietDays > 90) back({ error: "Quiet after must be 1 to 90 days." });
  }

  const target = checkTarget(channel, text(formData.get("target")));
  if (!target.ok) back({ error: target.error });

  const [held] = await db.select({ n: count() }).from(notificationSubscriptions).where(eq(notificationSubscriptions.userId, user.id));
  if ((held?.n ?? 0) >= MAX_SUBSCRIPTIONS) back({ error: `Up to ${MAX_SUBSCRIPTIONS} digests each.` });

  await db.insert(notificationSubscriptions).values({
    workspaceId: workspace.id,
    userId: user.id,
    channel,
    target: target.target,
    targetHint: target.hint,
    hour,
    timeZone,
    weekdays,
    quietDays,
  });
  revalidatePath(PAGE);
  back({ notice: "digest-added" });
}

export async function removeDigest(formData: FormData) {
  const { user } = await requireWorkspace();
  const id = text(formData.get("id"));
  if (!isRecordId(id)) return;
  await db.delete(notificationSubscriptions).where(and(eq(notificationSubscriptions.id, id), eq(notificationSubscriptions.userId, user.id)));
  revalidatePath(PAGE);
}

/** Sends the digest as it would look right now, whatever the schedule says. */
export async function testDigest(formData: FormData) {
  const { workspace, user } = await requireWorkspace();
  const id = text(formData.get("id"));
  if (!isRecordId(id)) return;
  if (!allow(`digest-test:${user.id}`, 10, HOUR_MS)) back({ error: "Too many test sends. Wait a while, then try again." });
  const [sub] = await db
    .select()
    .from(notificationSubscriptions)
    .where(and(eq(notificationSubscriptions.id, id), eq(notificationSubscriptions.userId, user.id)));
  if (!sub) return;
  const quietFor = workspace.plan === "pro" ? sub.quietDays : FREE_QUIET_DAYS;
  const deals = await quietDeals(workspace.id, quietFor);
  const error = await deliverDigest(sub, { email: user.email, workspaceName: workspace.name, plan: workspace.plan }, {
    workspaceName: workspace.name,
    quietDays: quietFor,
    deals,
    test: true,
  });
  await db.update(notificationSubscriptions).set({ lastError: error }).where(eq(notificationSubscriptions.id, sub.id));
  revalidatePath(PAGE);
  back(error ? { error: `Test not sent: ${error}` } : { notice: "digest-tested" });
}

// Calendar feed -----------------------------------------------------------------------------------

export async function makeCalendarFeed() {
  const { workspace, user } = await requireWorkspace();
  if (!allow(`calendar-feed:${user.id}`, 10, HOUR_MS)) back({ error: "Too many new links. Wait a while, then try again." });
  const token = await issueFeed(user.id, workspace.id);
  (await cookies()).set("ml_calendar_issued", token, issuedCookie());
  revalidatePath(PAGE);
  redirect(`${PAGE}#calendar`);
}

export async function stopCalendarFeed() {
  const { user } = await requireWorkspace();
  await removeFeed(user.id);
  revalidatePath(PAGE);
  back({ notice: "calendar-off" });
}

// Booking pages -----------------------------------------------------------------------------------

const BOOKING_NAMES = { calcom: "Cal.com bookings", calendly: "Calendly bookings" } as const;

/** Makes a webhook rule that adds a card for every booking, and for Calendly registers it there too. */
export async function connectBooking(formData: FormData) {
  const { workspace } = await requireWorkspace();
  if (workspace.plan !== "pro") redirect("/settings?billing=upgrade");
  const source = text(formData.get("source"));
  if (source !== "calcom" && source !== "calendly") back({ error: "Choose Cal.com or Calendly." });
  const calendlyToken = text(formData.get("calendlyToken"));
  if (source === "calendly" && !calendlyToken) back({ error: "Paste a Calendly personal access token." });
  if (!allow(`booking:${workspace.id}`, 10, HOUR_MS)) back({ error: "Too many tries. Wait a while, then try again." });

  const created = await book.createWebhookAutomation(workspace.id, {
    name: BOOKING_NAMES[source],
    cardStageId: text(formData.get("stageId")),
  });
  if (!created.ok) back({ error: created.error });
  const link = `${appUrl()}/api/hooks/${created.data.webhookToken}`;

  if (source === "calendly") {
    if (!link.startsWith("https://")) {
      await book.deleteAutomation(workspace.id, created.data.id);
      back({ error: "Calendly only sends to https addresses. Connect it from the live site." });
    }
    const subscribed = await subscribeCalendly(calendlyToken, link);
    if (!subscribed.ok) {
      await book.deleteAutomation(workspace.id, created.data.id);
      back({ error: subscribed.error });
    }
    revalidatePath("/", "layout");
    back({ notice: "calendly-connected" });
  }

  (await cookies()).set("ml_booking_issued", `${created.data.id}.${created.data.webhookToken}`, issuedCookie(600));
  revalidatePath("/", "layout");
  redirect(`${PAGE}#booking`);
}

// Import from another CRM -------------------------------------------------------------------------

/** Called from the importer. Returns rows to preview; nothing is saved until the user presses Import. */
export async function readFromCrm(source: string, token: string): Promise<CrmResult> {
  const { workspace } = await requireWorkspace();
  if (!(CRM_SOURCES as readonly string[]).includes(source)) return { ok: false, error: "Choose a CRM." };
  if (!allow(`crm-read:${workspace.id}`, 12, HOUR_MS)) return { ok: false, error: "Too many reads this hour. Wait a while, then try again." };
  return readCrm(source as CrmSource, String(token ?? ""));
}
