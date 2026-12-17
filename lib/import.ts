// Writes one batch of imported rows to a book. The import page parses the file and sends rows in batches;
// every row is normalized again here, matched against what the book already has, and written in one
// transaction per batch, so a failed batch leaves nothing half-written.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, cards, checklistItems, imports, nextActions, organizations, people, pipelines, stages } from "@/lib/db/schema";
import {
  MAX_NEW_STAGES,
  newStageName,
  newStageValue,
  normalizeRow,
  resolveStage,
  stageKey,
  type DealPart,
  type OrganizationPart,
  type StageOption,
  type UnifiedRow,
} from "@/lib/import-deals";
import { ONBOARDING_STEPS } from "@/lib/pipelines";
import type { PipelineKind } from "@/lib/types";
import {
  BATCH_ROWS,
  LIMITS,
  companyDomain,
  addBookSummaries,
  emptyBookSummary,
  normalizeHeader,
  readSummary,
  type BookSummary,
  type DuplicateMode,
} from "@/lib/import-fields";

export type ImportOptions = { duplicates: DuplicateMode; source: string };

export function importSource(value: unknown) {
  const name = typeof value === "string" ? value.split(/[\\/]/).pop() ?? "" : "";
  const clean = name.replace(/[\r\n\t]+/g, " ").trim().slice(0, LIMITS.source);
  return clean || "a pasted list";
}

function personKey(row: { email: string | null; name: string }) {
  return row.email ? `email:${row.email}` : `name:${row.name.toLowerCase()}`;
}

function organizationKey(row: { domain: string | null; name: string }) {
  return row.domain ? `domain:${row.domain}` : `name:${row.name.toLowerCase()}`;
}

/** The changes a duplicate row makes to an existing record, by the chosen mode. */
function changesFor<T extends Record<string, unknown>>(existing: T, incoming: Partial<T>, mode: DuplicateMode) {
  const changes: Partial<T> = {};
  if (mode === "skip") return changes;
  for (const [field, value] of Object.entries(incoming) as [keyof T, T[keyof T]][]) {
    if (value === null || value === undefined || value === "") continue;
    const current = existing[field];
    if (mode === "fill" && current !== null && current !== "") continue;
    if (current !== value) changes[field] = value;
  }
  return changes;
}

function createdBody(source: string) {
  return `Imported from ${source}.`;
}

function noteBody(note: string) {
  return `Imported details:\n${note}`;
}

// The one import page ------------------------------------------------------------------------

export type DealOptions = {
  board: PipelineKind;
  stageMap: Record<string, string>;
  /** "Use the stages from your file": the board's open stages become these, in this order, when the
   * board has no deals. Otherwise the names are added as new stages instead. */
  layout?: string[] | null;
};
export type BookImportOptions = ImportOptions & { deals: DealOptions | null; importId?: string | null };

type Counts = BookSummary["people"];
type PersonMatch = { id: string; name: string; email: string | null; phone: string | null; title: string | null; organizationId: string | null };

function emailDomainOrganization(email: string | null) {
  const domain = email ? companyDomain(email.split("@")[1] ?? "") : null;
  return domain ? { name: domain, domain, industry: null } : null;
}

function count(counts: Counts, changed: boolean) {
  if (changed) counts.updated += 1;
  else counts.unchanged += 1;
}

/** Lays out a board from the file: its open stages become `layout`, in that order, before Won and
 * Lost. Only on a board with no deals; the first batch of an import does it, later batches find it
 * done. Stages kept by name keep their ids; an open stage the file does not name is removed, unless
 * an automation points at it (then it stays, after the file's). The board as it was is saved on the
 * import for undo. Returns the matching for the layout's names (and blank stages, to the first one).
 * On a board that has deals, nothing is removed: the names come back as "new stage" picks. */
