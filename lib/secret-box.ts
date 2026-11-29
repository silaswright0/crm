import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "v1.";

function key() {
  const secret = process.env.SECRETS_KEY || process.env.AUTH_SECRET || "";
  if (secret.length < 32 || secret === "build-only-secret-not-used-at-runtime") {
    throw new Error("SECRETS_KEY or AUTH_SECRET must be a unique string of at least 32 characters.");
  }
  return createHash("sha256").update(secret).digest();
}

export function seal(plain: string) {
  if (!plain) return "";
  if (plain.startsWith(PREFIX)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

export function open(stored: string | null | undefined) {
  if (!stored) return "";
  if (!stored.startsWith(PREFIX)) return stored;
  const raw = Buffer.from(stored.slice(PREFIX.length), "base64url");
  if (raw.length < 29) throw new Error("mailbox secret unreadable");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const data = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function sealStored(nextPlain: string, existing: string | null | undefined) {
  if (nextPlain) return seal(nextPlain);
  if (!existing) return "";
  return existing.startsWith(PREFIX) ? existing : seal(existing);
}

export function isSealed(stored: string | null | undefined) {
  return !stored || stored.startsWith(PREFIX);
}
