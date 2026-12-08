import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { contactNotes, isAutomatedSender, messageIdOf, readableText, replySubject, snippet } from "@/lib/email-text";

describe("reading letters for an assistant", () => {
  test("Gmail-style quoted history and signatures are stripped", () => {
    const body = "Sounds good, can we do Thursday?\n\nJane\n\nOn Mon, 3 Jun 2026 at 10:02, Bob <bob@acme.ca> wrote:\n> Does Wednesday work?\n> Bob";
    const result = readableText(body);
    assert.equal(result.text, "Sounds good, can we do Thursday?\n\nJane");
    assert.equal(result.quotedRemoved, true);
  });

  test("Outlook-style quotes are stripped, but a lone From: line in the text is kept", () => {
    const outlook = "Yes, confirmed.\n\nFrom: Bob Ray <bob@acme.ca>\nSent: Monday, June 3, 2026 10:02 AM\nTo: Jane\nSubject: Order";
    assert.equal(readableText(outlook).text, "Yes, confirmed.");
    const plain = "From: the warehouse, the boxes ship Friday.";
    assert.equal(readableText(plain).text, plain);
  });

  test("mobile signatures end the letter; a bare quote is shown whole", () => {
    assert.equal(readableText("On my way.\n\nSent from my iPhone").text, "On my way.");
    assert.equal(readableText("> only a quote").text, "> only a quote");
  });

  test("long letters are cut and say so", () => {
    const result = readableText("x".repeat(3000), 100);
    assert.equal(result.text.length, 100);
    assert.equal(result.truncated, true);
    assert.equal(snippet("Line one\nline two", 50), "Line one line two");
  });

  test("reply subjects do not pile up prefixes", () => {
    assert.equal(replySubject("Spring order"), "Re: Spring order");
    assert.equal(replySubject("RE: Fwd: Re: Spring order"), "Re: Spring order");
    assert.equal(replySubject(""), "Re: (no subject)");
  });

  test("the Message-ID is read back from a synced letter's id", () => {
    assert.equal(messageIdOf("INBOX:<abc.123@mail.example.com>"), "<abc.123@mail.example.com>");
    assert.equal(messageIdOf("INBOX:4512"), null);
    assert.equal(messageIdOf(null), null);
  });

  test("no-reply and notification senders are recognized", () => {
    for (const address of ["noreply@x.com", "no-reply@x.com", "do-not-reply@x.com", "notifications@github.com", "mailer-daemon@x.com"]) {
      assert.equal(isAutomatedSender(address), true, address);
    }
    for (const address of ["jane@acme.ca", "info@acme.ca", "nora@acme.ca"]) assert.equal(isAutomatedSender(address), false, address);
  });

  test("notes warn about waiting replies, scheduled letters, and writing too soon", () => {
    const now = new Date("2026-12-07T12:00:00Z");
    const waiting = contactNotes({
      onBook: true,
      automated: false,
      lastInboundAt: new Date("2026-12-07T09:00:00Z"),
      lastOutboundAt: new Date("2026-12-06T09:00:00Z"),
      lastInboundAsks: true,
      scheduled: [{ subject: "Welcome", dueAt: new Date("2026-12-09T12:00:00Z"), automation: "Onboarding" }],
      canSend: true,
      openCards: 1,
      nextActionDue: null,
      now,
    });
    assert.ok(waiting.some((note) => note.includes("waiting on a reply (3 hours)") && note.includes("asks a question")));
    assert.ok(waiting.some((note) => note.includes('"Welcome"') && note.includes("in about 2 days")));

    const tooSoon = contactNotes({
      onBook: false,
      automated: false,
      lastInboundAt: null,
      lastOutboundAt: new Date("2026-12-07T10:00:00Z"),
      lastInboundAsks: false,
      scheduled: [],
      canSend: false,
      openCards: 0,
      nextActionDue: null,
      now,
    });
    assert.ok(tooSoon.some((note) => note.includes("2 hours ago")));
    assert.ok(tooSoon.some((note) => note.includes("not on the book")));
    assert.ok(tooSoon.some((note) => note.includes("cannot send mail")));
  });
});
