import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cards, organizations, people, pipelines, stages, users, workspaces } from "@/lib/db/schema";
import { seedWorkspace } from "@/lib/db/seed";
import * as book from "@/lib/book";
import { deleteWorkspace } from "@/lib/account";
import { listAutomations } from "@/lib/db/queries";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

type Book = { id: string; personId: string; cardId: string; salesStageIds: string[] };

async function openBook(name: string, plan: "free" | "pro"): Promise<Book> {
  const [workspace] = await db.insert(workspaces).values({ name, plan }).returning({ id: workspaces.id });
  await db.insert(users).values({
    name,
    email: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}@example.test`,
    passwordHash: "x",
    workspaceId: workspace.id,
  });
  await seedWorkspace(db, workspace.id);
  const [person] = await db.select({ id: people.id }).from(people).where(eq(people.workspaceId, workspace.id)).limit(1);
  const [sales] = await db.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.workspaceId, workspace.id), eq(pipelines.kind, "sales")));
  const stageRows = await db.select({ id: stages.id }).from(stages).where(eq(stages.pipelineId, sales.id)).orderBy(stages.position);
  const [card] = await db.select({ id: cards.id }).from(cards).where(eq(cards.pipelineId, sales.id)).limit(1);
  return { id: workspace.id, personId: person.id, cardId: card.id, salesStageIds: stageRows.map((row) => row.id) };
}

describe("workspace isolation and plans", { skip }, () => {
  let free: Book;
  let pro: Book;

  before(async () => {
    free = await openBook("Isolation Free", "free");
    pro = await openBook("Isolation Pro", "pro");
  });

  after(async () => {
    if (free) await deleteWorkspace(free.id);
    if (pro) await deleteWorkspace(pro.id);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("one book cannot change another book's person", async () => {
    const result = await book.updatePerson(pro.id, { id: free.personId, name: "Taken", email: "", phone: "", title: "", organizationId: null });
    assert.equal(result.ok, false);
    const [person] = await db.select({ name: people.name }).from(people).where(eq(people.id, free.personId));
    assert.notEqual(person.name, "Taken");
  });

  test("one book cannot move or delete another book's card", async () => {
    assert.equal((await book.moveCard(pro.id, free.cardId, pro.salesStageIds[1])).ok, false);
    assert.equal((await book.deleteCard(pro.id, free.cardId)).ok, false);
    const [card] = await db.select({ id: cards.id }).from(cards).where(eq(cards.id, free.cardId));
    assert.ok(card, "the card is still there");
  });

  test("a Pro book cannot hang a rule on another book's stage", async () => {
    const result = await book.createStageAutomation(pro.id, {
      name: "Cross", subject: "Hi", body: "Body", stageId: free.salesStageIds[0], delayDays: 0, delayHours: 0,
    });
    assert.equal(result.ok, false);
    assert.equal((await listAutomations(free.id)).length, 0);
  });

  test("Free cannot send mail or save automations, but can move its own cards", async () => {
    const letter = await book.sendLetter(free.id, { to: "someone@example.test", subject: "Hi", body: "Body" });
    assert.equal(letter.ok, false);
    assert.equal(letter.ok ? null : letter.code, "pro");

    const rule = await book.createStageAutomation(free.id, {
      name: "Free rule", subject: "Hi", body: "Body", stageId: free.salesStageIds[0], delayDays: 0, delayHours: 0,
    });
    assert.equal(rule.ok ? null : rule.code, "pro");

    const target = free.salesStageIds.find((id) => id !== undefined && id !== free.salesStageIds[0]) as string;
    assert.equal((await book.moveCard(free.id, free.cardId, target)).ok, true);
  });

  test("Pro can save a rule on its own stage, and only it sees the rule", async () => {
    const rule = await book.createStageAutomation(pro.id, {
      name: "Pro rule", subject: "Hi", body: "Body", stageId: pro.salesStageIds[0], delayDays: 0, delayHours: 1,
    });
    assert.equal(rule.ok, true);
    assert.equal((await listAutomations(pro.id)).length, 1);
    assert.equal((await listAutomations(free.id)).length, 0);
  });

  test("deleting a book removes everything in it", async () => {
    const doomed = await openBook("Isolation Doomed", "free");
    await deleteWorkspace(doomed.id);
    assert.equal((await db.select({ id: cards.id }).from(cards).where(eq(cards.workspaceId, doomed.id))).length, 0);
    assert.equal((await db.select({ id: people.id }).from(people).where(eq(people.workspaceId, doomed.id))).length, 0);
    assert.equal((await db.select({ id: users.id }).from(users).where(eq(users.workspaceId, doomed.id))).length, 0);
  });

  test("a real signup's book has both boards and their stages, but no sample records", async () => {
    const [workspace] = await db.insert(workspaces).values({ name: "Isolation Empty" }).returning({ id: workspaces.id });
    try {
      await seedWorkspace(db, workspace.id, { sample: false });
      const boards = await db.select({ kind: pipelines.kind }).from(pipelines).where(eq(pipelines.workspaceId, workspace.id));
      assert.deepEqual(boards.map((board) => board.kind).sort(), ["onboarding", "sales"]);
      assert.ok((await db.select({ id: stages.id }).from(stages).where(eq(stages.workspaceId, workspace.id))).length > 0);
      for (const table of [cards, people, organizations]) {
        assert.equal((await db.select({ id: table.id }).from(table).where(eq(table.workspaceId, workspace.id))).length, 0);
      }
    } finally {
      await deleteWorkspace(workspace.id);
    }
  });
});
