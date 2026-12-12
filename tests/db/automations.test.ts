import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, automations, cards, organizations, people, pipelines, scheduledMoves, scheduledSends, stages, users, workspaces } from "@/lib/db/schema";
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
  async function queueFor(automationId: string, fromStageId: string, toStageId: string) {
    const [card] = await db.select({ id: cards.id }).from(cards).where(eq(cards.workspaceId, bookId)).limit(1);
    const due = new Date(Date.now() + 5 * 60 * 60 * 1000);
    const [letter] = await db
      .insert(scheduledSends)
      .values({ workspaceId: bookId, automationId, toAddress: `queued-${Math.random()}@example.test`, subject: "Old", body: "Old words.", dueAt: due })
      .returning();
    const [move] = await db.insert(scheduledMoves).values({ workspaceId: bookId, automationId, cardId: card.id, fromStageId, toStageId, dueAt: due }).returning();
    return { letter, move };
  }

  test("editing a rule can bring what it queued in line with it, or leave it as it was", async () => {
    const created = await book.createStageAutomation(bookId, { name: "Edit me", stageId: sales[0], ...LETTER, delayDays: 1, delayHours: 0, moveToStageId: sales[1], moveDelayDays: 2, moveDelayHours: 0 });
    assert.ok(created.ok);
    const id = created.data.id;

    const kept = await queueFor(id, sales[0], sales[1]);
    const keep = await book.updateAutomation(bookId, id, { name: "Edited", stageId: sales[0], subject: "New", body: "New words.", delayDays: 0, delayHours: 3, moveToStageId: sales[2], moveDelayDays: 0, moveDelayHours: 1 }, "keep");
    assert.ok(keep.ok, keep.ok ? "" : keep.error);
    const [rule] = await db.select().from(automations).where(eq(automations.id, id));
    assert.equal(rule.name, "Edited");
    assert.equal(rule.subject, "New");
    assert.equal(rule.delayHours, 3);
    assert.equal(rule.moveToStageId, sales[2]);
    assert.equal(rule.moveDelayHours, 1);
    const [keptLetter] = await db.select().from(scheduledSends).where(eq(scheduledSends.id, kept.letter.id));
    assert.equal(keptLetter.subject, "Old");
    const [keptMove] = await db.select().from(scheduledMoves).where(eq(scheduledMoves.id, kept.move.id));
    assert.equal(keptMove.toStageId, sales[1]);

    const update = await book.updateAutomation(bookId, id, { name: "Edited", stageId: sales[0], subject: "Newer", body: "Newer words.", delayDays: 0, delayHours: 3, moveToStageId: sales[3], moveDelayDays: 0, moveDelayHours: 1 }, "update");
    assert.ok(update.ok);
    const [letter] = await db.select().from(scheduledSends).where(eq(scheduledSends.id, kept.letter.id));
    assert.equal(letter.subject, "Newer");
    assert.equal(letter.body, "Newer words.");
    assert.equal(letter.dueAt.getTime(), kept.letter.dueAt.getTime(), "the send time stays");
    const [move] = await db.select().from(scheduledMoves).where(eq(scheduledMoves.id, kept.move.id));
    assert.equal(move.toStageId, sales[3]);
    assert.equal(move.abandonedAt, null);

    // Dropping the letter and watching another stage cancels what no longer fits.
    const moved = await book.updateAutomation(bookId, id, { name: "Edited", stageId: sales[1], moveToStageId: sales[2], moveDelayDays: 0, moveDelayHours: 1 }, "update");
    assert.ok(moved.ok);
    const [dropped] = await db.select().from(scheduledSends).where(eq(scheduledSends.id, kept.letter.id));
    assert.ok(dropped.abandonedAt, "the letter is cancelled");
    const [stale] = await db.select().from(scheduledMoves).where(eq(scheduledMoves.id, kept.move.id));
    assert.ok(stale.abandonedAt, "the move from the old stage is cancelled");
  });

  test("an edit is checked like a new rule, keeps the trigger, and stays on its own book", async () => {
    const created = await book.createStageAutomation(bookId, { name: "Strict", stageId: sales[0], ...LETTER });
    assert.ok(created.ok);
    const none = await book.updateAutomation(bookId, created.data.id, { name: "Strict", stageId: sales[0] });
    assert.equal(!none.ok && none.code, "actions");
    const otherBoard = await book.updateAutomation(bookId, created.data.id, { name: "Strict", stageId: sales[0], moveToStageId: onboarding[1] });
    assert.equal(!otherBoard.ok && otherBoard.code, "move");

    const webhook = await hook(LETTER);
    const [before] = await db.select().from(automations).where(eq(automations.id, webhook.id));
    const edited = await book.updateAutomation(bookId, webhook.id, { name: "Renamed hook", stageId: sales[0], cardStageId: sales[0] });
    assert.ok(edited.ok);
    const [after] = await db.select().from(automations).where(eq(automations.id, webhook.id));
    assert.equal(after.triggerKind, "webhook");
    assert.equal(after.stageId, null, "a webhook rule does not become a stage rule");
    assert.equal(after.cardStageId, sales[0]);
    assert.equal(after.subject, null);
    assert.equal(after.webhookTokenHash, before.webhookTokenHash, "the token stays");
    const still = await enqueueWebhook(webhook.webhookToken, { email: `renamed-${stamp}@example.test` });
    assert.ok(still.ok);

    const [stranger] = await db.insert(workspaces).values({ name: "Stranger", plan: "pro" }).returning({ id: workspaces.id });
    try {
      const across = await book.updateAutomation(stranger.id, created.data.id, { name: "Taken", stageId: sales[0], ...LETTER });
      assert.equal(!across.ok && across.code, "missing");
      const pauseAcross = await book.setAutomationPaused(stranger.id, created.data.id, true);
      assert.equal(!pauseAcross.ok && pauseAcross.code, "missing");
    } finally {
      await deleteWorkspace(stranger.id);
    }
  });

  test("a paused rule queues nothing and refuses its webhook; resuming starts it again", async () => {
    const rule = await book.createStageAutomation(bookId, { name: "Pausable", stageId: onboarding[1], ...LETTER, moveToStageId: onboarding[2] });
    assert.ok(rule.ok);
    const webhook = await hook({ cardStageId: onboarding[1] });
    assert.ok((await book.setAutomationPaused(bookId, rule.data.id, true)).ok);
    assert.ok((await book.setAutomationPaused(bookId, webhook.id, true)).ok);

    const refused = await enqueueWebhook(webhook.webhookToken, { email: `paused-${stamp}@example.test` });
    assert.equal(refused.ok, false);
    assert.equal(!refused.ok && refused.status, 409);

    const [card] = await db.select({ id: cards.id, personId: cards.personId }).from(cards).where(and(eq(cards.workspaceId, bookId), eq(cards.stageId, onboarding[0]))).limit(1);
    assert.ok(card, "a card to move");
    await db.update(people).set({ email: `pause-check-${stamp}@example.test` }).where(eq(people.id, card.personId as string));
    assert.ok((await book.moveCard(bookId, card.id, onboarding[1])).ok);
    assert.equal((await db.select().from(scheduledSends).where(eq(scheduledSends.automationId, rule.data.id))).length, 0);
    assert.equal((await db.select().from(scheduledMoves).where(eq(scheduledMoves.automationId, rule.data.id))).length, 0);

    const resumed = await book.setAutomationPaused(bookId, rule.data.id, false);
    assert.ok(resumed.ok && !resumed.data.paused);
    assert.ok((await book.moveCard(bookId, card.id, onboarding[0])).ok);
    assert.ok((await book.moveCard(bookId, card.id, onboarding[1])).ok);
    assert.equal((await db.select().from(scheduledSends).where(eq(scheduledSends.automationId, rule.data.id))).length, 1);
    assert.equal((await db.select().from(scheduledMoves).where(eq(scheduledMoves.automationId, rule.data.id))).length, 1);
  });

  test("a card added straight to a stage sets off that stage's rules, like one moved in", async () => {
    const rule = await book.createStageAutomation(bookId, { name: "On arrival", stageId: onboarding[3], ...LETTER, delayDays: 0, delayHours: 1, moveToStageId: onboarding[2], moveDelayDays: 1, moveDelayHours: 0 });
    assert.ok(rule.ok);
    const email = `added-${stamp}@example.test`;
    assert.ok((await book.createPerson(bookId, { name: `Added Here ${stamp}`, email })).ok);

    const added = await book.createCard(bookId, { stageId: onboarding[3], organization: `Added Co ${stamp}`, person: `Added Here ${stamp}`, title: "", value: "" });
    assert.ok(added.ok);
    const sends = await db.select().from(scheduledSends).where(eq(scheduledSends.automationId, rule.data.id));
    assert.equal(sends.length, 1);
    assert.equal(sends[0].toAddress, email);
    const moves = await db.select().from(scheduledMoves).where(eq(scheduledMoves.automationId, rule.data.id));
    assert.equal(moves.length, 1);
    assert.equal(moves[0].cardId, added.data.id);
    assert.equal(moves[0].toStageId, onboarding[2]);

    // A card with no person still gets its move; there is no one to write to.
    const nobody = await book.createCard(bookId, { stageId: onboarding[3], organization: `Nobody Co ${stamp}`, person: "", title: "", value: "" });
    assert.ok(nobody.ok);
    assert.equal((await db.select().from(scheduledSends).where(eq(scheduledSends.automationId, rule.data.id))).length, 1);
    assert.equal((await db.select().from(scheduledMoves).where(eq(scheduledMoves.automationId, rule.data.id))).length, 2);
  });
});
