import { createHash } from "node:crypto";

/** Bearer tokens (MCP and webhook) are stored only as this hash; the plain token is shown once. */
export function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
