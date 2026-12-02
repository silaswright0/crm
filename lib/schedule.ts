import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { automations, cards, people, scheduledMoves, scheduledSends, workspaces } from "@/lib/db/schema";
import { emailAddress } from "@/lib/format";
import { deliverMail, mailProblems } from "@/lib/mail";
import { allow } from "@/lib/rate-limit";
import { isPro } from "@/lib/plan";
import { tokenHash } from "@/lib/tokens";

const HOUR_MS = 60 * 60 * 1000;
const RETRIES = 24;
const LEFT_PRO = "The book is no longer on Pro.";

type DueSend = {
  id: string;
  workspace_id: string;
  to_address: string;
  subject: string;
  body: string;
  attempts: number;
};

export async function enqueueStageLetters(workspaceId: string, personId: string | null, stageId: string) {
  if (!personId) return;
  // Moving cards is free. The stage letters a Pro book set up only queue while the book is on Pro.
  if (!(await isPro(workspaceId))) return;
  const [person] = await db
    .select({ email: people.email })
    .from(people)
    .where(and(eq(people.id, personId), eq(people.workspaceId, workspaceId)));
  const email = emailAddress(person?.email);
  if (!email) return;

  const rules = await db
    .select()
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), eq(automations.triggerKind, "stage"), eq(automations.stageId, stageId)));
  if (rules.length === 0) return;

  await db.insert(scheduledSends).values(
    rules.map((rule) => ({
      workspaceId,
      automationId: rule.id,
      toAddress: email,
      subject: rule.subject,
      body: rule.body,
      dueAt: dueAfterHours(rule.delayHours),
    })),
  );
}

/** Queue the card moves that stage rules ask for when a card arrives in a stage. Each move waits
 * its own time from now and only happens if the card is still in this stage then. */
export async function enqueueStageMoves(workspaceId: string, cardId: string, stageId: string) {
  if (!(await isPro(workspaceId))) return;
  const rules = await db
    .select({ id: automations.id, moveToStageId: automations.moveToStageId, moveDelayHours: automations.moveDelayHours })
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), eq(automations.triggerKind, "stage"), eq(automations.stageId, stageId)));
  const moving = rules.filter((rule) => rule.moveToStageId && rule.moveToStageId !== stageId);
  if (moving.length === 0) return;

  // A card that comes back to this stage starts its wait again rather than keeping an older move.
  await db
    .update(scheduledMoves)
    .set({ abandonedAt: new Date(), lastError: "The card came back to this stage; the wait started again." })
    .where(and(eq(scheduledMoves.cardId, cardId), isNull(scheduledMoves.movedAt), isNull(scheduledMoves.abandonedAt)));
  await db.insert(scheduledMoves).values(
    moving.map((rule) => ({
      workspaceId,
      automationId: rule.id,
      cardId,
      fromStageId: stageId,
      toStageId: rule.moveToStageId as string,
      dueAt: dueAfterHours(rule.moveDelayHours),
    })),
  );
}

export async function enqueueWebhook(token: string, emailRaw: string) {
  const email = emailAddress(emailRaw);
  if (!email) return { ok: false as const, status: 400, error: "An email is required." };

  const [row] = await db
    .select({ rule: automations, plan: workspaces.plan })
    .from(automations)
    .innerJoin(workspaces, eq(automations.workspaceId, workspaces.id))
    .where(and(eq(automations.webhookTokenHash, tokenHash(token)), eq(automations.triggerKind, "webhook")));
  if (!row) return { ok: false as const, status: 404, error: "That webhook is not on a book." };
  if (row.plan !== "pro") return { ok: false as const, status: 403, error: "This book is not on Pro." };
  if (!allow(`hook:${token}`, 60, HOUR_MS)) {
    return { ok: false as const, status: 429, error: "This webhook is receiving too much mail. Wait and try again." };
  }

  const [pending] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(scheduledSends)
    .where(and(eq(scheduledSends.automationId, row.rule.id), isNull(scheduledSends.sentAt), isNull(scheduledSends.abandonedAt)));
  if ((pending?.n ?? 0) >= 100) {
    return { ok: false as const, status: 429, error: "This webhook already has 100 letters waiting." };
  }

  const dueAt = dueAfterHours(row.rule.delayHours);
  await db.insert(scheduledSends).values({
    workspaceId: row.rule.workspaceId,
    automationId: row.rule.id,
    toAddress: email,
    subject: row.rule.subject,
    body: row.rule.body,
    dueAt,
  });
  return { ok: true as const, dueAt: dueAt.toISOString() };
}

export function startSchedule() {
  const flag = globalThis as { musterSchedule?: boolean };
  if (flag.musterSchedule) return;
  flag.musterSchedule = true;
  void dispatchDue();
  setInterval(() => {
    void dispatchDue();
  }, HOUR_MS);
}

