import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { workspaceContext } from "@/lib/session";
import {
  isSessionCookieName,
  isSessionSetCookie,
  sessionCookieWriteOptions,
  stripCookiePersistence,
} from "@/lib/session-cookie-policy";

export {
  SESSION_MAX_AGE_SECONDS,
  isSessionCookieName,
  isSessionSetCookie,
  sessionCookieWriteOptions,
  stripCookiePersistence,
} from "@/lib/session-cookie-policy";

/** Re-writes the current Auth.js session cookie so it either stays for 30 days or ends with the browser. */
export async function applySessionPersistence(keepSignedIn: boolean) {
  const jar = await cookies();
  const options = sessionCookieWriteOptions(keepSignedIn);
  for (const cookie of jar.getAll()) {
    if (!isSessionCookieName(cookie.name) || !cookie.value) continue;
    jar.set(cookie.name, cookie.value, options);
  }
}

export async function applySessionPersistenceForEmail(email: string) {
  const [user] = await db.select({ secureMode: users.secureMode }).from(users).where(eq(users.email, email));
  await applySessionPersistence(!user?.secureMode);
}

/** Auth.js refreshes the session cookie with a 30-day expiry. Secure mode takes that expiry off again. */
export async function withSessionCookiePolicy(response: Response) {
  const setCookies = response.headers.getSetCookie();
  if (!setCookies.some(isSessionSetCookie)) return response;

  const context = await workspaceContext();
  if (!context?.user.secureMode) return response;

  const headers = new Headers(response.headers);
  headers.delete("set-cookie");
  for (const cookie of setCookies) {
    headers.append("set-cookie", isSessionSetCookie(cookie) ? stripCookiePersistence(cookie) : cookie);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
