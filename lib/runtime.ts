/** Free/Pro switch without paying: local runs, and staging (so Pro features can be tried there). */
export function planSwitchAllowed(env: { APP_URL?: string; NODE_ENV?: string; STAGING?: string } = process.env) {
  if (isStaging(env)) return true;
  return env.NODE_ENV !== "production" && isLocalRepo(env);
}

export function isLocalRepo(env: { APP_URL?: string; NODE_ENV?: string } = process.env) {
  const url = env.APP_URL;
  if (!url) return env.NODE_ENV !== "production";
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/** STAGING=1: a rehearsal copy of the app (deploy/staging.sh). Nothing leaves it: book letters,
 * account emails, digests, and booking set-ups are written to the log instead of sent, and search
 * engines are told to stay out. */
export function isStaging(env: Record<string, string | undefined> = process.env) {
  return env.STAGING === "1" || env.STAGING === "true";
}
