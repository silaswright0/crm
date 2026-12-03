import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { passwordResets, users } from "@/lib/db/schema";
import { sendSystemMail } from "@/lib/system-mail";
import { tokenHash } from "@/lib/tokens";

const LINK_LIFETIME_MS = 60 * 60 * 1000;

export function passwordProblem(password: string) {
  if (password.length < 10) return "password" as const;
  // bcrypt reads only the first 72 bytes, so anything longer would silently stop counting.
  if (Buffer.byteLength(password, "utf8") > 72) return "password" as const;
  return null;
}

/** Mail a one-hour reset link and report what happened, including when no account uses the email.
 * Showing that on the form is a product choice: it lets anyone check whether an email has an
 * account here, so the request is rate-limited per IP and per email (lib/actions.ts). */
export async function requestReset(email: string): Promise<"no-account" | "sent" | "logged" | "failed"> {
  const [user] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.email, email));
  if (!user) return "no-account";

  const token = randomBytes(32).toString("hex");
  await db.transaction(async (tx) => {
    // Only the newest link works.
    await tx.delete(passwordResets).where(eq(passwordResets.userId, user.id));
    await tx.insert(passwordResets).values({
      userId: user.id,
      tokenHash: tokenHash(token),
      expiresAt: new Date(Date.now() + LINK_LIFETIME_MS),
    });
  });

  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  return sendSystemMail(
    email,
    "Reset your MusterLog password",
    [
      `Hi ${user.name},`,
      "",
      "Someone asked to reset the password for this MusterLog account. If it was you, open this link within an hour:",
      "",
      `${base}/reset/${token}`,
      "",
      "If it was not you, ignore this email. Your password stays as it is.",
    ].join("\n"),
  );
}

/** Whether a link is still good, without using it up (for showing the form). */
export async function resetLinkValid(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const [row] = await db
    .select({ id: passwordResets.id })
    .from(passwordResets)
    .where(and(eq(passwordResets.tokenHash, tokenHash(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())));
  return Boolean(row);
}

/** Set a new password from a link. The link is spent in the same transaction, and every session
 * signed in before now stops working (see password_changed_at in lib/session.ts). */
export async function completeReset(token: string, password: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false as const, code: "link" as const };
  const problem = passwordProblem(password);
  if (problem) return { ok: false as const, code: problem };
  const passwordHash = await bcrypt.hash(password, 10);

  return db.transaction(async (tx) => {
    const [spent] = await tx
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResets.tokenHash, tokenHash(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
      .returning({ userId: passwordResets.userId });
    if (!spent) return { ok: false as const, code: "link" as const };
    // Opening the emailed link proves the inbox, so a reset also verifies the address.
    await tx
      .update(users)
      .set({ passwordHash, passwordChangedAt: new Date(), emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(eq(users.id, spent.userId));
    await tx.delete(passwordResets).where(eq(passwordResets.userId, spent.userId));
    return { ok: true as const };
  });
}
