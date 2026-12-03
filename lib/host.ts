const PLACEHOLDER_SECRET = "build-only-secret-not-used-at-runtime";

/** Boot check. Next would otherwise keep listening after a failed instrumentation hook and answer
 * every request with a 500, which looks healthy from outside, so stop the process instead. */
export function exitUnlessProductionHost() {
  try {
    assertProductionHost();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  for (const warning of productionWarnings()) console.warn(`[setup] ${warning}`);
}

/** Optional settings that a public launch still needs, printed once at boot so they show in
 * `docker compose logs web`. The app runs without them; these features are just off. */
export function productionWarnings(env: Record<string, string | undefined> = process.env) {
  if (env.NODE_ENV !== "production") return [];
  const warnings: string[] = [];
  if (!env.SMTP_HOST?.trim() || !env.MAIL_FROM?.trim()) {
    warnings.push("SMTP_HOST and MAIL_FROM are not set: password reset is hidden and new accounts are not asked to verify their email.");
  } else if (["25", "465", "587", ""].includes((env.SMTP_PORT ?? "").trim())) {
    warnings.push(`SMTP_PORT is ${env.SMTP_PORT?.trim() || "587 (default)"}. DigitalOcean blocks 25, 465, and 587 on droplets; use your provider's alternate port (often 2525) unless the block was lifted.`);
  }
  const stripe = ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_MONTHLY", "STRIPE_PRICE_YEARLY"];
  const missingStripe = stripe.filter((name) => !env[name]?.trim());
  if (missingStripe.length === stripe.length) {
    warnings.push("Stripe is not set up: nobody can start Pro.");
  } else if (missingStripe.length > 0) {
    warnings.push(`Stripe is half set up; missing ${missingStripe.join(", ")}. Billing stays off until all five are set.`);
  } else if (env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) {
    warnings.push("Stripe is in test mode (sk_test_ key): real cards will not be charged.");
  }
  const legal = ["LEGAL_NAME", "CONTACT_EMAIL", "LEGAL_JURISDICTION"].filter((name) => !env[name]?.trim());
  if (legal.length > 0) warnings.push(`${legal.join(", ")} not set: /privacy and /terms do not name who runs this service.`);
  return warnings;
}

export function assertProductionHost() {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.npm_lifecycle_event === "build") return;

  const secret = process.env.AUTH_SECRET ?? "";
  if (secret.length < 32 || secret === PLACEHOLDER_SECRET) {
    throw new Error("AUTH_SECRET must be a unique string of at least 32 characters.");
  }

  // Mailbox passwords and Google tokens are sealed with SECRETS_KEY. If it fell back to AUTH_SECRET,
  // rotating the session secret after a leak would make every saved mailbox unreadable.
  const secretsKey = process.env.SECRETS_KEY ?? "";
  if (secretsKey.length < 32 || secretsKey === PLACEHOLDER_SECRET || secretsKey === secret) {
    throw new Error("SECRETS_KEY must be set to its own string of at least 32 characters, different from AUTH_SECRET.");
  }

  const appUrl = process.env.APP_URL ?? "";
  let parsed: URL;
  try {
    parsed = new URL(appUrl);
  } catch {
    throw new Error("APP_URL must be the public https origin.");
  }
  const host = parsed.hostname;
  if (parsed.protocol !== "https:" || host === "localhost" || host === "127.0.0.1" || host === "::1") {
    throw new Error("APP_URL must be the public https origin.");
  }
  if (!process.env.AUTH_URL) process.env.AUTH_URL = appUrl.replace(/\/$/, "");
}
