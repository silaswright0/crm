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
