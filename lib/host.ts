const PLACEHOLDER_SECRET = "build-only-secret-not-used-at-runtime";

export function assertProductionHost() {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.npm_lifecycle_event === "build") return;

  const secret = process.env.AUTH_SECRET ?? "";
  if (secret.length < 32 || secret === PLACEHOLDER_SECRET) {
    throw new Error("AUTH_SECRET must be a unique string of at least 32 characters.");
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
