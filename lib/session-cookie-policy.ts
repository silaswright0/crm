/** Auth.js keeps a signed-in session this long when Secure mode is off. */
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const SESSION_COOKIE = /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/;

export function isSessionCookieName(name: string) {
  return SESSION_COOKIE.test(name);
}

export function sessionCookieWriteOptions(keepSignedIn: boolean, env: Record<string, string | undefined> = process.env) {
  const url = env.AUTH_URL ?? env.APP_URL ?? "";
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: url.startsWith("https://"),
    ...(keepSignedIn ? { maxAge: SESSION_MAX_AGE_SECONDS } : {}),
  };
}

/** Drops Max-Age and Expires so the browser treats the cookie as a session cookie. */
export function stripCookiePersistence(setCookie: string) {
  return setCookie.replace(/;\s*(?:Max-Age|Expires)=[^;]*/gi, "");
}

export function isSessionSetCookie(setCookie: string) {
  const name = setCookie.split("=", 1)[0]?.trim() ?? "";
  return isSessionCookieName(name);
}
