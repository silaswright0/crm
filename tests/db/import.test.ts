import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, cards, checklistItems, nextActions, organizations, people, pipelines, stages, users, workspaces } from "@/lib/db/schema";
import { deleteWorkspace } from "@/lib/account";
import { importRows, type BookImportOptions } from "@/lib/import";
import { seedWorkspace } from "@/lib/db/seed";
import { stageKey } from "@/lib/import-deals";
import { recentImports, startImport, undoImport } from "@/lib/import-undo";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

async function openBook(name: string) {
  const [workspace] = await db.insert(workspaces).values({ name }).returning({ id: workspaces.id });
  await db.insert(users).values({ name, email: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}@example.test`, passwordHash: "x", workspaceId: workspace.id });
  await seedWorkspace(db, workspace.id, { sample: false });
  return workspace.id;
}

const options = (duplicates: BookImportOptions["duplicates"], source = "x.csv"): BookImportOptions => ({ duplicates, source, deals: null });

describe("importing people, organizations, and deals", { skip }, () => {
  let book: string;
  let other: string;

  before(async () => {
    book = await openBook("Import Book");
    other = await openBook("Import Other");
  });

  after(async () => {
    if (book) await deleteWorkspace(book);
    if (other) await deleteWorkspace(other);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("adds people, their organizations, notes for extra columns, and combines repeats", async () => {
    const summary = await importRows(
      book,
      [
        { line: 2, name: "Jane Doe", email: "JANE@acme.ca", organization: "Acme Bakery", organizationDomain: "https://acme.ca", note: "City: Toronto" },
        { line: 3, name: "Jane D.", email: "jane@acme.ca", phone: "416 555 0100" },
        { line: 4, firstName: "Bob", lastName: "Ray", organization: "acme bakery" },
        { line: 5, phone: "555" },
      ],
      options("fill", "contacts.csv"),
    );
    assert.equal(summary.people.created, 2);
    assert.equal(summary.merged, 1);
    assert.equal(summary.organizations.created, 1);
    assert.deepEqual(summary.problems, [{ line: 5, reason: "No name, email, or organization" }]);

    const rows = await db.select().from(people).where(eq(people.workspaceId, book));
    const jane = rows.find((row) => row.email === "jane@acme.ca");
    assert.equal(jane?.phone, "416 555 0100");
    const [org] = await db.select().from(organizations).where(eq(organizations.workspaceId, book));
    assert.equal(org.domain, "acme.ca");
    assert.ok(rows.every((row) => row.organizationId === org.id));
    const notes = await db.select().from(activities).where(and(eq(activities.personId, jane!.id), eq(activities.kind, "note")));
    assert.match(notes[0].body, /City: Toronto/);
  });

  test("duplicates: fill never overwrites, overwrite does, skip leaves them", async () => {
    const fill = await importRows(book, [{ line: 2, name: "Jane Doe", email: "jane@acme.ca", phone: "999", title: "Owner" }], options("fill"));
    assert.equal(fill.people.updated, 1);
    let [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    assert.equal(jane.phone, "416 555 0100");
    assert.equal(jane.title, "Owner");

    const skipped = await importRows(book, [{ line: 2, name: "Jane", email: "jane@acme.ca", phone: "111" }], options("skip"));
    assert.equal(skipped.people.skipped, 1);

    await importRows(book, [{ line: 2, name: "Jane Doe", email: "jane@acme.ca", phone: "111" }], options("overwrite"));
    [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    assert.equal(jane.phone, "111");
  });

  test("another book's records are never matched or changed", async () => {
    const summary = await importRows(other, [{ line: 2, name: "Jane Doe", email: "jane@acme.ca", organization: "Acme Bakery" }], options("overwrite"));
    assert.equal(summary.people.created, 1);
    assert.equal(summary.organizations.created, 1);
    const [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    assert.equal(jane.phone, "111");
  });

  test("organizations match by website, then by name unless the websites disagree", async () => {
    const summary = await importRows(
      book,
      [
        { line: 2, organization: "Acme", organizationDomain: "www.acme.ca", industry: "Food" },
        { line: 3, organization: "Acme Bakery", organizationDomain: "other.ca" },
        { line: 4, organization: "Zed Studio" },
      ],
      options("fill", "orgs.csv"),
    );
    assert.equal(summary.organizations.updated, 1);
    assert.equal(summary.organizations.created, 2);
    const rows = await db.select().from(organizations).where(eq(organizations.workspaceId, book));
    assert.equal(rows.find((row) => row.domain === "acme.ca")?.industry, "Food");
    assert.equal(rows.length, 3);
  });
  async function salesStages(workspaceId: string) {
    const rows = await db
      .select({ id: stages.id, name: stages.name, board: pipelines.kind })
      .from(stages)
      .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
      .where(eq(stages.workspaceId, workspaceId));
    return Object.fromEntries(rows.map((row) => [`${row.board}:${row.name}`, row.id]));
  }

  test("deals: linked to their organization and person, staged as matched, dated, with next steps", async () => {
    const stage = await salesStages(book);
    const summary = await importRows(
      book,
      [
        { line: 2, name: "Jane Doe", email: "jane@acme.ca", organization: "Acme Bakery", dealTitle: "Spring catering", dealValue: "$1,200", stage: "Proposal Made", nextStep: "Send the quote", nextStepDue: "2026-12-15", createdDate: "2026-09-01", lastActivity: "2026-10-01", note: "Source: fair" },
        { line: 3, name: "Pat Lin", email: "pat@lin-design.ca", dealValue: "500", status: "won" },
        { line: 4, name: "Sam Lee", email: "sam@gmail.com", stage: "Setup", board: "Onboarding" },
        { line: 5, name: "Jane Doe", email: "jane@acme.ca", organization: "Acme Bakery", dealTitle: "spring catering", dealValue: "1300" },
      ],
      { duplicates: "fill", source: "deals.csv", deals: { board: "sales", stageMap: { [stageKey("sales", "Proposal Made")]: stage["sales:Proposal"] } } },
    );
    assert.equal(summary.deals.created, 3);
    assert.equal(summary.merged, 2, "the repeated person and the repeated deal");
    assert.equal(summary.nextActions, 1);
    assert.deepEqual(summary.problems, []);

    const rows = await db.select().from(cards).where(eq(cards.workspaceId, book));
    const catering = rows.find((row) => row.title === "Spring catering")!;
    assert.equal(catering.stageId, stage["sales:Proposal"]);
    assert.equal(catering.valueCents, 120000);
    assert.equal(catering.createdAt.toISOString().slice(0, 10), "2026-09-01");
    assert.equal(catering.updatedAt.toISOString().slice(0, 10), "2026-10-01", "the old last activity keeps it quiet");
    const [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    assert.equal(catering.personId, jane.id);
    assert.equal(catering.organizationId, jane.organizationId);
    const [step] = await db.select().from(nextActions).where(eq(nextActions.cardId, catering.id));
    assert.equal(step.text, "Send the quote");
    assert.equal(step.dueOn, "2026-12-15");
    const notes = await db.select().from(activities).where(and(eq(activities.cardId, catering.id), eq(activities.kind, "note")));
    assert.match(notes[0].body, /Source: fair/);

    const won = rows.find((row) => row.stageId === stage["sales:Won"])!;
    const [lin] = await db.select().from(organizations).where(eq(organizations.id, won.organizationId));
    assert.equal(lin.domain, "lin-design.ca", "no organization: the work email's domain");
    assert.equal(won.title, "lin-design.ca");

    const onboarding = rows.find((row) => row.stageId === stage["onboarding:Setup"])!;
    const [samOrg] = await db.select().from(organizations).where(eq(organizations.id, onboarding.organizationId));
    assert.equal(samOrg.name, "Sam Lee", "a personal email: the person's name");
    assert.equal(onboarding.valueCents, null);
    const checklist = await db.select().from(checklistItems).where(eq(checklistItems.cardId, onboarding.id));
    assert.equal(checklist.length, 3);
  });

  test("deals already on the board: fill leaves the stage, overwrite moves it, skip leaves them; no repeat next steps", async () => {
    const stage = await salesStages(book);
    const row = { line: 2, organization: "Acme Bakery", dealTitle: "Spring catering", dealValue: "900", stage: "Talking", nextStep: "Send the quote", nextStepDue: "2026-12-15" };
    const deals = { board: "sales" as const, stageMap: { [stageKey("sales", "Talking")]: stage["sales:Talking"] } };

    const fill = await importRows(book, [row], { duplicates: "fill", source: "again.csv", deals });
    assert.equal(fill.deals.created, 0);
    assert.equal(fill.deals.unchanged, 1);
    assert.equal(fill.nextActions, 0);
    let [card] = await db.select().from(cards).where(and(eq(cards.workspaceId, book), eq(cards.title, "Spring catering")));
    assert.equal(card.stageId, stage["sales:Proposal"]);
    assert.equal(card.valueCents, 120000);

    const skipped = await importRows(book, [row], { duplicates: "skip", source: "again.csv", deals });
    assert.equal(skipped.deals.skipped, 1);

    const overwrite = await importRows(book, [row], { duplicates: "overwrite", source: "again.csv", deals });
    assert.equal(overwrite.deals.updated, 1);
    [card] = await db.select().from(cards).where(eq(cards.id, card.id));
    assert.equal(card.stageId, stage["sales:Talking"]);
    assert.equal(card.valueCents, 90000);
    const moves = await db.select().from(activities).where(and(eq(activities.cardId, card.id), eq(activities.kind, "stage_change")));
    assert.match(moves[0].body, /by an import from again\.csv/);
  });

  test("a stage id from another book is never used", async () => {
    const theirs = await salesStages(other);
    const summary = await importRows(
      book,
      [{ line: 2, organization: "Zed Studio", dealTitle: "Refit", stage: "Something" }],
      { duplicates: "fill", source: "x.csv", deals: { board: "sales", stageMap: { [stageKey("sales", "Something")]: theirs["sales:Talking"] } } },
    );
    assert.equal(summary.deals.created, 1);
    const mine = await salesStages(book);
    const [card] = await db.select().from(cards).where(and(eq(cards.workspaceId, book), eq(cards.title, "Refit")));
    assert.equal(card.stageId, mine["sales:New"]);
  });
  test("undo removes what an import added, keeps what was worked on since, and its notes on records already there", async () => {
    const stage = await salesStages(book);
    const importId = await startImport(book, "undo-me.csv");
    const summary = await importRows(
      book,
      [
        { line: 2, name: "Undo One", email: "one@undo-co.ca", organization: "Undo Co", dealTitle: "Undo deal", dealValue: "100", stage: "Talking", nextStep: "Call" },
        { line: 3, name: "Undo Two", email: "two@undo-two.ca", organization: "Undo Two Inc" },
        { line: 4, name: "Jane Doe", email: "jane@acme.ca", note: "From the undo file" },
      ],
      { duplicates: "fill", source: "undo-me.csv", deals: { board: "sales", stageMap: { [stageKey("sales", "Talking")]: stage["sales:Talking"] } }, importId },
    );
    assert.equal(summary.people.created, 2);
    assert.equal(summary.deals.created, 1);

    const [history] = await recentImports(book);
    assert.equal(history.id, importId);
    assert.equal(history.summary.people.created, 2);
    assert.ok(history.undoableUntil);

    // Someone works on Undo Two after the import.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [two] = await db.select().from(people).where(eq(people.email, "two@undo-two.ca"));
    await db.update(people).set({ phone: "416", updatedAt: new Date(Date.now() + 60_000) }).where(eq(people.id, two.id));

    const result = await undoImport(book, importId);
    assert.ok(result.ok);
    assert.deepEqual(result.summary.removed, { deals: 1, people: 1, organizations: 1, notes: 1, nextActions: 0 });
    assert.deepEqual(result.summary.kept, { deals: 0, people: 1, organizations: 1 });

    assert.equal((await db.select().from(people).where(eq(people.email, "one@undo-co.ca"))).length, 0);
    assert.equal((await db.select().from(cards).where(and(eq(cards.workspaceId, book), eq(cards.title, "Undo deal")))).length, 0);
    assert.equal((await db.select().from(organizations).where(and(eq(organizations.workspaceId, book), eq(organizations.name, "Undo Co")))).length, 0);
    assert.equal((await db.select().from(people).where(eq(people.id, two.id))).length, 1, "worked on since: kept");
    assert.equal((await db.select().from(organizations).where(and(eq(organizations.workspaceId, book), eq(organizations.name, "Undo Two Inc")))).length, 1, "still holds a person: kept");
    const [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    const janeNotes = await db.select().from(activities).where(and(eq(activities.personId, jane.id), eq(activities.kind, "note")));
    assert.ok(janeNotes.every((note) => !note.body.includes("From the undo file")), "its note on someone already there is gone");
    assert.ok(janeNotes.length > 0, "earlier notes stay");

    const again = await undoImport(book, importId);
    assert.deepEqual(again, { ok: false, error: "That import was already undone." });
  });

  test("an import can only be undone by its own book, and only for a day", async () => {
    const importId = await startImport(book, "late.csv");
    await importRows(book, [{ line: 2, name: "Late Lee", email: "late@late.ca" }], { ...options("fill", "late.csv"), importId });
    assert.deepEqual(await undoImport(other, importId), { ok: false, error: "That import is not on this book." });
    const tomorrow = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const late = await undoImport(book, importId, tomorrow);
    assert.equal(late.ok, false);
    assert.equal((await db.select().from(people).where(eq(people.email, "late@late.ca"))).length, 1);
  });
});