async function layOutBoard(
  workspaceId: string,
  importId: string | null,
  board: PipelineKind,
  layout: string[],
  existing: (StageOption & { pipelineId: string })[],
): Promise<Record<string, string>> {
  const asNew = () => Object.fromEntries(layout.map((name) => [stageKey(board, name), newStageValue(name)]));
  const found = () => {
    const own = existing.filter((stage) => stage.board === board);
    const picks: Record<string, string> = {};
    for (const name of layout) {
      const same = own.find((stage) => normalizeHeader(stage.name) === normalizeHeader(name));
      if (same) picks[stageKey(board, name)] = same.id;
    }
    const first = own.find((stage) => normalizeHeader(stage.name) === normalizeHeader(layout[0]));
    if (first) picks[stageKey(board, "")] = first.id;
    return picks;
  };
  if (!importId) return asNew();

  let fallBack = false;
  await db.transaction(async (tx) => {
    const [record] = await tx.select({ boardBefore: imports.boardBefore }).from(imports).where(eq(imports.id, importId)).for("update");
    const [pipeline] = await tx
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(and(eq(pipelines.workspaceId, workspaceId), eq(pipelines.kind, board)));
    if (!record || !pipeline) {
      fallBack = true;
      return;
    }
    // An earlier batch of this import laid it out already: only the matching is needed.
    if (record.boardBefore?.pipelineId === pipeline.id) return;
    const current = await tx
      .select({ id: stages.id, name: stages.name, position: stages.position, kind: stages.kind })
      .from(stages)
      .where(eq(stages.pipelineId, pipeline.id))
      .orderBy(asc(stages.position))
      .for("update");
    const [deals] = await tx.select({ n: sql<number>`count(*)::int` }).from(cards).where(eq(cards.pipelineId, pipeline.id));
    if ((deals?.n ?? 0) > 0) {
      fallBack = true;
      return;
    }

    const open = current.filter((stage) => stage.kind === "open");
    const closing = current.filter((stage) => stage.kind !== "open");
    const referenced = new Set(
      rowsOf<{ id: string }>(
        await tx.execute(sql`
          select s.id from stages s
          where s.pipeline_id = ${pipeline.id}
            and exists (select 1 from automations a where a.stage_id = s.id or a.move_to_stage_id = s.id or a.card_stage_id = s.id)
        `),
      ).map((row) => row.id),
    );

    const order: string[] = [];
    const used = new Set<string>();
    for (const name of layout) {
      const same = open.find((stage) => !used.has(stage.id) && normalizeHeader(stage.name) === normalizeHeader(name));
      if (same) {
        used.add(same.id);
        order.push(same.id);
        continue;
      }
      const [created] = await tx
        .insert(stages)
        // Placed past the end for now; every position is set below.
        .values({ workspaceId, pipelineId: pipeline.id, name, position: 1000 + order.length, kind: "open", importId })
        .returning({ id: stages.id });
      order.push(created.id);
    }
    const leftover = open.filter((stage) => !used.has(stage.id));
    const removed = leftover.filter((stage) => !referenced.has(stage.id)).map((stage) => stage.id);
    if (removed.length) await tx.delete(stages).where(inArray(stages.id, removed));
    const kept = leftover.filter((stage) => referenced.has(stage.id)).map((stage) => stage.id);

    const final = [...order, ...kept, ...closing.map((stage) => stage.id)];
    // Two passes so no two stages share a position on the way.
    for (const [index, id] of final.entries()) await tx.update(stages).set({ position: 10_000 + index }).where(eq(stages.id, id));
    for (const [index, id] of final.entries()) await tx.update(stages).set({ position: index }).where(eq(stages.id, id));

    await tx
      .update(imports)
      .set({ boardBefore: { pipelineId: pipeline.id, stages: current.map((stage) => ({ id: stage.id, name: stage.name, position: stage.position, kind: stage.kind })) } })
      .where(eq(imports.id, importId));
  });

  if (fallBack) return asNew();
  existing = await db
    .select({ id: stages.id, name: stages.name, kind: stages.kind, position: stages.position, board: pipelines.kind, pipelineId: pipelines.id })
    .from(stages)
    .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
    .where(eq(stages.workspaceId, workspaceId));
  return found();
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === "object" && "rows" in result && Array.isArray(result.rows)) return result.rows as T[];
  return [];
}

