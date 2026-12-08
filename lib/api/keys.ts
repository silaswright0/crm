// API keys for the REST API. A key is "mlk_" plus 64 hex characters; only its SHA-256 is stored.
import { randomBytes } from "node:crypto";
import { and, asc, count, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiKeys, users, workspaces } from "@/lib/db/schema";
import { tokenHash } from "@/lib/tokens";

export const KEY_PREFIX = "mlk_";
export const MAX_KEYS = 10;
const KEY_SHAPE = /^mlk_[0-9a-f]{64}$/;
const NAME_MAX = 60;
const LAST_USED_EVERY_MS = 5 * 60 * 1000;

export function isApiKey(value: string) {
  return KEY_SHAPE.test(value);
}

export function keyName(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
}

export async function listApiKeys(workspaceId: string) {
  return db
    .select({ id: apiKeys.id, name: apiKeys.name, hint: apiKeys.tokenHint, lastUsedAt: apiKeys.lastUsedAt, createdAt: apiKeys.createdAt })
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(asc(apiKeys.createdAt));
}

export type MintResult = { ok: true; id: string; key: string } | { ok: false; error: string };

export async function mintApiKey(workspaceId: string, userId: string, rawName: string): Promise<MintResult> {
  const name = keyName(rawName);
  if (!name) return { ok: false, error: "Name the key after what will use it, like Zapier or the website." };
  const [{ total }] = await db.select({ total: count() }).from(apiKeys).where(eq(apiKeys.workspaceId, workspaceId));
  if (total >= MAX_KEYS) return { ok: false, error: `A book can hold ${MAX_KEYS} keys. Revoke one you no longer use.` };
  const key = `${KEY_PREFIX}${randomBytes(32).toString("hex")}`;
  const [row] = await db
    .insert(apiKeys)
    .values({ workspaceId, userId, name, tokenHash: tokenHash(key), tokenHint: key.slice(-4) })
    .returning({ id: apiKeys.id });
  return { ok: true, id: row.id, key };
}

export async function revokeApiKey(workspaceId: string, id: string) {
  const deleted = await db
    .delete(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.workspaceId, workspaceId)))
    .returning({ id: apiKeys.id });
  return deleted.length > 0;
}

export type KeyAuth =
  | { ok: true; workspaceId: string; keyId: string }
  | { ok: false; status: 401 | 403; code: "unauthorized" | "plan_required"; message: string };

/** The book a key opens. The key's creator must still belong to that book, and the book must be on Pro. */
export async function authenticate(header: string | null): Promise<KeyAuth> {
  const key = header?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
  if (!isApiKey(key)) {
    return { ok: false, status: 401, code: "unauthorized", message: "Send an API key: Authorization: Bearer mlk_..." };
  }
  const [row] = await db
    .select({ keyId: apiKeys.id, workspaceId: workspaces.id, plan: workspaces.plan, lastUsedAt: apiKeys.lastUsedAt })
    .from(apiKeys)
    .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
    .innerJoin(users, and(eq(apiKeys.userId, users.id), eq(users.workspaceId, workspaces.id)))
    .where(eq(apiKeys.tokenHash, tokenHash(key)));
  if (!row) return { ok: false, status: 401, code: "unauthorized", message: "That API key is not valid, or it was revoked." };
  if (row.plan !== "pro") {
    return { ok: false, status: 403, code: "plan_required", message: "The API is part of Pro. This book is on Free." };
  }
  // Written at most every few minutes, so a busy integration does not turn every read into a write.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
    await db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(
        and(
          eq(apiKeys.id, row.keyId),
          or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, sql`now() - interval '5 minutes'`)),
        ),
      );
  }
  return { ok: true, workspaceId: row.workspaceId, keyId: row.keyId };
}
