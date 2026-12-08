import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, cards, organizations, people, pipelines, scheduledMoves, scheduledSends, stages, users, workspaces } from "@/lib/db/schema";
import { seedWorkspace } from "@/lib/db/seed";
import * as book from "@/lib/book";
import { deleteWorkspace } from "@/lib/account";
import { enqueueWebhook, hookContact } from "@/lib/schedule";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

const stamp = Date.now();
const LETTER = { subject: "Welcome", body: "Glad you wrote." };

describe("automation actions", { skip }, () => {
  let bookId: string;
  let sales: string[];
  let onboarding: string[];

  async function stageIds(kind: "sales" | "onboarding") {
    const [pipeline] = await db.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.workspaceId, bookId), eq(pipelines.kind, kind)));
    const rows = await db.select({ id: stages.id }).from(stages).where(eq(stages.pipelineId, pipeline.id)).orderBy(stages.position);
    return rows.map((row) => row.id);
  }

  async function hook(fields: { cardStageId?: string; subject?: string; body?: string }) {
    const result = await book.createWebhookAutomation(bookId, { name: `Hook ${Math.random()}`, delayDays: 0, delayHours: 0, ...fields });
    assert.ok(result.ok, result.ok ? "" : result.error);
    return result.data;
  }

  before(async () => {
    const [workspace] = await db.insert(workspaces).values({ name: "Automation Actions", plan: "pro" }).returning({ id: workspaces.id });
    bookId = workspace.id;
    await db.insert(users).values({ name: "Owner", email: `automation-actions-${stamp}@example.test`, passwordHash: "x", workspaceId: bookId });
    await seedWorkspace(db, bookId);
    sales = await stageIds("sales");
    onboarding = await stageIds("onboarding");
  });

  after(async () => {
    if (bookId) await deleteWorkspace(bookId);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("a stage rule sends a letter, moves the card, or both, but not neither or half a letter", async () => {
    const neither = await book.createStageAutomation(bookId, { name: "Nothing", stageId: sales[0] });
    assert.equal(neither.ok, false);
    assert.equal(!neither.ok && neither.code, "actions");
    const half = await book.createStageAutomation(bookId, { name: "Half", stageId: sales[0], subject: "Only a subject" });
    assert.equal(!half.ok && half.code, "invalid");
    const moveOnly = await book.createStageAutomation(bookId, { name: "Move on", stageId: sales[1], moveToStageId: sales[2], moveDelayDays: 1, moveDelayHours: 0 });
    assert.ok(moveOnly.ok);
    const both = await book.createStageAutomation(bookId, { name: "Both", stageId: sales[2], ...LETTER, delayDays: 0, delayHours: 2, moveToStageId: sales[1] });
    assert.ok(both.ok);
  });

  test("a move-only rule queues the move and no letter", async () => {
    const [card] = await db.select({ id: cards.id, stageId: cards.stageId }).from(cards).where(and(eq(cards.workspaceId, bookId), eq(cards.stageId, sales[0]))).limit(1);
    assert.ok(card, "the seed has a card in the first sales stage");
    const before = await db.select({ id: scheduledSends.id }).from(scheduledSends).where(eq(scheduledSends.workspaceId, bookId));
    assert.ok((await book.moveCard(bookId, card.id, sales[1])).ok);
    const after = await db.select({ id: scheduledSends.id }).from(scheduledSends).where(eq(scheduledSends.workspaceId, bookId));
    assert.equal(after.length, before.length);
    const moves = await db.select().from(scheduledMoves).where(eq(scheduledMoves.cardId, card.id));
    assert.equal(moves.length, 1);
    assert.equal(moves[0].toStageId, sales[2]);
  });

  test("a webhook rule needs a card stage on this book, a letter, or both", async () => {
    const neither = await book.createWebhookAutomation(bookId, { name: "Empty" });
    assert.equal(!neither.ok && neither.code, "actions");
    const elsewhere = await book.createWebhookAutomation(bookId, { name: "Bad stage", cardStageId: crypto.randomUUID() });
    assert.equal(!elsewhere.ok && elsewhere.code, "missing");
  });

  test("a card webhook adds the person, organization, and card, runs stage rules, and notes repeats", async () => {
    const welcome = await book.createStageAutomation(bookId, { name: "Welcome on onboarding", stageId: onboarding[0], ...LETTER, delayDays: 0, delayHours: 0 });
    assert.ok(welcome.ok);
    const rule = await hook({ cardStageId: onboarding[0] });
    const email = `ada-${stamp}@acme-${stamp}.ca`;

    const first = await enqueueWebhook(rule.webhookToken, { email, name: "Ada Lovelace", company: "Acme Analytical", title: "Engine install", note: "From the site." });
    assert.ok(first.ok);
    assert.equal(first.cardCreated, true);
    assert.equal(first.dueAt, null, "the rule itself sends no letter");

    const [card] = await db.select().from(cards).where(eq(cards.id, first.cardId as string));
    assert.equal(card.stageId, onboarding[0]);
    assert.equal(card.title, "Engine install");
    const [person] = await db.select().from(people).where(eq(people.id, first.personId as string));
    assert.equal(person.name, "Ada Lovelace");
    assert.equal(person.email, email);
    const [organization] = await db.select().from(organizations).where(eq(organizations.id, card.organizationId));
    assert.equal(organization.name, "Acme Analytical");
    const notes = await db.select().from(activities).where(and(eq(activities.cardId, card.id), eq(activities.kind, "note")));
    assert.deepEqual(notes.map((note) => note.body), ["From the site."]);
    const queued = await db.select().from(scheduledSends).where(eq(scheduledSends.toAddress, email));
    assert.deepEqual(queued.map((letter) => letter.automationId), [welcome.data.id], "the stage's own rule queued its letter");

    const again = await enqueueWebhook(rule.webhookToken, { email: email.toUpperCase(), note: "Second try." });
    assert.ok(again.ok);
    assert.equal(again.cardCreated, false);
    assert.equal(again.cardId, card.id);
    assert.equal(again.personId, person.id);
    const cardsNow = await db.select({ id: cards.id }).from(cards).where(eq(cards.personId, person.id));
    assert.equal(cardsNow.length, 1);
    const repeat = await db.select().from(activities).where(and(eq(activities.cardId, card.id), eq(activities.kind, "note")));
    assert.ok(repeat.some((note) => note.body.includes("Came in again") && note.body.includes("Second try.")));
  });

  test("without a company, the organization comes from the email domain, or the person for free mail", async () => {
    const rule = await hook({ cardStageId: sales[0] });
    const work = await enqueueWebhook(rule.webhookToken, { email: `grace@navy-${stamp}.example` });
    assert.ok(work.ok);
    const [workCard] = await db.select().from(cards).where(eq(cards.id, work.cardId as string));
    const [byDomain] = await db.select().from(organizations).where(eq(organizations.id, workCard.organizationId));
    assert.equal(byDomain.domain, `navy-${stamp}.example`);
    assert.equal(workCard.title, `grace@navy-${stamp}.example`);

    const free = await enqueueWebhook(rule.webhookToken, { email: `linus-${stamp}@gmail.com`, name: "Linus" });
    assert.ok(free.ok);
    const [freeCard] = await db.select().from(cards).where(eq(cards.id, free.cardId as string));
    const [named] = await db.select().from(organizations).where(eq(organizations.id, freeCard.organizationId));
    assert.equal(named.name, "Linus");
    assert.equal(named.domain, null);
  });

  test("a letter-only webhook queues a letter and adds no card; a card rule whose stage is gone refuses", async () => {
    const letterOnly = await hook(LETTER);
    const email = `letter-only-${stamp}@example.test`;
    const sent = await enqueueWebhook(letterOnly.webhookToken, { email });
    assert.ok(sent.ok);
    assert.ok(sent.dueAt);
    assert.equal(sent.cardId, null);
    assert.equal((await db.select().from(people).where(eq(people.email, email))).length, 0);

    const added = await book.addStage(bookId, { kind: "sales", name: `Temp ${stamp}` });
    assert.ok(added.ok);
    const [temp] = await db.select({ id: stages.id }).from(stages).where(and(eq(stages.workspaceId, bookId), eq(stages.name, `Temp ${stamp}`)));
    const orphan = await hook({ cardStageId: temp.id });
    assert.ok((await book.deleteStage(bookId, temp.id)).ok);
    const refused = await enqueueWebhook(orphan.webhookToken, { email });
    assert.equal(refused.ok, false);
    assert.equal(!refused.ok && refused.status, 409);
  });

  test("webhook payloads need an email and cap the other fields", () => {
    assert.equal(hookContact({ name: "No email" }), null);
    assert.equal(hookContact("ada@example.com"), null);
    const contact = hookContact({ email: " Ada@Example.com ", name: "x".repeat(500), company: 42, note: { nested: true } });
    assert.ok(contact);
    assert.equal(contact.email, "ada@example.com");
    assert.equal(contact.name.length, 200);
    assert.equal(contact.company, "42");
    assert.equal(contact.note, "");
  });
});
