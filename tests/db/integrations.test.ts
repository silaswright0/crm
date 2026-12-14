import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { cards, notificationSubscriptions, people, pipelines, stages, users, workspaces } from "@/lib/db/schema";
import { seedWorkspace } from "@/lib/db/seed";
import * as book from "@/lib/book";
import { deleteWorkspace } from "@/lib/account";
import { readBooking } from "@/lib/booking";
import { calendarForToken, issueFeed, removeFeed } from "@/lib/calendar-feed";
import { dispatchDigests, quietDeals } from "@/lib/notify";
import { enqueueWebhook } from "@/lib/schedule";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

// Email digests go through the server's SMTP account; tests never send mail, so it is switched off
// and the digest is printed to the log instead (the non-production fallback).
delete process.env.SMTP_HOST;
delete process.env.MAIL_FROM;

const stamp = Date.now();

describe("integrations", { skip }, () => {
  let bookId: string;
  let userId: string;
  let salesStages: string[];

  before(async () => {
    const [workspace] = await db.insert(workspaces).values({ name: "Integrations Book", plan: "pro" }).returning({ id: workspaces.id });
    bookId = workspace.id;
    const [user] = await db
      .insert(users)
      .values({ name: "Owner", email: `integrations-${stamp}@example.test`, passwordHash: "x", workspaceId: bookId })
      .returning({ id: users.id });
    userId = user.id;
    await seedWorkspace(db, bookId);
    const [pipeline] = await db.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.workspaceId, bookId), eq(pipelines.kind, "sales")));
    salesStages = (await db.select({ id: stages.id }).from(stages).where(eq(stages.pipelineId, pipeline.id)).orderBy(stages.position)).map((row) => row.id);
  });

  after(async () => {
    if (bookId) await deleteWorkspace(bookId);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("quiet deals are open cards untouched for longer than the threshold", async () => {
    const opened = await book.createCard(bookId, { stageId: salesStages[0], organization: `Quiet Org ${stamp}`, person: "", title: `Quiet ${stamp}`, value: "" });
    assert.ok(opened.ok, opened.ok ? "" : opened.error);
    const cardId = opened.data.id;
    assert.equal((await quietDeals(bookId, 3)).some((deal) => deal.id === cardId), false, "a new card is not quiet");

    await db.update(cards).set({ updatedAt: sql`now() - interval '10 days'` }).where(eq(cards.id, cardId));
    const quiet = await quietDeals(bookId, 3);
    const found = quiet.find((deal) => deal.id === cardId);
    assert.ok(found, "a card untouched for 10 days is quiet after 3");
    assert.equal(found.quietDays, 10);
    assert.equal((await quietDeals(bookId, 30)).some((deal) => deal.id === cardId), false, "but not after 30");
  });

  test("a due digest is claimed once per local day", async () => {
    const [sub] = await db
      .insert(notificationSubscriptions)
      .values({ workspaceId: bookId, userId, channel: "email", hour: 0, timeZone: "UTC", weekdays: 127, quietDays: 3 })
      .returning();
    await dispatchDigests(new Date());
    const [after1] = await db.select().from(notificationSubscriptions).where(eq(notificationSubscriptions.id, sub.id));
    assert.equal(after1.lastSentOn, new Date().toISOString().slice(0, 10));
    assert.equal(after1.lastError, null);
    const checked = after1.lastCheckedAt?.getTime();

    await dispatchDigests(new Date());
    const [after2] = await db.select().from(notificationSubscriptions).where(eq(notificationSubscriptions.id, sub.id));
    assert.equal(after2.lastCheckedAt?.getTime(), checked, "the second run the same day does nothing");
  });

  test("a Slack digest on a book that left Pro waits with a reason", async () => {
    await db.update(workspaces).set({ plan: "free" }).where(eq(workspaces.id, bookId));
    try {
      const [sub] = await db
        .insert(notificationSubscriptions)
        .values({ workspaceId: bookId, userId, channel: "slack", target: "", hour: 0, timeZone: "UTC", weekdays: 127, quietDays: 3 })
        .returning();
      await dispatchDigests(new Date());
      const [row] = await db.select().from(notificationSubscriptions).where(eq(notificationSubscriptions.id, sub.id));
      if (row.lastSentOn) assert.match(row.lastError ?? "", /Pro/);
    } finally {
      await db.update(workspaces).set({ plan: "pro" }).where(eq(workspaces.id, bookId));
    }
  });

  test("the calendar link lists open next steps until it is replaced or turned off", async () => {
    const opened = await book.createCard(bookId, { stageId: salesStages[0], organization: `Calendar Org ${stamp}`, person: "", title: `Calendar ${stamp}`, value: "" });
    assert.ok(opened.ok);
    const cardId = opened.data.id;
    const saved = await book.saveNextAction(bookId, { cardId, text: "Send the quote", dueOn: "2031-05-04", actionId: null, personId: null, organizationId: null });
    assert.ok(saved.ok, saved.ok ? "" : saved.error);

    const token = await issueFeed(userId, bookId);
    const ics = await calendarForToken(token);
    assert.ok(ics);
    assert.match(ics, /DTSTART;VALUE=DATE:20310504/);
    assert.match(ics, new RegExp(`SUMMARY:Send the quote \\(Calendar ${stamp}\\)`));

    const replaced = await issueFeed(userId, bookId);
    assert.equal(await calendarForToken(token), null, "the old link stops working");
    assert.ok(await calendarForToken(replaced));
    await removeFeed(userId);
    assert.equal(await calendarForToken(replaced), null);
    assert.equal(await calendarForToken("not-a-token"), null);
  });

  test("a Calendly booking posted to a rule's link adds the person and a card", async () => {
    const rule = await book.createWebhookAutomation(bookId, { name: "Calendly bookings", cardStageId: salesStages[0] });
    assert.ok(rule.ok, rule.ok ? "" : rule.error);
    const email = `booker-${stamp}@example.com`;
    const read = readBooking({
      event: "invitee.created",
      payload: { email, name: "Booker Person", timezone: "UTC", scheduled_event: { name: "Intro call", start_time: "2031-01-02T15:00:00Z" } },
    });
    assert.ok(read.kind === "contact");
    const result = await enqueueWebhook(rule.data.webhookToken, read.contact);
    assert.ok(result.ok, result.ok ? "" : result.error);
    assert.ok(result.cardCreated);
    const [person] = await db.select().from(people).where(and(eq(people.workspaceId, bookId), eq(people.email, email)));
    assert.equal(person?.name, "Booker Person");
  });
});
