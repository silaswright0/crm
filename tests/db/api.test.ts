import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiKeys, people, users, workspaces } from "@/lib/db/schema";
import { seedWorkspace } from "@/lib/db/seed";
import { deleteWorkspace } from "@/lib/account";
import { mintApiKey, revokeApiKey } from "@/lib/api/keys";
import { handleApi } from "@/lib/api/rest";

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test replies are read loosely
type Json = Record<string, any>;

type Book = { id: string; userId: string; key: string; keyId: string };

async function openBook(name: string, plan: "free" | "pro"): Promise<Book> {
  const [workspace] = await db.insert(workspaces).values({ name, plan }).returning({ id: workspaces.id });
  const [user] = await db
    .insert(users)
    .values({ name, email: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}@example.test`, passwordHash: "x", workspaceId: workspace.id })
    .returning({ id: users.id });
  await seedWorkspace(db, workspace.id);
  const minted = await mintApiKey(workspace.id, user.id, "Tests");
  assert.ok(minted.ok);
  return { id: workspace.id, userId: user.id, key: minted.key, keyId: minted.id };
}

async function call(key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const response = await handleApi(request, path.split("?")[0].split("/").filter(Boolean));
  return { status: response.status, headers: response.headers, json: (await response.json()) as Json };
}

describe("REST API", { skip }, () => {
  let pro: Book;
  let free: Book;

  before(async () => {
    pro = await openBook("Api Pro", "pro");
    free = await openBook("Api Free", "free");
  });

  after(async () => {
    if (pro) await deleteWorkspace(pro.id);
    if (free) await deleteWorkspace(free.id);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("a key opens its own book, and records when it was used", async () => {
    const me = await call(pro.key, "GET", "/me");
    assert.equal(me.status, 200);
    assert.equal(me.json.data.workspace.id, pro.id);
    const [row] = await db.select({ lastUsedAt: apiKeys.lastUsedAt }).from(apiKeys).where(eq(apiKeys.id, pro.keyId));
    assert.ok(row.lastUsedAt);
  });

  test("no key, a bad key, and a Free book are refused", async () => {
    assert.equal((await call(null, "GET", "/people")).status, 401);
    assert.equal((await call(`mlk_${"0".repeat(64)}`, "GET", "/people")).status, 401);
    const freeCall = await call(free.key, "GET", "/people");
    assert.equal(freeCall.status, 403);
    assert.equal(freeCall.json.error.code, "plan_required");
  });

  test("people: create, read, update, list with pagination", async () => {
    const created = await call(pro.key, "POST", "/people", { name: "Api Person", email: "API@example.test" });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.email, "api@example.test");
    const id = created.json.data.id;

    const patched = await call(pro.key, "PATCH", `/people/${id}`, { phone: "416 555 0100" });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.data.phone, "416 555 0100");
    assert.equal(patched.json.data.name, "Api Person");

    const page = await call(pro.key, "GET", "/people?limit=1&offset=0");
    assert.equal(page.json.data.length, 1);
    assert.equal(page.json.pagination.limit, 1);
    assert.ok(page.json.pagination.total >= 2);
    assert.equal(page.json.pagination.nextOffset, 1);
  });

  test("cards: create in a stage, move, delete", async () => {
    const pipelines = await call(pro.key, "GET", "/pipelines");
    const [first, second] = pipelines.json.data[0].stages;
    const created = await call(pro.key, "POST", "/cards", { stageId: first.id, title: "Api card", organization: "Api Org", value: 250 });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.valueCents, 25000);
    const moved = await call(pro.key, "POST", `/cards/${created.json.data.id}/move`, { stageId: second.id });
    assert.equal(moved.json.data.stageId, second.id);
    const sales = await call(pro.key, "GET", "/cards?pipeline=sales&limit=500");
    assert.ok(sales.json.data.some((card: { id: string; pipeline: string }) => card.id === created.json.data.id && card.pipeline === "sales"));
    assert.equal((await call(pro.key, "DELETE", `/cards/${created.json.data.id}`)).status, 200);
    assert.equal((await call(pro.key, "GET", `/cards/${created.json.data.id}`)).status, 404);
  });

  test("another book's records are not found, whatever the id", async () => {
    const [person] = await db.select().from(people).where(eq(people.workspaceId, free.id)).limit(1);
    const peek = await call(pro.key, "GET", `/people/${person.id}`);
    assert.equal(peek.status, 404);
    const poke = await call(pro.key, "PATCH", `/people/${person.id}`, { name: "Taken" });
    assert.equal(poke.status, 404);
  });

  test("bad requests get clear errors", async () => {
    assert.equal((await call(pro.key, "GET", "/nope")).status, 404);
    const wrongMethod = await call(pro.key, "PUT", "/people");
    assert.equal(wrongMethod.status, 405);
    assert.match(wrongMethod.headers.get("allow") ?? "", /GET/);
    assert.equal((await call(pro.key, "POST", "/people", "{not json")).json.error.code, "invalid_json");
    assert.equal((await call(pro.key, "POST", "/people", "name=x", { "content-type": "text/plain" })).status, 415);
    const invalid = await call(pro.key, "POST", "/people", { name: "" });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.error.code, "invalid_request");
    assert.equal((await call(pro.key, "GET", "/people/not-an-id")).status, 400);
    assert.equal((await call(pro.key, "GET", "/cards?pipeline=nope")).status, 400);
  });

  test("a revoked key stops working at once", async () => {
    assert.ok(await revokeApiKey(pro.id, pro.keyId));
    assert.equal((await call(pro.key, "GET", "/me")).status, 401);
  });
});
