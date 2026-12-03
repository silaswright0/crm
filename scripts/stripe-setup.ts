// Sets up Stripe for MusterLog Pro and prints the values for .env:
//   STRIPE_SECRET_KEY=sk_test_... APP_URL=https://crm.example.com node --experimental-strip-types scripts/stripe-setup.ts
// It creates (or finds, when run again) the "MusterLog Pro" product, its two CAD prices, a customer
// portal configuration that allows cancelling and switching between monthly and yearly, and the
// webhook endpoint at APP_URL/api/stripe/webhook. Run it once with test keys and once with live keys.
import Stripe from "stripe";

type PriceSpec = { lookupKey: string; amount: number; interval: "month" | "year" };
const MONTHLY: PriceSpec = { lookupKey: "musterlog_pro_monthly", amount: 799, interval: "month" };
const YEARLY: PriceSpec = { lookupKey: "musterlog_pro_yearly", amount: 7999, interval: "year" };
const EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
];

const key = process.env.STRIPE_SECRET_KEY ?? "";
const appUrl = (process.env.APP_URL ?? "").replace(/\/$/, "");
if (!/^(sk|rk)_(test|live)_/.test(key)) fail("Set STRIPE_SECRET_KEY to your sk_test_... or sk_live_... key.");
if (!/^https:\/\/[^/]+$/.test(appUrl)) fail("Set APP_URL to the public https address, for example https://crm.example.com.");

const stripe = new Stripe(key);
const mode = key.includes("_live_") ? "LIVE" : "test";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function product() {
  const listed = await stripe.products.list({ active: true, limit: 100 });
  const found = listed.data.find((item) => item.metadata.musterlog === "pro");
  if (found) return found;
  return stripe.products.create({
    name: "MusterLog Pro",
    description: "Mail, Automations, and the MCP door for one MusterLog workspace.",
    metadata: { musterlog: "pro" },
  });
}

async function price(productId: string, spec: PriceSpec) {
  const listed = await stripe.prices.list({ lookup_keys: [spec.lookupKey], active: true, limit: 1 });
  const found = listed.data[0];
  if (found) {
    const matches = found.unit_amount === spec.amount && found.currency === "cad" && found.recurring?.interval === spec.interval;
    if (!matches) fail(`A price with lookup key ${spec.lookupKey} exists but is not CAD ${spec.amount / 100} per ${spec.interval}. Archive it and run again.`);
    return found;
  }
  return stripe.prices.create({
    product: productId,
    currency: "cad",
    unit_amount: spec.amount,
    recurring: { interval: spec.interval },
    lookup_key: spec.lookupKey,
    nickname: `MusterLog Pro ${spec.interval === "month" ? "monthly" : "yearly"}`,
  });
}

async function portal(productId: string, priceIds: string[]) {
  const listed = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const found = listed.data.find((item) => item.metadata?.musterlog === "pro");
  const settings: Stripe.BillingPortal.ConfigurationCreateParams = {
    business_profile: {
      headline: "Manage your MusterLog Pro plan",
      privacy_policy_url: `${appUrl}/privacy`,
      terms_of_service_url: `${appUrl}/terms`,
    },
    default_return_url: `${appUrl}/settings`,
    features: {
      customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id"] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        products: [{ product: productId, prices: priceIds }],
        proration_behavior: "create_prorations",
      },
    },
    metadata: { musterlog: "pro" },
  };
  if (found) return stripe.billingPortal.configurations.update(found.id, settings);
  return stripe.billingPortal.configurations.create(settings);
}

async function webhook() {
  const url = `${appUrl}/api/stripe/webhook`;
  const listed = await stripe.webhookEndpoints.list({ limit: 100 });
  const found = listed.data.find((item) => item.url === url);
  if (found) {
    await stripe.webhookEndpoints.update(found.id, { enabled_events: EVENTS });
    return { id: found.id, secret: null as string | null };
  }
  const created = await stripe.webhookEndpoints.create({
    url,
    enabled_events: EVENTS,
    description: "MusterLog: keeps workspaces.plan in step with subscriptions",
  });
  return { id: created.id, secret: created.secret ?? null };
}

const pro = await product();
const monthly = await price(pro.id, MONTHLY);
const yearly = await price(pro.id, YEARLY);
const portalConfig = await portal(pro.id, [monthly.id, yearly.id]);
const hook = await webhook();

console.log(`\nStripe ${mode} mode is set up for ${appUrl}. Put these in .env:\n`);
console.log(`STRIPE_PRICE_MONTHLY=${monthly.id}`);
console.log(`STRIPE_PRICE_YEARLY=${yearly.id}`);
console.log(`STRIPE_PORTAL_CONFIGURATION=${portalConfig.id}`);
if (hook.secret) {
  console.log(`STRIPE_WEBHOOK_SECRET=${hook.secret}`);
} else {
  console.log(`# STRIPE_WEBHOOK_SECRET: the endpoint already existed (${hook.id}), so Stripe will not show its secret again.`);
  console.log("#   Keep the value you saved, or roll it in Dashboard > Developers > Webhooks and copy the new one.");
}
console.log("STRIPE_SECRET_KEY=<the key you ran this with>");
console.log("STRIPE_PUBLISHABLE_KEY=<pk_ key from Dashboard > Developers > API keys>");
console.log("\nThen restart: docker compose --profile guard up -d");
