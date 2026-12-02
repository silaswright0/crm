import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";

// Free keeps the book: boards, cards, people, organizations, notes. Pro adds Mail, Automations, and MCP.
// The routes check the plan before they start (lib/actions.ts, lib/mcp/http.ts, app/api/hooks), and the
// code that actually sends mail, reads a mailbox, saves a paid setting, or runs an MCP tool checks it
// again here, so a new route that forgets the first check still cannot reach a paid feature.

export const PRO_REQUIRED = "Mail, Automations, and MCP are on the Pro plan. Upgrade in Settings.";

/** Read from the database every time, so an upgrade or a cancellation counts on the next request. */
export async function isPro(workspaceId: string) {
  const [row] = await db.select({ plan: workspaces.plan }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return row?.plan === "pro";
}
