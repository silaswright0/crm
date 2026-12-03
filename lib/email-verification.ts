import { randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { emailVerifications, users } from "@/lib/db/schema";
import { sendSystemMail, systemMailConfigured } from "@/lib/system-mail";
import { tokenHash } from "@/lib/tokens";

// Proves a new account's owner controls its email. Until then the account works, with a banner,
// but cannot start a paid plan. Finishing a password reset also proves it (lib/password-reset.ts),
// which is how the real owner takes back an address someone else signed up with.

const LINK_LIFETIME_MS = 48 * 60 * 60 * 1000;

/** Verification needs a way to send the link. A public server without SMTP skips it rather than
 * locking every new account out; local runs print the link to the server log. */
export function emailVerificationRequired() {
  return systemMailConfigured() || process.env.NODE_ENV !== "production";
}

export function isVerified(user: { emailVerifiedAt: Date | null }) {
  return Boolean(user.emailVerifiedAt) || !emailVerificationRequired();
}

/** Mail a fresh 48-hour link. Only the newest link works. */
export async function sendVerification(user: { id: string; name: string; email: string }) {
  const token = randomBytes(32).toString("hex");
  await db.transaction(async (tx) => {
    await tx.delete(emailVerifications).where(eq(emailVerifications.userId, user.id));
    await tx.insert(emailVerifications).values({
      userId: user.id,
      tokenHash: tokenHash(token),
      expiresAt: new Date(Date.now() + LINK_LIFETIME_MS),
    });
  });
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  return sendSystemMail(
    user.email,
    "Confirm your email for MusterLog",
    [
      `Hi ${user.name},`,
      "",
      "Confirm this email address for your MusterLog account by opening this link within 48 hours:",
      "",
      `${base}/verify/${token}`,
      "",
      "If you did not open a MusterLog workspace, ignore this email.",
    ].join("\n"),
  );
}

/** Use a link. Returns the user it verified, or null for an unknown or expired link. */
export async function verifyEmailToken(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  return db.transaction(async (tx) => {
    const [link] = await tx
      .delete(emailVerifications)
      .where(and(eq(emailVerifications.tokenHash, tokenHash(token)), gt(emailVerifications.expiresAt, new Date())))
      .returning({ userId: emailVerifications.userId });
    if (!link) return null;
    await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, link.userId));
    await tx.delete(emailVerifications).where(eq(emailVerifications.userId, link.userId));
    return { userId: link.userId };
  });
}
