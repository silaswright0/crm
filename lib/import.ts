// Writes one batch of imported rows to a book. The page parses the file and sends rows in batches;
// every row is normalized again here, matched against what the book already has, and written in one
// transaction per batch, so a failed batch leaves nothing half-written.
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { activities, organizations, people } from "@/lib/db/schema";
import {
  BATCH_ROWS,
  LIMITS,
  emptySummary,
  normalizeOrganization,
  normalizePerson,
  type DuplicateMode,
  type ImportSummary,
  type OrganizationRow,
  type PersonRow,
} from "@/lib/import-fields";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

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

function mergeNote(a: string | null, b: string | null) {
  if (!a) return b;
  if (!b || a.includes(b)) return a;
  const joined = `${a}\n${b}`;
  return joined.length > LIMITS.note ? `${joined.slice(0, LIMITS.note - 1)}…` : joined;
}

/** Rows that mean the same record within one batch become one row: blanks filled from later rows. */
function mergeWithin<T extends { note: string | null }>(rows: T[], key: (row: T) => string, summary: ImportSummary) {
  const merged = new Map<string, T>();
  for (const row of rows) {
    const id = key(row);
    const first = merged.get(id);
    if (!first) {
      merged.set(id, { ...row });
      continue;
    }
    summary.merged += 1;
    for (const [field, value] of Object.entries(row) as [keyof T, T[keyof T]][]) {
      if (field === "note") first.note = mergeNote(first.note, row.note);
      else if ((first[field] === null || first[field] === "") && value !== null) first[field] = value;
    }
  }
  return [...merged.values()];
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

/** Organizations named by a batch of people: found by domain, then by name, or added. */
async function resolveOrganizations(tx: Tx, workspaceId: string, rows: PersonRow[], source: string, summary: ImportSummary) {
  // "Acme Bakery" with a website and "acme bakery" without one in the same batch are one organization.
  const domainForName = new Map<string, string>();
  for (const row of rows) {
    if (row.organization && row.organizationDomain && !domainForName.has(row.organization.toLowerCase())) {
      domainForName.set(row.organization.toLowerCase(), row.organizationDomain);
    }
  }
  for (const row of rows) {
    if (row.organization && !row.organizationDomain) row.organizationDomain = domainForName.get(row.organization.toLowerCase()) ?? null;
  }

  const wanted = new Map<string, { name: string; domain: string | null }>();
  for (const row of rows) {
    if (!row.organization && !row.organizationDomain) continue;
    const name = row.organization ?? row.organizationDomain ?? "";
    const key = organizationKey({ domain: row.organizationDomain, name });
    if (!wanted.has(key)) wanted.set(key, { name, domain: row.organizationDomain });
  }
  const byKey = new Map<string, string>();
  if (!wanted.size) return byKey;

  const names = [...new Set([...wanted.values()].map((entry) => entry.name.toLowerCase()))];
  const domains = [...new Set([...wanted.values()].flatMap((entry) => (entry.domain ? [entry.domain] : [])))];
  const existing = await tx
    .select({ id: organizations.id, name: organizations.name, domain: organizations.domain })
    .from(organizations)
    .where(
      and(
        eq(organizations.workspaceId, workspaceId),
        domains.length
          ? sql`(lower(${organizations.name}) in ${names} or ${organizations.domain} in ${domains})`
          : sql`lower(${organizations.name}) in ${names}`,
      ),
    );
  const byDomain = new Map(existing.filter((row) => row.domain).map((row) => [row.domain as string, row]));
  const byName = new Map(existing.map((row) => [row.name.toLowerCase(), row]));

  const toCreate: { key: string; name: string; domain: string | null }[] = [];
  for (const [key, entry] of wanted) {
    const found = (entry.domain && byDomain.get(entry.domain)) || byName.get(entry.name.toLowerCase());
    if (found) {
      byKey.set(key, found.id);
      if (entry.domain && !found.domain) {
        await tx.update(organizations).set({ domain: entry.domain, updatedAt: new Date() }).where(eq(organizations.id, found.id));
        found.domain = entry.domain;
      }
    } else {
      toCreate.push({ key, name: entry.name, domain: entry.domain });
    }
  }
  if (toCreate.length) {
    const created = await tx
      .insert(organizations)
      .values(toCreate.map((entry) => ({ workspaceId, name: entry.name, domain: entry.domain })))
      .returning({ id: organizations.id });
    created.forEach((row, index) => byKey.set(toCreate[index].key, row.id));
    await tx.insert(activities).values(
      created.map((row) => ({ workspaceId, organizationId: row.id, kind: "created" as const, body: createdBody(source) })),
    );
    summary.organizationsCreated += created.length;
  }
  return byKey;
}

function organizationFor(row: PersonRow, byKey: Map<string, string>) {
  if (!row.organization && !row.organizationDomain) return null;
  const name = row.organization ?? row.organizationDomain ?? "";
  return byKey.get(organizationKey({ domain: row.organizationDomain, name })) ?? null;
}

function validRows<T>(rawRows: unknown[], normalize: (raw: unknown) => { ok: true; row: T } | { ok: false; line: number; reason: string }, summary: ImportSummary) {
  const rows: T[] = [];
  for (const raw of rawRows.slice(0, BATCH_ROWS)) {
    const result = normalize(raw);
    if (result.ok) rows.push(result.row);
    else summary.problems.push({ line: result.line, reason: result.reason });
  }
  return rows;
}

export async function importPeople(workspaceId: string, rawRows: unknown[], options: ImportOptions): Promise<ImportSummary> {
  const summary = emptySummary();
  const rows = mergeWithin(validRows(rawRows, normalizePerson, summary), personKey, summary);
  if (!rows.length) return summary;

  await db.transaction(async (tx) => {
    const organizationIds = await resolveOrganizations(tx, workspaceId, rows, options.source, summary);

    const emails = [...new Set(rows.flatMap((row) => (row.email ? [row.email] : [])))];
    const names = [...new Set(rows.map((row) => row.name.toLowerCase()))];
    const existing = await tx
      .select({
        id: people.id,
        name: people.name,
        email: people.email,
        phone: people.phone,
        title: people.title,
        organizationId: people.organizationId,
      })
      .from(people)
      .where(
        and(
          eq(people.workspaceId, workspaceId),
          emails.length
            ? sql`(lower(${people.email}) in ${emails} or lower(${people.name}) in ${names})`
            : sql`lower(${people.name}) in ${names}`,
        ),
      );
    const byEmail = new Map(existing.filter((row) => row.email).map((row) => [row.email!.toLowerCase(), row]));
    // A row with an email matches by email, or else a same-named person who has no email yet.
    const byNameNoEmail = new Map(existing.filter((row) => !row.email).map((row) => [row.name.toLowerCase(), row]));
    const byName = new Map(existing.map((row) => [row.name.toLowerCase(), row]));

    const fresh: { row: PersonRow; organizationId: string | null }[] = [];
    const notes: { personId: string; organizationId: string | null; note: string }[] = [];
    for (const row of rows) {
      const organizationId = organizationFor(row, organizationIds);
      const match = row.email
        ? byEmail.get(row.email) ?? byNameNoEmail.get(row.name.toLowerCase())
        : byName.get(row.name.toLowerCase());
      if (!match) {
        fresh.push({ row, organizationId });
        continue;
      }
      if (options.duplicates === "skip") {
        summary.skipped += 1;
        continue;
      }
      const changes = changesFor(
        match,
        { name: row.name, email: row.email, phone: row.phone, title: row.title, organizationId },
        options.duplicates,
      );
      // A person's name is how they were matched or already reads fine; only overwrite replaces it.
      if (options.duplicates !== "overwrite") delete changes.name;
      if (Object.keys(changes).length) {
        await tx.update(people).set({ ...changes, updatedAt: new Date() }).where(eq(people.id, match.id));
        Object.assign(match, changes);
        summary.updated += 1;
      } else {
        summary.unchanged += 1;
      }
      if (row.note) notes.push({ personId: match.id, organizationId: match.organizationId, note: row.note });
    }

    if (fresh.length) {
      const created = await tx
        .insert(people)
        .values(
          fresh.map(({ row, organizationId }) => ({
            workspaceId,
            name: row.name,
            email: row.email,
            phone: row.phone,
            title: row.title,
            organizationId,
          })),
        )
        .returning({ id: people.id });
      summary.created += created.length;
      await tx.insert(activities).values(
        created.map((person, index) => ({
          workspaceId,
          personId: person.id,
          organizationId: fresh[index].organizationId,
          kind: "created" as const,
          body: createdBody(options.source),
        })),
      );
      created.forEach((person, index) => {
        const note = fresh[index].row.note;
        if (note) notes.push({ personId: person.id, organizationId: fresh[index].organizationId, note });
      });
    }

    if (notes.length) {
      await tx.insert(activities).values(
        notes.map((entry) => ({
          workspaceId,
          personId: entry.personId,
          organizationId: entry.organizationId,
          kind: "note" as const,
          body: noteBody(entry.note),
        })),
      );
    }
  });
  return summary;
}

export async function importOrganizations(workspaceId: string, rawRows: unknown[], options: ImportOptions): Promise<ImportSummary> {
  const summary = emptySummary();
  const rows = mergeWithin(validRows(rawRows, normalizeOrganization, summary), organizationKey, summary);
  if (!rows.length) return summary;

  await db.transaction(async (tx) => {
    const names = [...new Set(rows.map((row) => row.name.toLowerCase()))];
    const domains = [...new Set(rows.flatMap((row) => (row.domain ? [row.domain] : [])))];
    const existing = await tx
      .select({ id: organizations.id, name: organizations.name, domain: organizations.domain, industry: organizations.industry })
      .from(organizations)
      .where(
        and(
          eq(organizations.workspaceId, workspaceId),
          domains.length
            ? sql`(lower(${organizations.name}) in ${names} or ${organizations.domain} in ${domains})`
            : sql`lower(${organizations.name}) in ${names}`,
        ),
      );
    const byDomain = new Map(existing.filter((row) => row.domain).map((row) => [row.domain as string, row]));
    const byName = new Map(existing.map((row) => [row.name.toLowerCase(), row]));

    const fresh: OrganizationRow[] = [];
    const notes: { organizationId: string; note: string }[] = [];
    for (const row of rows) {
      const byItsName = byName.get(row.name.toLowerCase());
      // A name match only counts when the domains do not disagree (two shops can share a name).
      const match =
        (row.domain && byDomain.get(row.domain)) ||
        (byItsName && (!row.domain || !byItsName.domain || byItsName.domain === row.domain) ? byItsName : undefined);
      if (!match) {
        fresh.push(row);
        continue;
      }
      if (options.duplicates === "skip") {
        summary.skipped += 1;
        continue;
      }
      const changes = changesFor(match, { name: row.name, domain: row.domain, industry: row.industry }, options.duplicates);
      if (options.duplicates !== "overwrite") delete changes.name;
      if (Object.keys(changes).length) {
        await tx.update(organizations).set({ ...changes, updatedAt: new Date() }).where(eq(organizations.id, match.id));
        Object.assign(match, changes);
        summary.updated += 1;
      } else {
        summary.unchanged += 1;
      }
      if (row.note) notes.push({ organizationId: match.id, note: row.note });
    }

    if (fresh.length) {
      const created = await tx
        .insert(organizations)
        .values(fresh.map((row) => ({ workspaceId, name: row.name, domain: row.domain, industry: row.industry })))
        .returning({ id: organizations.id });
      summary.created += created.length;
      await tx.insert(activities).values(
        created.map((organization) => ({
          workspaceId,
          organizationId: organization.id,
          kind: "created" as const,
          body: createdBody(options.source),
        })),
      );
      created.forEach((organization, index) => {
        const note = fresh[index].note;
        if (note) notes.push({ organizationId: organization.id, note });
      });
    }

    if (notes.length) {
      await tx.insert(activities).values(
        notes.map((entry) => ({ workspaceId, organizationId: entry.organizationId, kind: "note" as const, body: noteBody(entry.note) })),
      );
    }
  });
  return summary;
}
