import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { postJson } from "@/lib/outbound";
import { isStaging, planSwitchAllowed } from "@/lib/runtime";
import { sendSystemMail } from "@/lib/system-mail";

describe("staging", () => {
  const saved = { STAGING: process.env.STAGING, SMTP_HOST: process.env.SMTP_HOST };
  const realFetch = globalThis.fetch;
  afterEach(() => {
    process.env.STAGING = saved.STAGING;
    if (saved.STAGING === undefined) delete process.env.STAGING;
    process.env.SMTP_HOST = saved.SMTP_HOST;
    if (saved.SMTP_HOST === undefined) delete process.env.SMTP_HOST;
    globalThis.fetch = realFetch;
  });

  test("is on only for STAGING=1 or true", () => {
    assert.equal(isStaging({ STAGING: "1" }), true);
    assert.equal(isStaging({ STAGING: "true" }), true);
    assert.equal(isStaging({ STAGING: "" }), false);
    assert.equal(isStaging({}), false);
  });

  test("lets a book switch plans on a production build", () => {
    const live = { NODE_ENV: "production", APP_URL: "https://staging.example.com" };
    assert.equal(planSwitchAllowed(live), false);
    assert.equal(planSwitchAllowed({ ...live, STAGING: "1" }), true);
  });

  test("logs account emails instead of sending them", async () => {
    process.env.STAGING = "1";
    process.env.SMTP_HOST = "smtp.example.invalid";
    assert.equal(await sendSystemMail("someone@example.test", "Reset", "text"), "logged");
  });

  test("does not post to Slack, Teams or webhooks", async () => {
    process.env.STAGING = "1";
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    // An IP literal, so the public-address check needs no DNS.
    assert.deepEqual(await postJson("https://1.1.1.1/hook", { text: "hi" }), { ok: true });
    assert.equal(called, false);
  });
});
