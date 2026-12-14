"use server";

import { shownMailProblem, syncMailbox } from "@/lib/mail";
import { requireWorkspace } from "@/lib/session";

export type MailSyncState =
  | { ok: true; added: number }
  | { ok: false; problem: string; note: { label: string; text: string } | null };

/** Fetches new letters from the book's mailbox. Pages call this after they have drawn what is
 * already saved, so a slow mail server never holds up the page. */
export async function syncMailNow(): Promise<MailSyncState> {
  const { workspace } = await requireWorkspace();
  if (workspace.plan !== "pro") return { ok: true, added: 0 };
  const result = await syncMailbox(workspace.id);
  if (result.ok) return { ok: true, added: result.added ?? 0 };
  return { ok: false, problem: result.problem, note: shownMailProblem(result.problem) };
}