/** Makes the stages the stage matching asked for ("New stage"), on the board each file stage is on,
 * just before the board's closing stages, and returns the matching with their ids in place. A stage
 * of that name already on the board (an earlier batch made it) is used instead. Picks past
 * MAX_NEW_STAGES are dropped, so those deals fall back to the best guess. */
async function makeImportStages(
  workspaceId: string,
  importId: string | null,
  stageMap: Record<string, string>,
  existing: (StageOption & { pipelineId: string })[],
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const wanted: { key: string; board: PipelineKind; name: string }[] = [];
  for (const [key, pick] of Object.entries(stageMap)) {
    const name = newStageName(pick);
    if (!name) {
      result[key] = pick;
      continue;
    }
    const board = key.split(":")[0];
    if (board === "sales" || board === "onboarding") wanted.push({ key, board, name });
  }
  if (!wanted.length) return result;

  await db.transaction(async (tx) => {
    const boards = await tx
      .select({ id: pipelines.id, kind: pipelines.kind })
      .from(pipelines)
      .where(eq(pipelines.workspaceId, workspaceId));
    let made = 0;
    const byName = new Map(existing.map((stage) => [`${stage.board}:${normalizeHeader(stage.name)}`, stage.id]));
    for (const entry of wanted) {
      const same = byName.get(`${entry.board}:${normalizeHeader(entry.name)}`);
      if (same) {
        result[entry.key] = same;
        continue;
      }
      const pipeline = boards.find((board) => board.kind === entry.board);
      if (!pipeline || made >= MAX_NEW_STAGES) continue;
      // Lock the board's stages while shifting the closing ones down a place.
      const current = await tx
        .select({ id: stages.id, position: stages.position, kind: stages.kind })
        .from(stages)
        .where(eq(stages.pipelineId, pipeline.id))
        .orderBy(asc(stages.position))
        .for("update");
      const closing = current.find((stage) => stage.kind !== "open");
      const position = closing ? closing.position : current.length;
      for (const stage of current.filter((stage) => stage.position >= position).sort((a, b) => b.position - a.position)) {
        await tx.update(stages).set({ position: stage.position + 1 }).where(eq(stages.id, stage.id));
      }
      const [created] = await tx
        .insert(stages)
        .values({ workspaceId, pipelineId: pipeline.id, name: entry.name, position, kind: "open", importId })
        .returning({ id: stages.id });
      if (!created) continue;
      made += 1;
      byName.set(`${entry.board}:${normalizeHeader(entry.name)}`, created.id);
      result[entry.key] = created.id;
    }
  });
  return result;
}

