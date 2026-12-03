import Stripe from "stripe";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";

// Pro is sold through Stripe. workspaces.plan stays the only switch the rest of the app reads; this
// module is the one place that sets it from Stripe, from the webhook and from the checkout return.

export type BillingInterval = "month" | "year";

export function billingConfigured() {
  return Boolean(
    process.env.STRIPE_SECRET_KEY &&
      process.env.STRIPE_PUBLISHABLE_KEY &&
      process.env.STRIPE_PRICE_MONTHLY &&
      process.env.STRIPE_PRICE_YEARLY &&
      process.env.STRIPE_WEBHOOK_SECRET,
  );
}

export function publishableKey() {
  return process.env.STRIPE_PUBLISHABLE_KEY ?? "";
}

let client: Stripe | null = null;
function stripe() {
  if (!client) client = new Stripe(process.env.STRIPE_SECRET_KEY ?? "");
  return client;
}

function appBase() {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

/** Statuses that keep Pro open. past_due keeps it during Stripe's retry window; Stripe moves the
 * subscription to unpaid or canceled when the retries run out, and that closes it. */
const PRO_STATUSES = new Set(["active", "trialing", "past_due"]);

type BillingWorkspace = { id: string; stripeCustomerId: string | null; stripeSubscriptionId: string | null };

async function customerFor(workspace: BillingWorkspace, email: string) {
  if (workspace.stripeCustomerId) return workspace.stripeCustomerId;
  const customer = await stripe().customers.create(
    { email, metadata: { workspaceId: workspace.id } },
    { idempotencyKey: `customer-${workspace.id}` },
  );
  await db.update(workspaces).set({ stripeCustomerId: customer.id }).where(eq(workspaces.id, workspace.id));
  return customer.id;
}

/** An embedded Checkout session for Pro. Returns the client secret the popup mounts. */
export async function createCheckout(workspace: BillingWorkspace, email: string, interval: BillingInterval) {
  const price = interval === "year" ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY;
  if (!price) throw new Error("Stripe price is not configured.");
  const customer = await customerFor(workspace, email);
  const session = await stripe().checkout.sessions.create({
    ui_mode: "embedded_page",
    mode: "subscription",
    customer,
    client_reference_id: workspace.id,
    line_items: [{ price, quantity: 1 }],
    subscription_data: { metadata: { workspaceId: workspace.id } },
    metadata: { workspaceId: workspace.id },
    return_url: `${appBase()}/settings?billing={CHECKOUT_SESSION_ID}`,
  });
  if (!session.client_secret) throw new Error("Stripe did not return a client secret.");
  return session.client_secret;
}

/** Cancel a book's subscription at once, when the account is deleted. True when there is nothing
 * left to bill (no subscription, billing off, or Stripe confirmed the cancel). */
export async function cancelSubscriptionNow(workspace: BillingWorkspace) {
  if (!workspace.stripeSubscriptionId || !billingConfigured()) return true;
  try {
    await stripe().subscriptions.cancel(workspace.stripeSubscriptionId);
    return true;
  } catch (error) {
    // Already cancelled or gone in Stripe counts as done.
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "resource_missing") return true;
    console.error("subscription cancel failed", error instanceof Error ? error.message : "unknown");
    return false;
  }
}

/** Stripe's hosted page to change the card, switch interval, or cancel. */
export async function createPortal(workspace: BillingWorkspace) {
  if (!workspace.stripeCustomerId) return null;
  const portal = await stripe().billingPortal.sessions.create({
    customer: workspace.stripeCustomerId,
    return_url: `${appBase()}/settings`,
    // Set by scripts/stripe-setup.ts. Without it Stripe uses the portal saved in the Dashboard.
    ...(process.env.STRIPE_PORTAL_CONFIGURATION ? { configuration: process.env.STRIPE_PORTAL_CONFIGURATION } : {}),
  });
  return portal.url;
}

function idOf(value: string | { id: string } | null | undefined) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/** Write a subscription's state onto its workspace. The workspace is found by the subscription's
 * metadata, then by the customer, so a subscription made in the Dashboard by hand still lands. */
export async function applySubscription(subscription: Stripe.Subscription) {
  const customerId = idOf(subscription.customer);
  const byMetadata = subscription.metadata?.workspaceId;
  const columns = {
    id: workspaces.id,
    stripeCustomerId: workspaces.stripeCustomerId,
    stripeSubscriptionId: workspaces.stripeSubscriptionId,
  };
  const [workspace] = byMetadata
    ? await db.select(columns).from(workspaces).where(eq(workspaces.id, byMetadata))
    : customerId
      ? await db.select(columns).from(workspaces).where(eq(workspaces.stripeCustomerId, customerId))
      : [];
  if (!workspace) return false;
  // A subscription must belong to the customer this workspace already has, if it has one.
  if (workspace.stripeCustomerId && customerId && workspace.stripeCustomerId !== customerId) return false;

  const pro = PRO_STATUSES.has(subscription.status);
  // An older subscription ending must not close Pro that a newer one is paying for.
  if (!pro && workspace.stripeSubscriptionId && workspace.stripeSubscriptionId !== subscription.id) return false;
  await db
    .update(workspaces)
    .set({
      plan: pro ? "pro" : "free",
      stripeCustomerId: customerId ?? workspace.stripeCustomerId,
      stripeSubscriptionId: pro ? subscription.id : null,
      subscriptionStatus: subscription.status,
    })
    .where(eq(workspaces.id, workspace.id));
  return true;
}

/** Called when the checkout popup finishes or the browser returns with ?billing=<session id>,
 * so the plan opens without waiting for the webhook. Only a session made for this workspace counts. */
export async function syncCheckout(workspaceId: string, sessionId: string) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["subscription"] });
  if (session.client_reference_id !== workspaceId || session.status !== "complete") return false;
  const subscription = session.subscription;
  if (!subscription || typeof subscription === "string") return false;
  return applySubscription(subscription);
}

/** Verify and apply one webhook delivery. Returns false for a bad signature. */
export async function handleWebhook(payload: string, signature: string) {
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(payload, signature, process.env.STRIPE_WEBHOOK_SECRET ?? "");
  } catch {
    return false;
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      const subscriptionId = idOf(session.subscription);
      if (session.mode === "subscription" && subscriptionId) {
        await applySubscription(await stripe().subscriptions.retrieve(subscriptionId));
      }
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      // Re-read rather than trust the event body: deliveries can arrive out of order.
      await applySubscription(await stripe().subscriptions.retrieve(event.data.object.id));
      break;
    default:
      break;
  }
  return true;
}
