import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  activities,
  automations,
  cards,
  checklistItems,
  mailAccounts,
  messages,
  nextActions,
  organizations,
  people,
  pipelines,
  stages,
  users,
  workspaces,
} from "@/lib/db/schema";

/** Everything a book holds, for "Download my data". Secrets stay out: no password hashes, mailbox
 * passwords, Google or Microsoft tokens, MCP or webhook token hashes, or reset links. */
export async function exportWorkspace(workspaceId: string) {
  const [workspace] = await db
    .select({ id: workspaces.id, name: workspaces.name, plan: workspaces.plan, createdAt: workspaces.createdAt })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  const [mailAccount] = await db
    .select({
      host: mailAccounts.host,
      port: mailAccounts.port,
      username: mailAccounts.username,
      fromAddress: mailAccounts.fromAddress,
      microsoftEmail: mailAccounts.microsoftEmail,
    })
    .from(mailAccounts)
    .where(eq(mailAccounts.workspaceId, workspaceId));

  const [members, pipelineRows, stageRows, cardRows, peopleRows, organizationRows, activityRows, actionRows, messageRows, ruleRows, checklistRows] =
    await Promise.all([
      db
        .select({ name: users.name, email: users.email, createdAt: users.createdAt, secureMode: users.secureMode })
        .from(users)
        .where(eq(users.workspaceId, workspaceId)),
      db.select().from(pipelines).where(eq(pipelines.workspaceId, workspaceId)),
      db.select().from(stages).where(eq(stages.workspaceId, workspaceId)),
      db.select().from(cards).where(eq(cards.workspaceId, workspaceId)),
      db.select().from(people).where(eq(people.workspaceId, workspaceId)),
      db.select().from(organizations).where(eq(organizations.workspaceId, workspaceId)),
      db.select().from(activities).where(eq(activities.workspaceId, workspaceId)),
      db.select().from(nextActions).where(eq(nextActions.workspaceId, workspaceId)),
      db.select().from(messages).where(eq(messages.workspaceId, workspaceId)),
      db
        .select({
          id: automations.id,
          name: automations.name,
          triggerKind: automations.triggerKind,
          stageId: automations.stageId,
          delayHours: automations.delayHours,
          moveToStageId: automations.moveToStageId,
          moveDelayHours: automations.moveDelayHours,
          subject: automations.subject,
          body: automations.body,
          pausedAt: automations.pausedAt,
          createdAt: automations.createdAt,
        })
        .from(automations)
        .where(eq(automations.workspaceId, workspaceId)),
      db
        .select({ item: checklistItems })
        .from(checklistItems)
        .innerJoin(cards, eq(checklistItems.cardId, cards.id))
        .where(eq(cards.workspaceId, workspaceId)),
    ]);

  return {
    exportedAt: new Date().toISOString(),
    format: "musterlog-export-1",
    workspace,
    members,
    mailAccount: mailAccount ?? null,
    pipelines: pipelineRows,
    stages: stageRows,
    cards: cardRows,
    checklistItems: checklistRows.map((row) => row.item),
    people: peopleRows,
    organizations: organizationRows,
    activities: activityRows,
    nextActions: actionRows,
    messages: messageRows,
    automations: ruleRows,
  };
}

/** Delete a book and everything in it. Every table that belongs to a workspace cascades from it. */
export async function deleteWorkspace(workspaceId: string) {
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
}
