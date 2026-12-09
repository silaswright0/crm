import { test } from "node:test";
import assert from "node:assert/strict";
import { bookIsNew, helpLinks } from "@/lib/help";

const DAY = 24 * 60 * 60 * 1000;

test("the setup-call link is only a real http(s) URL", () => {
  const saved = process.env.CONSULT_URL;
  try {
    process.env.CONSULT_URL = "  https://calendly.com/someone/setup-call ";
    assert.equal(helpLinks().consultUrl, "https://calendly.com/someone/setup-call");
    for (const bad of ["", "   ", "javascript:alert(1)", "calendly.com/someone", "mailto:a@b.c"]) {
      process.env.CONSULT_URL = bad;
      assert.equal(helpLinks().consultUrl, null, bad);
    }
  } finally {
    if (saved === undefined) delete process.env.CONSULT_URL;
    else process.env.CONSULT_URL = saved;
  }
});

test("a book is new for 14 days and until five things are added", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  assert.equal(bookIsNew(new Date(now.getTime() - DAY), 0, now), true);
  assert.equal(bookIsNew(new Date(now.getTime() - DAY), 4, now), true);
  assert.equal(bookIsNew(new Date(now.getTime() - DAY), 5, now), false);
  assert.equal(bookIsNew(new Date(now.getTime() - 15 * DAY), 0, now), false);
});
