// Undoing an import. Every record an import adds, and every note, next step, and timeline line it
// writes, carries the import's id. Undoing removes the records it added that nobody has touched since,
// and the notes and open next steps it put on records that were already on the book. What it changed
// on existing records stays as it is: an import's updates cannot be told apart from later edits.
import { and, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, cards, checklistItems, imports, messages, nextActions, organizations, people, stages } from "@/lib/db/schema";
import { readSummary, type BookSummary } from "@/lib/import-fields";

/** How long an import can be undone, and how long its record is kept: after this the record is deleted
 * and what it added stays on the book as ordinary records (their import_id is cleared). */
export const UNDO_HOURS = 24;
/** How long batches can still join an import after it starts. */
const OPEN_HOURS = 6;
const HOUR_MS = 60 * 60 * 1000;

export type UndoCounts = { deals: number; people: number; organizations: number; notes: number; nextActions: number };
export type UndoSummary = { removed: UndoCounts; kept: Pick<UndoCounts, "deals" | "people" | "organizations"> };

export type ImportRecord = {
  id: string;
  source: string;
  createdAt: Date;
  summary: BookSummary;
  undoneAt: Date | null;
  undoSummary: UndoSummary | null;
  /** Until when it can be undone, or null when it no longer can. */
  undoableUntil: Date | null;
};

export async function startImport(workspaceId: string, source: string) {
  const [record] = await db.insert(imports).values({ workspaceId, source }).returning({ id: imports.id });
  return record.id;
}

/** An import batches may still join: this book's, not undone, and started in the last few hours. */
export async function openImport(workspaceId: string, importId: string) {
  const [record] = await db
    .select({ id: imports.id })
    .from(imports)
    .where(
      and(
        eq(imports.id, importId),
        eq(imports.workspaceId, workspaceId),
        isNull(imports.undoneAt),
        gt(imports.createdAt, new Date(Date.now() - OPEN_HOURS * HOUR_MS)),
      ),
    );
  return Boolean(record);
}

function readUndo(value: unknown): UndoSummary | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { removed?: Partial<UndoCounts>; kept?: Partial<UndoCounts> };
  const n = (input: unknown) => (typeof input === "number" ? input : 0);
  return {
    removed: { deals: n(record.removed?.deals), people: n(record.removed?.people), organizations: n(record.removed?.organizations), notes: n(record.removed?.notes), nextActions: n(record.removed?.nextActions) },
    kept: { deals: n(record.kept?.deals), people: n(record.kept?.people), organizations: n(record.kept?.organizations) },
  };
}

/** Deletes import records older than UNDO_HOURS, across all books. Run hourly by the scheduler. */
export async function purgeOldImports(now = new Date()) {
  const gone = await db
    .delete(imports)
    .where(lt(imports.createdAt, new Date(now.getTime() - UNDO_HOURS * HOUR_MS)))
    .returning({ id: imports.id });
  return gone.length;
}

