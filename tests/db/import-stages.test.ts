import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { automations, cards, imports, messages, pipelines, stages, users, workspaces } from "@/lib/db/schema";
import { deleteWorkspace } from "@/lib/account";
import { importRows } from "@/lib/import";
import { seedWorkspace } from "@/lib/db/seed";
import { MAX_NEW_STAGES, newStageValue, stageKey } from "@/lib/import-deals";
import { purgeOldImports, recentImports, startImport, undoImport } from "@/lib/import-undo";
import { listMessages } from "@/lib/db/queries";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

async function openBook(name: string) {
  const [workspace] = await db.insert(workspaces).values({ name }).returning({ id: workspaces.id });
  await db.insert(users).values({ name, email: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}@example.test`, passwordHash: "x", workspaceId: workspace.id });
  await seedWorkspace(db, workspace.id, { sample: false });
  return workspace.id;
}

async function boardStages(book: string, kind: "sales" | "onboarding") {
  const [pipeline] = await db.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.workspaceId, book), eq(pipelines.kind, kind)));
  return db.select().from(stages).where(eq(stages.pipelineId, pipeline.id)).orderBy(asc(stages.position));
}
const salesBoard = (book: string) => boardStages(book, "sales");

describe("stages made by an import, import history, and mail search", { skip }, () => {
  let book: string;

  before(async () => {
    book = await openBook("Import Stages Book");
  });

  after(async () => {
    if (book) await deleteWorkspace(book);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("makes the stages the matching asks for, before Won and Lost, once across batches", async () => {
    const importId = await startImport(book, "stages.csv");
    const stageMap = {
      [stageKey("sales", "Discovery Call")]: newStageValue("Discovery Call"),
      [stageKey("sales", "Technical Review")]: newStageValue("Technical Review"),
    };
    const deals = { board: "sales" as const, stageMap };
    await importRows(book, [{ line: 2, name: "Ada One", email: "ada@stages-one.ca", dealTitle: "Deal one", stage: "Discovery Call" }], { duplicates: "fill", source: "stages.csv", deals, importId });
    // A second batch asks for the same new stages: they are found, not made again.
    await importRows(book, [{ line: 3, name: "Ben Two", email: "ben@stages-two.ca", dealTitle: "Deal two", stage: "Technical Review" }, { line: 4, name: "Cy Three", email: "cy@stages-three.ca", dealTitle: "Deal three", stage: "discovery call" }], { duplicates: "fill", source: "stages.csv", deals, importId });

    const board = await salesBoard(book);
    assert.deepEqual(board.map((stage) => stage.name), ["New", "Talking", "Proposal", "Discovery Call", "Technical Review", "Won", "Lost"]);
    assert.deepEqual(board.map((stage) => stage.position), [0, 1, 2, 3, 4, 5, 6]);
    const discovery = board.find((stage) => stage.name === "Discovery Call")!;
    assert.equal(discovery.importId, importId);
    const inDiscovery = await db.select({ title: cards.title }).from(cards).where(eq(cards.stageId, discovery.id));
    assert.deepEqual(inDiscovery.map((card) => card.title).sort(), ["Deal one", "Deal three"]);

    // Undo removes the cards, then the stages they leave empty, and closes the gap.
    const undone = await undoImport(book, importId);
    assert.ok(undone.ok);
    const after = await salesBoard(book);
    assert.deepEqual(after.map((stage) => stage.name), ["New", "Talking", "Proposal", "Won", "Lost"]);
    assert.deepEqual(after.map((stage) => stage.position), [0, 1, 2, 3, 4]);
  });

  test("undo keeps a stage it made once someone put a card of their own in it", async () => {
    const importId = await startImport(book, "keep.csv");
    const deals = { board: "sales" as const, stageMap: { [stageKey("sales", "Pilot")]: newStageValue("Pilot") } };
    await importRows(book, [{ line: 2, name: "Di Four", email: "di@keep.ca", dealTitle: "Imported pilot", stage: "Pilot" }], { duplicates: "fill", source: "keep.csv", deals, importId });
    const pilot = (await salesBoard(book)).find((stage) => stage.name === "Pilot")!;
    const [someCard] = await db.select().from(cards).where(eq(cards.stageId, pilot.id));
    await db.insert(cards).values({ workspaceId: book, pipelineId: someCard.pipelineId, stageId: pilot.id, organizationId: someCard.organizationId, title: "My own pilot" });

    assert.ok((await undoImport(book, importId)).ok);
    assert.ok((await salesBoard(book)).some((stage) => stage.name === "Pilot"), "holds a card the import did not add");
  });

  test(`makes at most ${MAX_NEW_STAGES} stages; the rest of the deals fall back to the best guess`, async () => {
    const labels = Array.from({ length: MAX_NEW_STAGES + 2 }, (_, index) => `Step ${String.fromCharCode(65 + index)}`);
    const stageMap = Object.fromEntries(labels.map((label) => [stageKey("onboarding", label), newStageValue(label)]));
    const before = (await db.select().from(stages).where(eq(stages.workspaceId, book))).length;
    const summary = await importRows(
      book,
      labels.map((label, index) => ({ line: index + 2, name: `Person ${index}`, email: `p${index}@many-stages.ca`, dealTitle: `Many ${index}`, stage: label, board: "Onboarding" })),
      { duplicates: "fill", source: "many.csv", deals: { board: "onboarding", stageMap }, importId: await startImport(book, "many.csv") },
    );
    const made = (await db.select().from(stages).where(eq(stages.workspaceId, book))).length - before;
    assert.equal(made, MAX_NEW_STAGES);
    assert.equal(summary.deals.created, labels.length, "every deal still lands somewhere");
  });

  test("an empty board takes the file's stages in order, across batches, and undo puts it back", async () => {
    const layoutBook = await openBook("Layout Book");
    try {
      const before = await boardStages(layoutBook, "onboarding");
      const importId = await startImport(layoutBook, "layout.csv");
      // "Setup" is already on the board: it is kept (same id), the other defaults go.
      const deals = { board: "onboarding" as const, stageMap: {}, layout: ["Kickoff", "Setup", "Training", "Go live"] };
      const first = await importRows(layoutBook, [{ line: 2, name: "A", email: "a@layout.ca", dealTitle: "L1", stage: "Training", board: "Onboarding" }], { duplicates: "fill", source: "layout.csv", deals, importId });
      assert.equal(first.deals.created, 1);
      await importRows(layoutBook, [{ line: 3, name: "B", email: "b@layout.ca", dealTitle: "L2", stage: "", board: "Onboarding" }, { line: 4, name: "C", email: "c@layout.ca", dealTitle: "L3", stage: "go live", board: "Onboarding" }], { duplicates: "fill", source: "layout.csv", deals, importId });

      const laid = await boardStages(layoutBook, "onboarding");
      const closing = before.filter((stage) => stage.kind !== "open").map((stage) => stage.name);
      assert.deepEqual(laid.map((stage) => stage.name), ["Kickoff", "Setup", "Training", "Go live", ...closing]);
      assert.equal(laid.find((stage) => stage.name === "Setup")!.id, before.find((stage) => stage.name === "Setup")!.id, "kept by name");
      const where = async (title: string) => {
        const [card] = await db.select({ stageId: cards.stageId }).from(cards).where(and(eq(cards.workspaceId, layoutBook), eq(cards.title, title)));
        return laid.find((stage) => stage.id === card.stageId)?.name;
      };
      assert.equal(await where("L1"), "Training");
      assert.equal(await where("L2"), "Kickoff", "no stage: the first one");
      assert.equal(await where("L3"), "Go live");

      assert.ok((await undoImport(layoutBook, importId)).ok);
      const restored = await boardStages(layoutBook, "onboarding");
      assert.deepEqual(
        restored.map((stage) => [stage.id, stage.name, stage.position, stage.kind]),
        before.map((stage) => [stage.id, stage.name, stage.position, stage.kind]),
        "same stages, ids, and order as before",
      );
    } finally {
      await deleteWorkspace(layoutBook);
    }
  });

  test("a board with deals keeps its stages: the file's are added instead", async () => {
    const busyBook = await openBook("Busy Layout Book");
    try {
      await importRows(busyBook, [{ line: 2, name: "Old", email: "old@busy.ca", dealTitle: "Existing", stage: "New" }], { duplicates: "fill", source: "first.csv", deals: { board: "sales", stageMap: {} } });
      const importId = await startImport(busyBook, "second.csv");
      await importRows(busyBook, [{ line: 2, name: "New", email: "new@busy.ca", dealTitle: "Fresh", stage: "Scoping" }], { duplicates: "fill", source: "second.csv", deals: { board: "sales", stageMap: {}, layout: ["Scoping", "Build"] }, importId });
      assert.deepEqual((await salesBoard(busyBook)).map((stage) => stage.name), ["New", "Talking", "Proposal", "Scoping", "Build", "Won", "Lost"]);
    } finally {
      await deleteWorkspace(busyBook);
    }
  });

  test("a stage an automation points at is kept, after the file's", async () => {
    const ruleBook = await openBook("Rule Layout Book");
    try {
      const talking = (await salesBoard(ruleBook)).find((stage) => stage.name === "Talking")!;
      await db.insert(automations).values({ workspaceId: ruleBook, name: "Keep me", triggerKind: "stage", stageId: talking.id, subject: "Hi", body: "Hello", delayHours: 0 });
      const importId = await startImport(ruleBook, "rule.csv");
      await importRows(ruleBook, [{ line: 2, name: "R", email: "r@rule.ca", dealTitle: "R1", stage: "Intro" }], { duplicates: "fill", source: "rule.csv", deals: { board: "sales", stageMap: {}, layout: ["Intro", "Close"] }, importId });
      assert.deepEqual((await salesBoard(ruleBook)).map((stage) => stage.name), ["Intro", "Close", "Talking", "Won", "Lost"]);
    } finally {
      await deleteWorkspace(ruleBook);
    }
  });

  test("import records are deleted after 24 hours and drop out of the history", async () => {
    const importId = await startImport(book, "old.csv");
    await importRows(book, [{ line: 2, name: "Old Row", email: "old@purge.ca" }], { duplicates: "fill", source: "old.csv", deals: null, importId });
    assert.ok((await recentImports(book)).some((row) => row.id === importId));

    const later = new Date(Date.now() + 25 * 60 * 60 * 1000);
    assert.equal((await recentImports(book, later)).some((row) => row.id === importId), false);
    assert.ok((await purgeOldImports(later)) >= 1);
    assert.equal((await db.select().from(imports).where(eq(imports.id, importId))).length, 0);
  });

  test("mail search matches every word in subject, addresses, or text, case and wildcards aside", async () => {
    await db.insert(messages).values([
      { workspaceId: book, direction: "in", fromAddress: "Ada <ada@search.ca>", toAddress: "me@book.ca", subject: "Quote for the office", body: "Floor plan attached.", attachments: [{ name: "plan.png", size: 1200, type: "image/png" }] },
      { workspaceId: book, direction: "in", fromAddress: "Ben <ben@search.ca>", toAddress: "me@book.ca", subject: "Lunch", body: "Thursday? 100% free." },
      { workspaceId: book, direction: "in", fromAddress: "Cy <cy@search.ca>", toAddress: "me@book.ca", subject: "Invoice", body: "For the quote." },
    ]);
    const subjects = async (query: string) => (await listMessages(book, "in", 100, query)).map((letter) => letter.subject).sort();
    assert.deepEqual(await subjects("QUOTE"), ["Invoice", "Quote for the office"]);
    assert.deepEqual(await subjects("quote floor"), ["Quote for the office"]);
    assert.deepEqual(await subjects("ben@search"), ["Lunch"]);
    assert.deepEqual(await subjects("100%"), ["Lunch"]);
    assert.deepEqual(await subjects("1_0"), []);
    const [quote] = await listMessages(book, "in", 100, "office");
    assert.equal(quote.attachmentCount, 1);
  });
});