async function dispatchDue() {
  try {
    await dispatchDueLetters();
  } catch (error) {
    console.error("letter dispatch failed", error instanceof Error ? error.message : "unknown");
  }
  try {
    await dispatchDueMoves();
  } catch (error) {
    console.error("move dispatch failed", error instanceof Error ? error.message : "unknown");
  }
}

type DueMove = { id: string; workspace_id: string; card_id: string; from_stage_id: string; to_stage_id: string };

/** Carry out moves whose wait is over. A card that left the rule's stage in the meantime stays put. */
export async function dispatchDueMoves() {
  await db.execute(sql`
    update scheduled_moves m
    set abandoned_at = now(), claimed_at = null, last_error = ${LEFT_PRO}
    from workspaces w
    where w.id = m.workspace_id and w.plan <> 'pro'
      and m.moved_at is null and m.abandoned_at is null and m.due_at <= now()
  `);
  // book.ts imports this module, so it is loaded here, when a move runs, rather than at the top.
  const book = await import("@/lib/book");
  for (let batch = 0; batch < 25; batch += 1) {
    const claimed = rowsOf<DueMove>(
      await db.execute(sql`
        update scheduled_moves
        set claimed_at = now()
        where id in (
          select m.id from scheduled_moves m
          join workspaces w on w.id = m.workspace_id and w.plan = 'pro'
          where m.moved_at is null
            and m.abandoned_at is null
            and m.due_at <= now()
            and (m.claimed_at is null or m.claimed_at < now() - interval '2 hours')
          order by m.due_at
          limit 50
          for update of m skip locked
        )
        returning id, workspace_id, card_id, from_stage_id, to_stage_id
      `),
    );
    if (claimed.length === 0) return;
    for (const move of claimed) {
      const [card] = await db.select({ stageId: cards.stageId }).from(cards).where(eq(cards.id, move.card_id));
      if (!card || card.stageId !== move.from_stage_id) {
        await db
          .update(scheduledMoves)
          .set({ abandonedAt: new Date(), claimedAt: null, lastError: "The card had already left that stage." })
          .where(eq(scheduledMoves.id, move.id));
        continue;
      }
      const result = await book.moveCard(move.workspace_id, move.card_id, move.to_stage_id);
      await db
        .update(scheduledMoves)
        .set(result.ok ? { movedAt: new Date(), claimedAt: null } : { abandonedAt: new Date(), claimedAt: null, lastError: result.error })
        .where(eq(scheduledMoves.id, move.id));
    }
    if (claimed.length < 50) return;
  }
}

export async function dispatchDueLetters() {
  // A book that left Pro does not keep mailing from rules it can no longer edit.
  await db.execute(sql`
    update scheduled_sends s
    set abandoned_at = now(), claimed_at = null, last_error = ${LEFT_PRO}
    from workspaces w
    where w.id = s.workspace_id
      and w.plan <> 'pro'
      and s.sent_at is null
      and s.abandoned_at is null
      and s.due_at <= now()
  `);
  for (let batch = 0; batch < 25; batch += 1) {
    const claimed = rowsOf<DueSend>(
      await db.execute(sql`
        update scheduled_sends
        set claimed_at = now()
        where id in (
          select s.id from scheduled_sends s
          join workspaces w on w.id = s.workspace_id and w.plan = 'pro'
          where s.sent_at is null
            and s.abandoned_at is null
            and s.due_at <= now()
            and (s.claimed_at is null or s.claimed_at < now() - interval '2 hours')
          order by s.due_at
          limit 20
          for update of s skip locked
        )
        returning id, workspace_id, to_address, subject, body, attempts
      `),
    );
    if (claimed.length === 0) return;
    for (const send of claimed) {
      await deliverScheduled(send);
    }
    if (claimed.length < 20) return;
  }
}

async function deliverScheduled(send: DueSend) {
  const attempts = send.attempts + 1;
  const abandonedAt = attempts >= RETRIES ? new Date() : null;
  try {
    const result = await deliverMail(send.workspace_id, {
      to: send.to_address,
      subject: send.subject,
      text: send.body,
    });
    if (result.ok) {
      await db
        .update(scheduledSends)
        .set({ sentAt: new Date(), claimedAt: null, lastError: null })
        .where(eq(scheduledSends.id, send.id));
      return;
    }
    const reason = mailProblems[result.problem].text;
    await db
      .update(scheduledSends)
      .set({
        attempts,
        claimedAt: null,
        lastError: reason,
        abandonedAt,
      })
      .where(eq(scheduledSends.id, send.id));
  } catch (error) {
    console.error("scheduled letter failed", error instanceof Error ? error.message : "unknown");
    await db
      .update(scheduledSends)
      // Count a thrown attempt too, or a letter that always throws would retry every hour forever.
      .set({ attempts, claimedAt: null, lastError: "The letter was refused.", abandonedAt })
      .where(eq(scheduledSends.id, send.id));
  }
}

function dueAfterHours(hours: number) {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === "object" && "rows" in result && Array.isArray(result.rows)) {
    return result.rows as T[];
  }
  return [];
}