/** This book's imports from the last 24 hours, newest first. */
export async function recentImports(workspaceId: string, now = new Date()): Promise<ImportRecord[]> {
  const rows = await db
    .select()
    .from(imports)
    .where(and(eq(imports.workspaceId, workspaceId), gt(imports.createdAt, new Date(now.getTime() - UNDO_HOURS * HOUR_MS))))
    .orderBy(desc(imports.createdAt))
    .limit(10);
  return rows
    .filter((row) => row.lastBatchAt)
    .map((row) => {
      const until = new Date(row.createdAt.getTime() + UNDO_HOURS * HOUR_MS);
      return {
        id: row.id,
        source: row.source,
        createdAt: row.createdAt,
        summary: readSummary(row.summary),
        undoneAt: row.undoneAt,
        undoSummary: readUndo(row.undoSummary),
        undoableUntil: !row.undoneAt && until > now ? until : null,
      };
    });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Ids among `ids` that something outside this import points at: a timeline line or next step it did not
 * write. Checked per column (card, person, organization). */
async function touchedBy(tx: Tx, importId: string, column: "cardId" | "personId" | "organizationId", ids: string[]) {
  if (!ids.length) return new Set<string>();
  const foreign = (table: typeof activities | typeof nextActions) =>
    and(inArray(table[column], ids), or(isNull(table.importId), ne(table.importId, importId)));
  const [lines, steps] = await Promise.all([
    tx.selectDistinct({ id: activities[column] }).from(activities).where(foreign(activities)),
    tx.selectDistinct({ id: nextActions[column] }).from(nextActions).where(foreign(nextActions)),
  ]);
  return new Set([...lines, ...steps].map((row) => row.id).filter((id): id is string => Boolean(id)));
}

export async function undoImport(workspaceId: string, importId: string, now = new Date()): Promise<{ ok: true; summary: UndoSummary } | { ok: false; error: string }> {
  return db.transaction(async (tx) => {
    const [record] = await tx
      .select()
      .from(imports)
      .where(and(eq(imports.id, importId), eq(imports.workspaceId, workspaceId)))
      .for("update");
    if (!record) return { ok: false as const, error: "That import is not on this book." };
    if (record.undoneAt) return { ok: false as const, error: "That import was already undone." };
    if (now.getTime() - record.createdAt.getTime() > UNDO_HOURS * HOUR_MS) {
      return { ok: false as const, error: `Imports can be undone for ${UNDO_HOURS} hours. This one is older.` };
    }
    // A few seconds' grace: the import's own writes are stamped by the app and the database clocks.
    const since = new Date((record.lastBatchAt ?? record.createdAt).getTime() + 5000);
    const mine = (table: typeof cards | typeof people | typeof organizations) => and(eq(table.workspaceId, workspaceId), eq(table.importId, importId));

    // Deals it added, unless they moved, changed, or got a note or step of someone else's since.
    const addedCards = await tx.select({ id: cards.id, updatedAt: cards.updatedAt }).from(cards).where(mine(cards));
    const cardIds = addedCards.map((card) => card.id);
    const cardTouched = await touchedBy(tx, importId, "cardId", cardIds);
    if (cardIds.length) {
      const ticked = await tx.selectDistinct({ id: checklistItems.cardId }).from(checklistItems).where(and(inArray(checklistItems.cardId, cardIds), eq(checklistItems.done, true)));
      ticked.forEach((row) => cardTouched.add(row.id));
    }
    const keptCards = addedCards.filter((card) => card.updatedAt > since || cardTouched.has(card.id)).map((card) => card.id);
    const goneCards = cardIds.filter((id) => !keptCards.includes(id));
    if (goneCards.length) await tx.delete(cards).where(inArray(cards.id, goneCards));

    // People it added, unless changed, written to, or on a deal that stays.
    const addedPeople = await tx.select({ id: people.id, updatedAt: people.updatedAt }).from(people).where(mine(people));
    const peopleIds = addedPeople.map((person) => person.id);
    const personTouched = await touchedBy(tx, importId, "personId", peopleIds);
    if (peopleIds.length) {
      const [mailed, onCards] = await Promise.all([
        tx.selectDistinct({ id: messages.personId }).from(messages).where(inArray(messages.personId, peopleIds)),
        tx.selectDistinct({ id: cards.personId }).from(cards).where(inArray(cards.personId, peopleIds)),
      ]);
      [...mailed, ...onCards].forEach((row) => row.id && personTouched.add(row.id));
    }
    const keptPeople = addedPeople.filter((person) => person.updatedAt > since || personTouched.has(person.id)).map((person) => person.id);
    const gonePeople = peopleIds.filter((id) => !keptPeople.includes(id));
    if (gonePeople.length) await tx.delete(people).where(inArray(people.id, gonePeople));

    // Organizations it added, unless changed, written to, or still holding a person or a deal.
    const addedOrganizations = await tx.select({ id: organizations.id, updatedAt: organizations.updatedAt }).from(organizations).where(mine(organizations));
    const organizationIds = addedOrganizations.map((organization) => organization.id);
    const organizationTouched = await touchedBy(tx, importId, "organizationId", organizationIds);
    if (organizationIds.length) {
      const [members, deals] = await Promise.all([
        tx.selectDistinct({ id: people.organizationId }).from(people).where(inArray(people.organizationId, organizationIds)),
        tx.selectDistinct({ id: cards.organizationId }).from(cards).where(inArray(cards.organizationId, organizationIds)),
      ]);
      [...members, ...deals].forEach((row) => row.id && organizationTouched.add(row.id));
    }
    const keptOrganizations = addedOrganizations
      .filter((organization) => organization.updatedAt > since || organizationTouched.has(organization.id))
      .map((organization) => organization.id);
    const goneOrganizations = organizationIds.filter((id) => !keptOrganizations.includes(id));
    if (goneOrganizations.length) await tx.delete(organizations).where(inArray(organizations.id, goneOrganizations));

    // Stages it made that nothing uses now: no card in them and no rule pointing at them.
    await tx.execute(sql`
      delete from stages s
      where s.workspace_id = ${workspaceId} and s.import_id = ${importId}
        and not exists (select 1 from cards c where c.stage_id = s.id)
        and not exists (
          select 1 from automations a
          where a.stage_id = s.id or a.move_to_stage_id = s.id or a.card_stage_id = s.id
        )
    `);
    // A board the import laid out from its file goes back to how it was, if no deal is left on it:
    // the stages it removed come back (same ids), in their old order. A board where deals stayed
    // (someone worked on them) keeps the file's stages.
    const before = record.boardBefore;
    if (before) {
      const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(cards).where(eq(cards.pipelineId, before.pipelineId));
      if ((left?.n ?? 0) === 0) {
        const present = await tx.select({ id: stages.id }).from(stages).where(eq(stages.pipelineId, before.pipelineId));
        const have = new Set(present.map((stage) => stage.id));
        const missing = before.stages.filter((stage) => !have.has(stage.id));
        if (missing.length) {
          await tx.insert(stages).values(
            missing.map((stage) => ({ id: stage.id, workspaceId, pipelineId: before.pipelineId, name: stage.name, position: 20_000 + stage.position, kind: stage.kind })),
          );
        }
        for (const stage of before.stages) {
          await tx.update(stages).set({ name: stage.name, position: 20_000 + stage.position }).where(eq(stages.id, stage.id));
        }
        // Anything else still there (a stage it made that a rule now points at) goes after them.
        for (const stage of present.filter((stage) => !before.stages.some((old) => old.id === stage.id))) {
          await tx.update(stages).set({ position: 30_000 }).where(eq(stages.id, stage.id));
        }
      }
    }

    // Close the gaps those leave, so each board's stages stay numbered 0, 1, 2, ...
    await tx.execute(sql`
      update stages s set position = ordered.n
      from (
        select id, row_number() over (partition by pipeline_id order by position) - 1 as n
        from stages where workspace_id = ${workspaceId}
      ) ordered
      where s.id = ordered.id and s.position <> ordered.n
    `);

    // Its notes and open next steps on records that stay, except records it added that were kept
    // because someone worked on them: those keep everything.
    const keptOwn = (table: typeof activities | typeof nextActions) =>
      and(
        keptCards.length ? sql`(${table.cardId} is null or ${table.cardId} not in ${keptCards})` : undefined,
        keptPeople.length ? sql`(${table.personId} is null or ${table.personId} not in ${keptPeople})` : undefined,
        keptOrganizations.length ? sql`(${table.organizationId} is null or ${table.organizationId} not in ${keptOrganizations})` : undefined,
      );
    const notes = await tx
      .delete(activities)
      .where(and(eq(activities.workspaceId, workspaceId), eq(activities.importId, importId), eq(activities.kind, "note"), keptOwn(activities)))
      .returning({ id: activities.id });
    const steps = await tx
      .delete(nextActions)
      .where(and(eq(nextActions.workspaceId, workspaceId), eq(nextActions.importId, importId), eq(nextActions.done, false), keptOwn(nextActions)))
      .returning({ id: nextActions.id });

    const summary: UndoSummary = {
      removed: { deals: goneCards.length, people: gonePeople.length, organizations: goneOrganizations.length, notes: notes.length, nextActions: steps.length },
      kept: { deals: keptCards.length, people: keptPeople.length, organizations: keptOrganizations.length },
    };
    await tx.update(imports).set({ undoneAt: now, undoSummary: summary }).where(eq(imports.id, importId));
    return { ok: true as const, summary };
  });
}
