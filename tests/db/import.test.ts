import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, organizations, people, users, workspaces } from "@/lib/db/schema";
import { deleteWorkspace } from "@/lib/account";
import { importOrganizations, importPeople } from "@/lib/import";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

async function openBook(name: string) {
  const [workspace] = await db.insert(workspaces).values({ name }).returning({ id: workspaces.id });
  await db.insert(users).values({ name, email: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}@example.test`, passwordHash: "x", workspaceId: workspace.id });
  return workspace.id;
}

describe("importing people and organizations", { skip }, () => {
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
    const summary = await importPeople(
      book,
      [
        { line: 2, name: "Jane Doe", email: "JANE@acme.ca", organization: "Acme Bakery", organizationDomain: "https://acme.ca", note: "City: Toronto" },
        { line: 3, name: "Jane D.", email: "jane@acme.ca", phone: "416 555 0100" },
        { line: 4, firstName: "Bob", lastName: "Ray", organization: "acme bakery" },
        { line: 5, phone: "555" },
      ],
      { duplicates: "fill", source: "contacts.csv" },
    );
    assert.equal(summary.created, 2);
    assert.equal(summary.merged, 1);
    assert.equal(summary.organizationsCreated, 1);
    assert.deepEqual(summary.problems, [{ line: 5, reason: "No name or email" }]);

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
    const fill = await importPeople(book, [{ line: 2, name: "Jane Doe", email: "jane@acme.ca", phone: "999", title: "Owner" }], { duplicates: "fill", source: "x.csv" });
    assert.equal(fill.updated, 1);
    let [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    assert.equal(jane.phone, "416 555 0100");
    assert.equal(jane.title, "Owner");

    const skipped = await importPeople(book, [{ line: 2, name: "Jane", email: "jane@acme.ca", phone: "111" }], { duplicates: "skip", source: "x.csv" });
    assert.equal(skipped.skipped, 1);

    await importPeople(book, [{ line: 2, name: "Jane Doe", email: "jane@acme.ca", phone: "111" }], { duplicates: "overwrite", source: "x.csv" });
    [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    assert.equal(jane.phone, "111");
  });

  test("another book's records are never matched or changed", async () => {
    const summary = await importPeople(other, [{ line: 2, name: "Jane Doe", email: "jane@acme.ca", organization: "Acme Bakery" }], { duplicates: "overwrite", source: "x.csv" });
    assert.equal(summary.created, 1);
    assert.equal(summary.organizationsCreated, 1);
    const [jane] = await db.select().from(people).where(and(eq(people.workspaceId, book), eq(people.email, "jane@acme.ca")));
    assert.equal(jane.phone, "111");
  });

  test("organizations match by website, then by name unless the websites disagree", async () => {
    const summary = await importOrganizations(
      book,
      [
        { line: 2, name: "Acme", domain: "www.acme.ca", industry: "Food" },
        { line: 3, name: "Acme Bakery", domain: "other.ca" },
        { line: 4, name: "Zed Studio" },
      ],
      { duplicates: "fill", source: "orgs.csv" },
    );
    assert.equal(summary.updated, 1);
    assert.equal(summary.created, 2);
    const rows = await db.select().from(organizations).where(eq(organizations.workspaceId, book));
    assert.equal(rows.find((row) => row.domain === "acme.ca")?.industry, "Food");
    assert.equal(rows.length, 3);
  });
});