/** One batch from the one import page: people, organizations, and deals, linked as each row has them. */
export async function importRows(workspaceId: string, rawRows: unknown[], options: BookImportOptions): Promise<BookSummary> {
  const summary = emptyBookSummary();
  const now = new Date();
  const importId = options.importId ?? null;
  const rows: UnifiedRow[] = [];
  for (const raw of rawRows.slice(0, BATCH_ROWS)) {
    const result = normalizeRow(raw, options.deals !== null, now);
    if (result.ok) rows.push(result.row);
    else summary.problems.push({ line: result.line, reason: result.reason });
  }
  if (!rows.length) return summary;

  const loadStages = () =>
    db
      .select({ id: stages.id, name: stages.name, kind: stages.kind, position: stages.position, board: pipelines.kind, pipelineId: pipelines.id })
      .from(stages)
      .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
      .where(eq(stages.workspaceId, workspaceId));
  let stageOptions: (StageOption & { pipelineId: string })[] = options.deals ? await loadStages() : [];
  if (options.deals?.layout?.length) {
    const laid = await layOutBoard(workspaceId, importId, options.deals.board, options.deals.layout, stageOptions);
    options = { ...options, deals: { ...options.deals, stageMap: { ...options.deals.stageMap, ...laid } } };
    stageOptions = await loadStages();
  }
  if (options.deals && Object.values(options.deals.stageMap).some((pick) => newStageName(pick))) {
    const made = await makeImportStages(workspaceId, importId, options.deals.stageMap, stageOptions);
    options = { ...options, deals: { ...options.deals, stageMap: made } };
    stageOptions = await loadStages();
  }
  const pipelineFor = new Map(stageOptions.map((stage) => [stage.id, stage.pipelineId]));

  await db.transaction(async (tx) => {
    // People already on the book, found before anything is written: a deal with no organization uses
    // its person's.
    const personRows = rows.filter((row) => row.person);
    const emails = [...new Set(personRows.flatMap((row) => (row.person!.email ? [row.person!.email] : [])))];
    const names = [...new Set(personRows.map((row) => row.person!.name.toLowerCase()))];
    const existingPeople: PersonMatch[] = names.length
      ? await tx
          .select({ id: people.id, name: people.name, email: people.email, phone: people.phone, title: people.title, organizationId: people.organizationId })
          .from(people)
          .where(
            and(
              eq(people.workspaceId, workspaceId),
              emails.length
                ? sql`(lower(${people.email}) in ${emails} or lower(${people.name}) in ${names})`
                : sql`lower(${people.name}) in ${names}`,
            ),
          )
      : [];
    const byEmail = new Map(existingPeople.filter((row) => row.email).map((row) => [row.email!.toLowerCase(), row]));
    const byNameNoEmail = new Map(existingPeople.filter((row) => !row.email).map((row) => [row.name.toLowerCase(), row]));
    const byName = new Map(existingPeople.map((row) => [row.name.toLowerCase(), row]));
    const matchPerson = (person: NonNullable<UnifiedRow["person"]>) =>
      person.email ? byEmail.get(person.email) ?? byNameNoEmail.get(person.name.toLowerCase()) : byName.get(person.name.toLowerCase());

    // Organizations: each row's own, or for a deal without one, its person's, their work email's
    // domain, or else their name.
    const knownOrganization = new Map<UnifiedRow, string>();
    for (const row of rows) {
      if (row.organization || !row.deal || !row.person) continue;
      const found = matchPerson(row.person)?.organizationId;
      if (found) knownOrganization.set(row, found);
      else row.organization = emailDomainOrganization(row.person.email) ?? { name: row.person.name, domain: null, industry: null };
    }

    const domainForName = new Map<string, string>();
    for (const row of rows) {
      const organization = row.organization;
      if (organization?.domain && !domainForName.has(organization.name.toLowerCase())) domainForName.set(organization.name.toLowerCase(), organization.domain);
    }
    const wanted = new Map<string, OrganizationPart>();
    for (const row of rows) {
      const organization = row.organization;
      if (!organization) continue;
      if (!organization.domain) organization.domain = domainForName.get(organization.name.toLowerCase()) ?? null;
      const key = organizationKey(organization);
      const first = wanted.get(key);
      if (!first) wanted.set(key, { ...organization });
      else if (first.industry === null) first.industry = organization.industry;
    }

    const organizationIds = new Map<string, string>();
    const organizationNames = new Map<string, string>();
    if (wanted.size) {
      const orgNames = [...new Set([...wanted.values()].map((entry) => entry.name.toLowerCase()))];
      const domains = [...new Set([...wanted.values()].flatMap((entry) => (entry.domain ? [entry.domain] : [])))];
      const existing = await tx
        .select({ id: organizations.id, name: organizations.name, domain: organizations.domain, industry: organizations.industry })
        .from(organizations)
        .where(
          and(
            eq(organizations.workspaceId, workspaceId),
            domains.length
              ? sql`(lower(${organizations.name}) in ${orgNames} or ${organizations.domain} in ${domains})`
              : sql`lower(${organizations.name}) in ${orgNames}`,
          ),
        );
      const orgByDomain = new Map(existing.filter((row) => row.domain).map((row) => [row.domain as string, row]));
      // Two organizations can share a name; the one the row's people already belong to wins.
      const theirs = new Set(personRows.flatMap((row) => matchPerson(row.person!)?.organizationId ?? []));
      const orgByName = new Map<string, (typeof existing)[number]>();
      for (const row of existing) {
        const name = row.name.toLowerCase();
        if (!orgByName.has(name) || theirs.has(row.id)) orgByName.set(name, row);
      }
      const toCreate: { key: string; entry: OrganizationPart }[] = [];
      for (const [key, entry] of wanted) {
        const named = orgByName.get(entry.name.toLowerCase());
        const found =
          (entry.domain && orgByDomain.get(entry.domain)) ||
          (named && (!entry.domain || !named.domain || named.domain === entry.domain) ? named : undefined);
        if (!found) {
          toCreate.push({ key, entry });
          continue;
        }
        organizationIds.set(key, found.id);
        organizationNames.set(found.id, found.name);
        if (options.duplicates === "skip") {
          summary.organizations.skipped += 1;
          continue;
        }
        const changes = changesFor(found, { domain: entry.domain, industry: entry.industry }, options.duplicates);
        // A domain another organization already has is left alone rather than failing the batch.
        if (changes.domain && orgByDomain.has(changes.domain)) delete changes.domain;
        if (Object.keys(changes).length) {
          await tx.update(organizations).set({ ...changes, updatedAt: new Date() }).where(eq(organizations.id, found.id));
          Object.assign(found, changes);
        }
        count(summary.organizations, Object.keys(changes).length > 0);
      }
      if (toCreate.length) {
        const created = await tx
          .insert(organizations)
          .values(toCreate.map(({ entry }) => ({ workspaceId, importId, name: entry.name, domain: entry.domain, industry: entry.industry })))
          .returning({ id: organizations.id, name: organizations.name });
        created.forEach((row, index) => {
          organizationIds.set(toCreate[index].key, row.id);
          organizationNames.set(row.id, row.name);
        });
        await tx.insert(activities).values(
          created.map((row) => ({ workspaceId, importId, organizationId: row.id, kind: "created" as const, body: createdBody(options.source) })),
        );
        summary.organizations.created += created.length;
      }
    }
    const organizationOf = (row: UnifiedRow) =>
      knownOrganization.get(row) ?? (row.organization ? organizationIds.get(organizationKey(row.organization)) ?? null : null);

    // People.
    const personIds = new Map<string, string>();
    const freshPeople = new Map<string, { person: NonNullable<UnifiedRow["person"]>; organizationId: string | null }>();
    const seenPeople = new Set<string>();
    for (const row of personRows) {
      const person = row.person!;
      const key = personKey(person);
      const organizationId = organizationOf(row);
      if (seenPeople.has(key)) {
        summary.merged += 1;
        const pending = freshPeople.get(key);
        if (pending) {
          pending.person = { ...pending.person, phone: pending.person.phone ?? person.phone, title: pending.person.title ?? person.title };
          pending.organizationId ??= organizationId;
        }
        continue;
      }
      seenPeople.add(key);
      const match = matchPerson(person);
      if (!match) {
        freshPeople.set(key, { person, organizationId });
        continue;
      }
      personIds.set(key, match.id);
      if (options.duplicates === "skip") {
        summary.people.skipped += 1;
        continue;
      }
      const changes = changesFor(match, { name: person.name, email: person.email, phone: person.phone, title: person.title, organizationId }, options.duplicates);
      if (options.duplicates !== "overwrite") delete changes.name;
      if (Object.keys(changes).length) {
        await tx.update(people).set({ ...changes, updatedAt: new Date() }).where(eq(people.id, match.id));
        Object.assign(match, changes);
      }
      count(summary.people, Object.keys(changes).length > 0);
    }
    if (freshPeople.size) {
      const entries = [...freshPeople.entries()];
      const created = await tx
        .insert(people)
        .values(entries.map(([, { person, organizationId }]) => ({ workspaceId, importId, ...person, organizationId })))
        .returning({ id: people.id });
      created.forEach((row, index) => personIds.set(entries[index][0], row.id));
      await tx.insert(activities).values(
        created.map((row, index) => ({
          workspaceId,
          importId,
          personId: row.id,
          organizationId: entries[index][1].organizationId,
          kind: "created" as const,
          body: createdBody(options.source),
        })),
      );
      summary.people.created += created.length;
    }
    const personOf = (row: UnifiedRow) => (row.person ? personIds.get(personKey(row.person)) ?? null : null);

    // Deals.
    const cardOf = new Map<UnifiedRow, string>();
    if (options.deals) {
      const deals = options.deals;
      type Planned = { key: string; rows: UnifiedRow[]; deal: DealPart; stage: StageOption; organizationId: string; personId: string | null; title: string };
      const planned = new Map<string, Planned>();
      for (const row of rows) {
        if (!row.deal) continue;
        const organizationId = organizationOf(row);
        const stage = resolveStage(row.deal, deals.board, deals.stageMap, stageOptions);
        if (!organizationId || !stage) {
          summary.problems.push({ line: row.line, reason: stage ? "The deal's organization could not be added" : "That board has no stages" });
          continue;
        }
        const title = row.deal.title ?? organizationNames.get(organizationId) ?? row.organization?.name ?? "Deal";
        const key = `${stage.board}|${organizationId}|${title.toLowerCase()}`;
        const first = planned.get(key);
        if (first) {
          summary.merged += 1;
          first.rows.push(row);
          first.deal.valueCents ??= row.deal.valueCents;
          first.personId ??= personOf(row);
          continue;
        }
        planned.set(key, { key, rows: [row], deal: { ...row.deal }, stage, organizationId, personId: personOf(row), title });
      }

      if (planned.size) {
        const all = [...planned.values()];
        const titles = [...new Set(all.map((entry) => entry.title.toLowerCase()))];
        const orgIds = [...new Set(all.map((entry) => entry.organizationId))];
        const existingCards = await tx
          .select({ id: cards.id, pipelineId: cards.pipelineId, stageId: cards.stageId, organizationId: cards.organizationId, personId: cards.personId, title: cards.title, valueCents: cards.valueCents, updatedAt: cards.updatedAt })
          .from(cards)
          .where(and(eq(cards.workspaceId, workspaceId), inArray(cards.organizationId, orgIds), sql`lower(${cards.title}) in ${titles}`));
        const cardByKey = new Map(existingCards.map((card) => [`${card.pipelineId}|${card.organizationId}|${card.title.toLowerCase()}`, card]));
        const stageName = new Map(stageOptions.map((stage) => [stage.id, stage.name]));

        const fresh: Planned[] = [];
        for (const entry of all) {
          const pipelineId = pipelineFor.get(entry.stage.id)!;
          const match = cardByKey.get(`${pipelineId}|${entry.organizationId}|${entry.title.toLowerCase()}`);
          if (!match) {
            fresh.push(entry);
            continue;
          }
          entry.rows.forEach((row) => cardOf.set(row, match.id));
          if (options.duplicates === "skip") {
            summary.deals.skipped += 1;
            continue;
          }
          const valueCents = entry.stage.board === "sales" ? entry.deal.valueCents : null;
          const changes = changesFor(match, { valueCents, personId: entry.personId }, options.duplicates) as Partial<typeof match>;
          const moved = options.duplicates === "overwrite" && match.stageId !== entry.stage.id;
          if (moved) changes.stageId = entry.stage.id;
          // An import is not activity on the deal: the last-moved time only moves to a later date the file gives.
          const last = entry.deal.lastActivity;
          if (last && last > match.updatedAt) changes.updatedAt = last;
          if (Object.keys(changes).length) await tx.update(cards).set(changes).where(eq(cards.id, match.id));
          if (moved) {
            await tx.insert(activities).values({
              workspaceId,
              importId,
              cardId: match.id,
              personId: entry.personId ?? match.personId,
              organizationId: match.organizationId,
              kind: "stage_change",
              body: `Moved from ${stageName.get(match.stageId) ?? "the last stage"} to ${entry.stage.name} by an import from ${options.source}.`,
            });
          }
          count(summary.deals, Object.keys(changes).some((field) => field !== "updatedAt"));
        }

        if (fresh.length) {
          const created = await tx
            .insert(cards)
            .values(
              fresh.map((entry) => {
                const createdAt = entry.deal.createdAt ?? now;
                const last = entry.deal.lastActivity ?? entry.deal.createdAt ?? now;
                return {
                  workspaceId,
                  importId,
                  pipelineId: pipelineFor.get(entry.stage.id)!,
                  stageId: entry.stage.id,
                  organizationId: entry.organizationId,
                  personId: entry.personId,
                  title: entry.title,
                  valueCents: entry.stage.board === "sales" ? entry.deal.valueCents : null,
                  createdAt,
                  updatedAt: last > createdAt ? last : createdAt,
                };
              }),
            )
            .returning({ id: cards.id });
          created.forEach((card, index) => fresh[index].rows.forEach((row) => cardOf.set(row, card.id)));
          await tx.insert(activities).values(
            created.map((card, index) => ({
              workspaceId,
              importId,
              cardId: card.id,
              personId: fresh[index].personId,
              organizationId: fresh[index].organizationId,
              kind: "created" as const,
              body: createdBody(options.source),
              createdAt: fresh[index].deal.createdAt ?? now,
            })),
          );
          const checklists = created.flatMap((card, index) =>
            fresh[index].stage.board === "onboarding" ? ONBOARDING_STEPS.map((label, position) => ({ cardId: card.id, label, done: false, position })) : [],
          );
          if (checklists.length) await tx.insert(checklistItems).values(checklists);
          summary.deals.created += created.length;
        }

        // Next steps, for deals still open; the same step is not added twice.
        const steps = all.flatMap((entry) => {
          const cardId = cardOf.get(entry.rows[0]);
          const step = entry.rows.map((row) => row.deal!).find((deal) => deal.nextStep);
          return cardId && step?.nextStep && step.nextStepDue && entry.stage.kind === "open"
            ? [{ cardId, text: step.nextStep, dueOn: step.nextStepDue, personId: entry.personId, organizationId: entry.organizationId }]
            : [];
        });
        if (steps.length) {
          const open = await tx
            .select({ cardId: nextActions.cardId, text: nextActions.text })
            .from(nextActions)
            .where(and(eq(nextActions.workspaceId, workspaceId), eq(nextActions.done, false), inArray(nextActions.cardId, steps.map((step) => step.cardId))));
          const already = new Set(open.map((action) => `${action.cardId}|${action.text.toLowerCase()}`));
          const adding = steps.filter((step) => !already.has(`${step.cardId}|${step.text.toLowerCase()}`));
          if (adding.length) {
            await tx.insert(nextActions).values(adding.map((step) => ({ workspaceId, importId, ...step })));
            summary.nextActions += adding.length;
          }
        }
      }
    }

    // Extra columns, as a note on the deal when there is one, and on the person and organization.
    const notes = rows.flatMap((row) => {
      if (!row.note) return [];
      const cardId = cardOf.get(row) ?? null;
      const personId = personOf(row);
      const organizationId = organizationOf(row);
      return cardId || personId || organizationId ? [{ workspaceId, importId, cardId, personId, organizationId, kind: "note" as const, body: noteBody(row.note) }] : [];
    });
    if (notes.length) await tx.insert(activities).values(notes);

    if (importId) {
      // Kept with the import for its list, and stamped last: whatever changes after this, someone else changed.
      const [record] = await tx.select({ summary: imports.summary }).from(imports).where(eq(imports.id, importId)).for("update");
      const total = addBookSummaries(readSummary(record?.summary), { ...summary, problems: [] });
      await tx.update(imports).set({ summary: { ...total, problems: [] }, lastBatchAt: sql`clock_timestamp()` }).where(eq(imports.id, importId));
    }
  });
  return summary;
}
