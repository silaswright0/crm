import assert from "node:assert/strict";
import { test } from "node:test";
import { productionWarnings } from "@/lib/host";

const complete = {
  NODE_ENV: "production",
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "587",
  MAIL_FROM: "MusterLog <no-reply@example.com>",
  STRIPE_SECRET_KEY: "sk_live_x",
  STRIPE_PUBLISHABLE_KEY: "pk_live_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  STRIPE_PRICE_MONTHLY: "price_m",
  STRIPE_PRICE_YEARLY: "price_y",
  LEGAL_NAME: "Example Inc.",
  CONTACT_EMAIL: "support@example.com",
  LEGAL_JURISDICTION: "Ontario, Canada",
};

test("a complete production setup has no warnings", () => {
  assert.deepEqual(productionWarnings(complete), []);
});

test("local runs never warn", () => {
  assert.deepEqual(productionWarnings({ NODE_ENV: "development" }), []);
});

test("each missing piece is named", () => {
  const all = productionWarnings({ NODE_ENV: "production" }).join("\n");
  assert.match(all, /SMTP_HOST and MAIL_FROM/);
  assert.match(all, /Stripe is not set up/);
  assert.match(all, /LEGAL_NAME, CONTACT_EMAIL, LEGAL_JURISDICTION/);
});

test("port 25, half-set Stripe, and test keys are called out", () => {
  assert.match(productionWarnings({ ...complete, SMTP_PORT: "25" }).join(), /most hosts \(Vultr included\) block/);
  assert.deepEqual(productionWarnings({ ...complete, SMTP_PORT: "2525" }), []);
  assert.match(productionWarnings({ ...complete, STRIPE_WEBHOOK_SECRET: "" }).join(), /missing STRIPE_WEBHOOK_SECRET/);
  assert.match(productionWarnings({ ...complete, STRIPE_SECRET_KEY: "sk_test_x" }).join(), /test mode/);
});
