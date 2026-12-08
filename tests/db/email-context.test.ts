import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { automations, messages, organizations, people, scheduledSends, users, workspaces } from "@/lib/db/schema";
import { deleteWorkspace } from "@/lib/account";
import { callTool, ToolError } from "@/lib/mcp/handlers";
import type { getEmailContext } from "@/lib/email-context";

type Context = Awaited<ReturnType<typeof getEmailContext>>;

// Needs a migrated, throwaway database: TEST_DATABASE_URL=postgres://... npm test
const skip = process.env.TEST_DATABASE_URL ? false : "set TEST_DATABASE_URL to run the database tests";

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

describe("email context for assistants", { skip }, () => {
  let book: string;
  let other: string;
  let janeId: string;
  let janeQuestion: string;

  before(async () => {
    const [workspace] = await db.insert(workspaces).values({ name: "Mail Context", plan: "pro" }).returning({ id: workspaces.id });
    book = workspace.id;
    const [stranger] = await db.insert(workspaces).values({ name: "Mail Other", plan: "pro" }).returning({ id: workspaces.id });
    other = stranger.id;
    await db.insert(users).values({ name: "Owner", email: `mail-context-${Date.now()}@example.test`, passwordHash: "x", workspaceId: book });
    const [acme] = await db.insert(organizations).values({ workspaceId: book, name: "Acme Bakery", domain: "acme.ca" }).returning({ id: organizations.id });
    const [jane] = await db.insert(people).values({ workspaceId: book, name: "Jane Doe", email: "jane@acme.ca", organizationId: acme.id }).returning({ id: people.id });
    janeId = jane.id;

    await db.insert(messages).values([
      { workspaceId: book, direction: "out", fromAddress: "me@book.test", toAddress: "jane@acme.ca", subject: "Spring order", body: "Hi Jane, here is the quote.", personId: jane.id, delivered: true, createdAt: hoursAgo(50) },
      {
        workspaceId: book,
        direction: "in",
        fromAddress: "Jane Doe <jane@acme.ca>",
        toAddress: "me@book.test",
        subject: "Re: Spring order",
        body: "Can we do 40 people instead?\n\nOn Mon, Bob wrote:\n> Hi Jane, here is the quote.",
        personId: jane.id,
        externalId: "INBOX:<q1@acme.ca>",
        createdAt: hoursAgo(5),
      },
      { workspaceId: book, direction: "in", fromAddress: "Sam <sam@newshop.ca>", toAddress: "me@book.test", subject: "Catering?", body: "Do you cater weddings?", createdAt: hoursAgo(30) },
      { workspaceId: book, direction: "in", fromAddress: "noreply@stripe.com", toAddress: "me@book.test", subject: "Receipt", body: "Thanks", createdAt: hoursAgo(2) },
      { workspaceId: book, direction: "in", fromAddress: "pat@answered.ca", toAddress: "me@book.test", subject: "Hello", body: "Hi", createdAt: hoursAgo(20) },
      { workspaceId: book, direction: "out", fromAddress: "me@book.test", toAddress: "pat@answered.ca", subject: "Re: Hello", body: "Hi Pat", delivered: true, createdAt: hoursAgo(19) },
      { workspaceId: other, direction: "in", fromAddress: "jane@acme.ca", toAddress: "x@other.test", subject: "Secret", body: "Other book", createdAt: hoursAgo(1) },
    ]);
    const [rule] = await db.insert(automations).values({ workspaceId: book, name: "Follow-up", triggerKind: "stage", subject: "Checking in", body: "Hi" }).returning({ id: automations.id });
    await db.insert(scheduledSends).values({ workspaceId: book, automationId: rule.id, toAddress: "jane@acme.ca", subject: "Checking in", body: "Hi", dueAt: new Date(Date.now() + 26 * 3_600_000) });

    const [question] = await db.select({ id: messages.id }).from(messages).where(eq(messages.subject, "Re: Spring order"));
    janeQuestion = question.id;
  });

  after(async () => {
    if (book) await deleteWorkspace(book);
    if (other) await deleteWorkspace(other);
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  test("a person's context has the conversation, the scheduled letter, and a threaded reply", async () => {
    const context = (await callTool(book, "get_email_context", { personId: janeId })) as Context;
    assert.equal(context.contact.person?.name, "Jane Doe");
    assert.equal(context.contact.organization?.name, "Acme Bakery");
    assert.equal(context.thread.length, 2);
    assert.equal(context.thread[1].text, "Can we do 40 people instead?");
    assert.equal(context.thread[1].quotedHistoryRemoved, true);
    assert.ok(!context.thread.some((letter) => letter.subject === "Secret"));
    assert.equal(context.insights.awaitingReply, true);
    assert.equal(context.insights.waitingHours, 5);
    assert.equal(context.scheduledLetters[0].subject, "Checking in");
    assert.ok(context.insights.notes.some((note) => note.includes("Checking in")));
    assert.ok(context.insights.notes.some((note) => note.includes("asks a question")));
    assert.equal(context.reply.to, "jane@acme.ca");
    assert.equal(context.reply.subject, "Re: Spring order");
    assert.equal(context.reply.replyToId, janeQuestion);
    assert.equal(context.reply.threads, true);
  });

  test("a stranger's context matches nothing on the book and says so", async () => {
    const context = (await callTool(book, "get_email_context", { email: "Sam <SAM@newshop.ca>" })) as Context;
    assert.equal(context.contact.onBook, false);
    assert.equal(context.contact.address, "sam@newshop.ca");
    assert.equal(context.thread.length, 1);
    assert.ok(context.insights.notes.some((note) => note.includes("not on the book")));
  });

  test("needing reply lists waiting senders, longest first, without robots or answered threads", async () => {
    const result = (await callTool(book, "list_letters_needing_reply", {})) as { letters: { address: string; onBook: boolean }[] };
    assert.deepEqual(
      result.letters.map((letter) => letter.address),
      ["sam@newshop.ca", "jane@acme.ca"],
    );
    const withRobots = (await callTool(book, "list_letters_needing_reply", { includeAutomated: true })) as { letters: { address: string }[] };
    assert.ok(withRobots.letters.some((letter) => letter.address === "noreply@stripe.com"));
  });

  test("search finds letters by text with an excerpt, and stays in the book", async () => {
    const found = (await callTool(book, "search_mail", { query: "40 people" })) as { subject: string; excerpt: string }[];
    assert.equal(found.length, 1);
    assert.match(found[0].excerpt, /40 people/);
    assert.equal(((await callTool(book, "search_mail", { query: "Secret" })) as unknown[]).length, 0);
    await assert.rejects(callTool(book, "search_mail", { query: "x" }), ToolError);
  });

  test("get_mail returns a whole letter and refuses another book's", async () => {
    const letter = (await callTool(book, "get_mail", { id: janeQuestion })) as { newText: string; canThreadReply: boolean };
    assert.equal(letter.newText, "Can we do 40 people instead?");
    assert.equal(letter.canThreadReply, true);
    await assert.rejects(callTool(other, "get_mail", { id: janeQuestion }), (error: ToolError) => error.code === "missing");
  });
  test("list_mail_subjects is one line per letter, paged, filtered, and stays in the book", async () => {
    type Index = { detail: string; total: number; offset: number; nextOffset: number | null; columns: string; rows: string[] };
    const all = (await callTool(book, "list_mail_subjects", {})) as Index;
    assert.equal(all.detail, "subjects");
    assert.ok(all.total >= 3);
    assert.equal(all.rows.length, all.total);
    assert.equal(all.rows[0].split(" | ").length, 5);
    assert.ok(all.rows.every((row) => !row.includes("here is the quote")));

    const first = (await callTool(book, "list_mail_subjects", { limit: 1 })) as Index;
    assert.equal(first.rows.length, 1);
    assert.equal(first.nextOffset, 1);
    const second = (await callTool(book, "list_mail_subjects", { limit: 1, offset: 1 })) as Index;
    assert.notEqual(second.rows[0], first.rows[0]);

    const jane = (await callTool(book, "list_mail_subjects", { address: "acme.ca", subject: "spring" })) as Index;
    assert.ok(jane.rows.length >= 2 && jane.rows.every((row) => /spring order/i.test(row)));
    const sent = (await callTool(book, "list_mail_subjects", { box: "out" })) as Index;
    assert.ok(sent.rows.every((row) => row.includes(" | out | ")));
    const recent = (await callTool(book, "list_mail_subjects", { since: hoursAgo(49).toISOString() })) as Index;
    assert.ok(recent.total < all.total);

    assert.ok(((await callTool(other, "list_mail_subjects", {})) as Index).rows.every((row) => !/spring order/i.test(row)));
    await assert.rejects(callTool(book, "list_mail_subjects", { since: "last week" }), (error: ToolError) => error.code === "invalid");
  });

  test("list_mail detail levels trade size for content", async () => {
    type Page = { letters: Record<string, unknown>[] };
    const readable = (await callTool(book, "list_mail", { personId: janeId })) as Page & { detail: string };
    assert.equal(readable.detail, "readable");
    assert.ok(readable.letters.every((letter) => typeof letter.text === "string" && !("body" in letter)));
    const snippets = (await callTool(book, "list_mail", { personId: janeId, detail: "snippet" })) as Page;
    assert.ok(snippets.letters.every((letter) => typeof letter.snippet === "string"));
    const full = (await callTool(book, "list_mail", { personId: janeId, detail: "full", limit: 99 })) as Page;
    assert.ok(full.letters.length <= 25 && full.letters.every((letter) => typeof letter.body === "string"));
    await assert.rejects(callTool(book, "list_mail", { detail: "everything" }), ToolError);
  });
});
