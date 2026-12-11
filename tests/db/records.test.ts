import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, cards, messages, nextActions, organizations, people, pipelines, stages, users, workspaces } from "@/lib/db/schema";
import { deleteWorkspace } from "@/lib/account";
import { seedWorkspace } from "@/lib/db/seed";
import * as book from "@/lib/book";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

const stamp = Date.now();

async function openBook(name: string) {
  const [workspace] = await db.insert(workspaces).values({ name }).returning({ id: workspaces.id });
  await db.insert(users).values({ name, email: `${name.toLowerCase().replace(/\W+/g, "-")}-${stamp}@example.test`, passwordHash: "x", workspaceId: workspace.id });
  await seedWorkspace(db, workspace.id, { sample: false });
  return workspace.id;
}

describe("editing, deleting and merging people and organizations", { skip }, () => {
  let bookId: string;
  let otherId: string;
  let pipelineId: string;
  let stageId: string;

  async function org(name: string, domain: string | null = null) {
    const [row] = await db.insert(organizations).values({ workspaceId: bookId, name, domain }).returning();
    return row;
  }

  async function person(name: string, fields: { email?: string; organizationId?: string } = {}) {
    const [row] = await db
      .insert(people)
      .values({ workspaceId: bookId, name, email: fields.email ?? null, organizationId: fields.organizationId ?? null })
      .returning();
    return row;
  }

  async function card(organizationId: string, personId: string | null, title: string) {
    const [row] = await db.insert(cards).values({ workspaceId: bookId, pipelineId, stageId, organizationId, personId, title }).returning();
    return row;
  }

  before(async () => {
    bookId = await openBook("Records Book");
    otherId = await openBook("Records Other");
    const [pipeline] = await db.select().from(pipelines).where(and(eq(pipelines.workspaceId, bookId), eq(pipelines.kind, "sales")));
    pipelineId = pipeline.id;
    const [stage] = await db.select().from(stages).where(eq(stages.pipelineId, pipelineId)).orderBy(stages.position).limit(1);
    stageId = stage.id;
  });

  after(async () => {
    if (bookId) await deleteWorkspace(bookId);
    if (otherId) await deleteWorkspace(otherId);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("one field saves at a time, checked like a full save", async () => {
    const acme = await org(`Acme ${stamp}`);
    const ada = await person("Ada", { email: `ada-${stamp}@example.test` });
    const grace = await person("Grace");

    assert.ok((await book.updatePersonField(bookId, grace.id, "title", "Admiral")).ok);
    assert.ok((await book.updatePersonField(bookId, grace.id, "organizationId", acme.id)).ok);
    const [saved] = await db.select().from(people).where(eq(people.id, grace.id));
    assert.equal(saved.title, "Admiral");
    assert.equal(saved.organizationId, acme.id);
    assert.equal(saved.name, "Grace", "other fields are left alone");

    const blank = await book.updatePersonField(bookId, grace.id, "name", "  ");
    assert.equal(!blank.ok && blank.code, "invalid");
    const notAField = await book.updatePersonField(bookId, grace.id, "workspaceId", otherId);
    assert.equal(!notAField.ok && notAField.code, "invalid");

    const taken = await book.updatePersonField(bookId, grace.id, "email", `ADA-${stamp}@example.test`);
    assert.equal(!taken.ok && taken.code, "duplicate");
    assert.deepEqual(!taken.ok && taken.other, { id: ada.id, name: "Ada" });
    assert.ok((await book.updatePersonField(bookId, ada.id, "email", `ada-${stamp}@example.test`)).ok, "a person keeps their own email");
    const twin = await person("Ada Twin", { email: `ada-${stamp}@example.test` });
    assert.ok((await book.updatePersonField(bookId, twin.id, "title", "Twin")).ok, "a duplicate already on the book does not block other fields");

    const [elsewhere] = await db.insert(organizations).values({ workspaceId: otherId, name: "Elsewhere" }).returning();
    const across = await book.updatePersonField(bookId, grace.id, "organizationId", elsewhere.id);
    assert.equal(!across.ok && across.code, "missing");
    assert.equal(!(await book.updatePersonField(otherId, grace.id, "title", "x")).ok, true, "another book cannot edit this person");

    assert.ok((await book.updateOrganizationField(bookId, acme.id, "domain", "https://acme.example/")).ok);
    const [cleaned] = await db.select().from(organizations).where(eq(organizations.id, acme.id));
    assert.equal(cleaned.domain, "acme.example");
    const badDomain = await book.updateOrganizationField(bookId, acme.id, "domain", "not a domain");
    assert.equal(!badDomain.ok && badDomain.code, "invalid");

    const added = await book.createPerson(bookId, { name: "Linus", email: "", organizationId: acme.id });
    assert.ok(added.ok);
    const [linus] = await db.select().from(people).where(eq(people.id, added.data.id));
    assert.equal(linus.organizationId, acme.id);
    const addedAcross = await book.createPerson(bookId, { name: "Nope", email: "", organizationId: elsewhere.id });
    assert.equal(!addedAcross.ok && addedAcross.code, "missing");
  });

  test("deleting a person keeps their cards, card notes and letters", async () => {
    const shop = await org(`Shop ${stamp}`);
    const gone = await person("Gone Person", { email: `gone-${stamp}@example.test`, organizationId: shop.id });
    const theirCard = await card(shop.id, gone.id, "Their deal");
    await db.insert(activities).values([
      { workspaceId: bookId, personId: gone.id, kind: "note", body: "Only on the person." },
      { workspaceId: bookId, personId: gone.id, cardId: theirCard.id, organizationId: shop.id, kind: "note", body: "On the card." },
    ]);
    await db.insert(nextActions).values([
      { workspaceId: bookId, personId: gone.id, text: "Call them", dueOn: "2030-01-01" },
      { workspaceId: bookId, personId: gone.id, cardId: theirCard.id, text: "Send quote", dueOn: "2030-01-01" },
    ]);
    const [letter] = await db
      .insert(messages)
      .values({ workspaceId: bookId, direction: "out", fromAddress: "me@example.test", toAddress: gone.email as string, subject: "Hi", body: "Hi", personId: gone.id })
      .returning();

    const footprint = await book.personFootprint(bookId, gone.id);
    assert.deepEqual(footprint, { cards: 1, notes: 1, nextSteps: 1, messages: 1 });
    assert.equal((await book.deletePerson(otherId, gone.id)).ok, false, "another book cannot delete them");

    const removed = await book.deletePerson(bookId, gone.id);
    assert.ok(removed.ok);
    assert.equal((await db.select().from(people).where(eq(people.id, gone.id))).length, 0);
    const [keptCard] = await db.select().from(cards).where(eq(cards.id, theirCard.id));
    assert.equal(keptCard.personId, null);
    const notes = await db.select({ body: activities.body, personId: activities.personId }).from(activities).where(eq(activities.cardId, theirCard.id));
    assert.deepEqual(notes, [{ body: "On the card.", personId: null }]);
    assert.equal((await db.select().from(activities).where(eq(activities.body, "Only on the person."))).length, 0);
    const steps = await db.select({ text: nextActions.text }).from(nextActions).where(eq(nextActions.cardId, theirCard.id));
    assert.deepEqual(steps, [{ text: "Send quote" }]);
    const [keptLetter] = await db.select().from(messages).where(eq(messages.id, letter.id));
    assert.equal(keptLetter.personId, null);
  });

  test("an organization with cards cannot be deleted; one without keeps its people", async () => {
    const busy = await org(`Busy ${stamp}`);
    await card(busy.id, null, "Keeps it busy");
    assert.deepEqual(await book.organizationFootprint(bookId, busy.id), { cards: 1, people: 0, notes: 0, nextSteps: 0 });
    const refused = await book.deleteOrganization(bookId, busy.id);
    assert.equal(!refused.ok && refused.code, "busy");
    assert.equal((await db.select().from(organizations).where(eq(organizations.id, busy.id))).length, 1);

    const quiet = await org(`Quiet ${stamp}`);
    const member = await person("Member", { organizationId: quiet.id });
    await db.insert(activities).values([
      { workspaceId: bookId, organizationId: quiet.id, kind: "note", body: "Only on the org." },
      { workspaceId: bookId, organizationId: quiet.id, personId: member.id, kind: "note", body: "On the member too." },
    ]);
    const removed = await book.deleteOrganization(bookId, quiet.id);
    assert.ok(removed.ok);
    const [stays] = await db.select().from(people).where(eq(people.id, member.id));
    assert.equal(stays.organizationId, null);
    const memberNotes = await db.select({ body: activities.body }).from(activities).where(eq(activities.personId, member.id));
    assert.deepEqual(memberNotes, [{ body: "On the member too." }]);
    assert.equal((await db.select().from(activities).where(eq(activities.body, "Only on the org."))).length, 0);
  });

  test("merging people moves everything to the one that stays, with the chosen values", async () => {
    const firm = await org(`Firm ${stamp}`);
    const keep = await person("Jane Doe", { email: `jane-${stamp}@example.test` });
    const drop = await person("Jane D.", { email: `jane-${stamp}@example.test`, organizationId: firm.id });
    const dropCard = await card(firm.id, drop.id, "Jane's deal");
    await db.insert(activities).values({ workspaceId: bookId, personId: drop.id, kind: "note", body: "Met at the fair." });
    await db.insert(messages).values({ workspaceId: bookId, direction: "in", fromAddress: drop.email as string, toAddress: "me@example.test", subject: "Re", body: "Yes", personId: drop.id });

    const likely = await book.likelyDuplicates(bookId, "person", keep.id);
    assert.deepEqual(likely.map((row) => row.id), [drop.id]);

    const across = await book.mergePeople(otherId, { keepId: keep.id, dropId: drop.id, name: "x", email: "", phone: "", title: "", organizationId: null });
    assert.equal(across.ok, false, "another book cannot merge them");
    const same = await book.mergePeople(bookId, { keepId: keep.id, dropId: keep.id, name: "x", email: "", phone: "", title: "", organizationId: null });
    assert.equal(same.ok, false, "a record cannot merge with itself");

    const merged = await book.mergePeople(bookId, {
      keepId: keep.id,
      dropId: drop.id,
      name: "Jane Doe",
      email: `jane-${stamp}@example.test`,
      phone: "",
      title: "Owner",
      organizationId: firm.id,
    });
    assert.ok(merged.ok, merged.ok ? "" : merged.error);
    assert.equal((await db.select().from(people).where(eq(people.id, drop.id))).length, 0);
    const [kept] = await db.select().from(people).where(eq(people.id, keep.id));
    assert.equal(kept.organizationId, firm.id);
    assert.equal(kept.title, "Owner");
    const [movedCard] = await db.select().from(cards).where(eq(cards.id, dropCard.id));
    assert.equal(movedCard.personId, keep.id);
    const keptNotes = (await db.select({ body: activities.body }).from(activities).where(eq(activities.personId, keep.id))).map((row) => row.body);
    assert.ok(keptNotes.includes("Met at the fair."));
    assert.ok(keptNotes.some((body) => body.startsWith("Merged with Jane D.")));
    const keptMail = await db.select().from(messages).where(eq(messages.personId, keep.id));
    assert.equal(keptMail.length, 1);
  });

  test("merging organizations moves cards and people, so the duplicate can go", async () => {
    const keep = await org(`Northwind ${stamp}`, `northwind-${stamp}.example`);
    const drop = await org(`Northwind Ltd ${stamp}`, `northwind-${stamp}.example`);
    const member = await person("Nora", { organizationId: drop.id });
    const dropCard = await card(drop.id, member.id, "Northwind order");

    assert.deepEqual((await book.likelyDuplicates(bookId, "organization", keep.id)).map((row) => row.id), [drop.id]);
    const merged = await book.mergeOrganizations(bookId, { keepId: keep.id, dropId: drop.id, name: `Northwind ${stamp}`, domain: `northwind-${stamp}.example`, industry: "Shipping" });
    assert.ok(merged.ok, merged.ok ? "" : merged.error);
    assert.equal((await db.select().from(organizations).where(eq(organizations.id, drop.id))).length, 0);
    const [movedCard] = await db.select().from(cards).where(eq(cards.id, dropCard.id));
    assert.equal(movedCard.organizationId, keep.id);
    const [movedMember] = await db.select().from(people).where(eq(people.id, member.id));
    assert.equal(movedMember.organizationId, keep.id);
    const [kept] = await db.select().from(organizations).where(eq(organizations.id, keep.id));
    assert.equal(kept.industry, "Shipping");

    const bad = await book.mergeOrganizations(bookId, { keepId: keep.id, dropId: crypto.randomUUID(), name: "x", domain: "", industry: "" });
    assert.equal(!bad.ok && bad.code, "missing");
  });
  test("list actions change or delete many at once, only on this book", async () => {
    const target = await org(`Target ${stamp}`);
    const one = await person("Bulk One");
    const two = await person("Bulk Two");
    const [stranger] = await db.insert(people).values({ workspaceId: otherId, name: "Not ours" }).returning();

    const moved = await book.setPeopleOrganization(bookId, [one.id, two.id, stranger.id, one.id], target.id);
    assert.ok(moved.ok);
    assert.equal(moved.data.updated, 2, "the other book's person is left alone");
    const [strangerAfter] = await db.select().from(people).where(eq(people.id, stranger.id));
    assert.equal(strangerAfter.organizationId, null);
    const cleared = await book.setPeopleOrganization(bookId, [one.id], null);
    assert.ok(cleared.ok);
    assert.equal((await db.select().from(people).where(eq(people.id, one.id)))[0].organizationId, null);

    const [elsewhere] = await db.insert(organizations).values({ workspaceId: otherId, name: "Their org" }).returning();
    const across = await book.setPeopleOrganization(bookId, [one.id], elsewhere.id);
    assert.equal(!across.ok && across.code, "missing");
    assert.equal(!(await book.setPeopleOrganization(bookId, [], null)).ok, true, "an empty list is refused");
    assert.equal(!(await book.setPeopleOrganization(bookId, ["not-an-id"], null)).ok, true, "a bad id is refused");
    const tooMany = Array.from({ length: book.BULK_MAX + 1 }, () => crypto.randomUUID());
    assert.equal(!(await book.deletePeople(bookId, tooMany)).ok, true, "too many at once is refused");

    const removed = await book.deletePeople(bookId, [one.id, two.id, stranger.id]);
    assert.ok(removed.ok);
    assert.equal(removed.data.deleted, 2);
    assert.equal((await db.select().from(people).where(eq(people.id, stranger.id))).length, 1);

    const withCards = await org(`Carded ${stamp}`);
    await card(withCards.id, null, "Holds it");
    const empty = await org(`Empty ${stamp}`);
    const industry = await book.setOrganizationsIndustry(bookId, [withCards.id, empty.id, elsewhere.id], "  Retail ");
    assert.ok(industry.ok);
    assert.equal(industry.data.updated, 2);
    assert.equal((await db.select().from(organizations).where(eq(organizations.id, empty.id)))[0].industry, "Retail");
    assert.equal((await db.select().from(organizations).where(eq(organizations.id, elsewhere.id)))[0].industry, null);

    const orgsGone = await book.deleteOrganizations(bookId, [withCards.id, empty.id, elsewhere.id]);
    assert.ok(orgsGone.ok);
    assert.deepEqual(orgsGone.data, { deleted: 1, kept: 1 });
    assert.equal((await db.select().from(organizations).where(eq(organizations.id, withCards.id))).length, 1);
    assert.equal((await db.select().from(organizations).where(eq(organizations.id, elsewhere.id))).length, 1);
  });
});
