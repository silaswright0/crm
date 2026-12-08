import { randomBytes } from "node:crypto";
import { open, seal, sealStored } from "@/lib/secret-box";
import { and, asc, eq, sql } from "drizzle-orm";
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
  workspaces,
} from "@/lib/db/schema";
import { emailAddress, isEmail, organizationDomain, parseDollars, todayISO } from "@/lib/format";
import { messageIdOf, replySubject } from "@/lib/email-text";
import { isRecordId } from "@/lib/ids";
import { companyDomain } from "@/lib/import-fields";
import { tokenHash as webhookTokenHash } from "@/lib/tokens";
import { deliverMail, mailDeliveryFor, mailProblems, verifyMailLogin, type MailProblem } from "@/lib/mail";
import { checkMailHost } from "@/lib/mail-host";
import { isPro, PRO_REQUIRED } from "@/lib/plan";
import { enqueueStageLetters, enqueueStageMoves } from "@/lib/schedule";
import { ONBOARDING_STEPS } from "@/lib/pipelines";
import type { PipelineKind } from "@/lib/types";

export type BookErr = {
  ok: false;
  error: string;
  code?: "missing" | "last" | "full" | "invalid" | "delay" | "move" | "actions" | "host" | "pro" | MailProblem;
  kind?: PipelineKind;
};

export type BookResult<T> = { ok: true; data: T } | BookErr;

function ok<T>(data: T): BookResult<T> {
  return { ok: true, data };
}

function err(error: string, code?: BookErr["code"], kind?: PipelineKind): BookErr {
  return { ok: false, error, code, kind };
}

const DOMAIN_ERROR = "Use a domain like example.com.";

/** null for a blank field, the cleaned host name, or undefined when it is not a domain. */
function domainInput(value: string) {
  if (!value.trim()) return null;
  return organizationDomain(value) ?? undefined;
}

function hasDbCode(error: unknown, code: string) {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && current.code === code) return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

function recordId(value: string) {
  return isRecordId(value) ? value : "";
}

const DAY_HOURS = 24;
const MAX_WAIT_DAYS = 90;

export function waitSpan(daysValue: unknown, hoursValue: unknown) {
  const days = wholeNumber(daysValue, MAX_WAIT_DAYS);
  const hours = wholeNumber(hoursValue, DAY_HOURS - 1);
  if (days === null || hours === null) return null;
  const total = days * DAY_HOURS + hours;
  if (total > MAX_WAIT_DAYS * DAY_HOURS) return null;
  return total;
}

function wholeNumber(value: unknown, max: number) {
  if (value === null || value === undefined) return 0;
  let parsed: number;
  if (typeof value === "number") {
    parsed = value;
  } else {
    const raw = String(value).trim();
    if (!raw) return 0;
    if (!/^\d+$/.test(raw)) return null;
    parsed = Number(raw);
  }
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) return null;
  return parsed;
}

const WAIT_ERROR = "Wait is whole days and hours, up to 90 days.";

function mailFrom(raw: string) {
  const angle = raw.match(/<([^>]+)>/);
  const email = (angle?.[1] ?? raw).trim();
  if (!isEmail(email)) return null;
  return raw.trim();
}

function dueDate(value: string) {
  if (!value) return todayISO();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export async function createPerson(workspaceId: string, input: { name: string; email: string }) {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) return err("A name is required.", "invalid");
  if (email && !isEmail(email)) return err("Use an email address.", "invalid");

  const [person] = await db
    .insert(people)
    .values({ workspaceId, name, email: email || null })
    .returning({ id: people.id });
  if (!person) return err("Could not add the person.");

  await db.insert(activities).values({
    workspaceId,
    personId: person.id,
    kind: "created",
    body: "Added to the book.",
  });
  return ok({ id: person.id });
}

export async function updatePerson(
  workspaceId: string,
  input: {
    id: string;
    name: string;
    email: string;
    phone: string;
    title: string;
    organizationId: string | null;
  },
) {
  const id = recordId(input.id);
  const name = input.name.trim();
  if (!id || !name) return err("A person and a name are required.", "invalid");
  const email = input.email.trim().toLowerCase();
  if (email && !isEmail(email)) return err("Use an email address.", "invalid");
  if (input.organizationId && !recordId(input.organizationId)) return err("That organization id is not valid.", "invalid");
  if (input.organizationId) {
    const [organization] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(and(eq(organizations.id, input.organizationId), eq(organizations.workspaceId, workspaceId)));
    if (!organization) return err("That organization is not on this book.", "missing");
  }

  const [person] = await db
    .update(people)
    .set({
      name,
      email: email || null,
      phone: input.phone.trim() || null,
      title: input.title.trim() || null,
      organizationId: input.organizationId || null,
      updatedAt: new Date(),
    })
    .where(and(eq(people.id, id), eq(people.workspaceId, workspaceId)))
    .returning({ id: people.id });
  if (!person) return err("That person is not on this book.", "missing");
  return ok({ id: person.id });
}

export async function createOrganization(workspaceId: string, input: { name: string; domain: string }) {
  const name = input.name.trim();
  if (!name) return err("A name is required.", "invalid");
  const domain = domainInput(input.domain);
  if (domain === undefined) return err(DOMAIN_ERROR, "invalid");

  const [organization] = await db
    .insert(organizations)
    .values({ workspaceId, name, domain })
    .returning({ id: organizations.id });
  if (!organization) return err("Could not add the organization.");

  await db.insert(activities).values({
    workspaceId,
    organizationId: organization.id,
    kind: "created",
    body: "Added to the book.",
  });
  return ok({ id: organization.id });
}

export async function updateOrganization(
  workspaceId: string,
  input: { id: string; name: string; domain: string; industry: string },
) {
  const id = recordId(input.id);
  const name = input.name.trim();
  if (!id || !name) return err("An organization and a name are required.", "invalid");
  const domain = domainInput(input.domain);
  if (domain === undefined) return err(DOMAIN_ERROR, "invalid");

  const [organization] = await db
    .update(organizations)
    .set({
      name,
      domain,
      industry: input.industry.trim() || null,
      updatedAt: new Date(),
    })
    .where(and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)))
    .returning({ id: organizations.id });
  if (!organization) return err("That organization is not on this book.", "missing");
  return ok({ id: organization.id });
}

async function findOrCreateOrganization(workspaceId: string, name: string) {
  const [existing] = await db
    .select()
    .from(organizations)
    .where(and(eq(organizations.workspaceId, workspaceId), sql`lower(${organizations.name}) = ${name.toLowerCase()}`));
  if (existing) return existing;

  const [created] = await db.insert(organizations).values({ workspaceId, name }).returning();
  if (!created) return null;
  await db.insert(activities).values({
    workspaceId,
    organizationId: created.id,
    kind: "created",
    body: "Added to the book.",
  });
  return created;
}

async function findOrCreatePerson(workspaceId: string, name: string, organizationId: string) {
  const [existing] = await db
    .select()
    .from(people)
    .where(and(eq(people.workspaceId, workspaceId), sql`lower(${people.name}) = ${name.toLowerCase()}`));
  if (existing) {
    if (!existing.organizationId) {
      await db
        .update(people)
        .set({ organizationId, updatedAt: new Date() })
        .where(eq(people.id, existing.id));
    }
    return existing.id;
  }

  const [created] = await db
    .insert(people)
    .values({ workspaceId, name, organizationId })
    .returning({ id: people.id });
  if (!created) return null;
  await db.insert(activities).values({
    workspaceId,
    personId: created.id,
    organizationId,
    kind: "created",
    body: "Added to the book.",
  });
  return created.id;
}

/** Insert a card with its onboarding checklist and its "opened" line. Returns the card id. */
async function openCard(
  workspaceId: string,
  input: {
    pipelineId: string;
    kind: PipelineKind;
    stageId: string;
    organizationId: string;
    personId: string | null;
    title: string;
    valueCents: number | null;
    openedBy: string;
  },
) {
  const [card] = await db
    .insert(cards)
    .values({
      workspaceId,
      pipelineId: input.pipelineId,
      stageId: input.stageId,
      organizationId: input.organizationId,
      personId: input.personId,
      title: input.title,
      valueCents: input.valueCents,
    })
    .returning({ id: cards.id });
  if (!card) return null;
  if (input.kind === "onboarding") {
    await db.insert(checklistItems).values(ONBOARDING_STEPS.map((label, position) => ({ cardId: card.id, label, done: false, position })));
  }
  await db.insert(activities).values({
    workspaceId,
    cardId: card.id,
    personId: input.personId,
    organizationId: input.organizationId,
    kind: "created",
    body: input.openedBy,
  });
  return card.id;
}

export async function createCard(
  workspaceId: string,
  input: { stageId: string; organization: string; person: string; title: string; value: string },
) {
  const stageId = recordId(input.stageId);
  const organizationName = input.organization.trim();
  const personName = input.person.trim();
  if (!stageId || !organizationName) return err("A stage and an organization are required.", "invalid");

  const [stage] = await db
    .select({ stage: stages, pipeline: pipelines })
    .from(stages)
    .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
    .where(and(eq(stages.id, stageId), eq(stages.workspaceId, workspaceId)));
  if (!stage) return err("That stage is not on this book.", "missing");

  const organization = await findOrCreateOrganization(workspaceId, organizationName);
  if (!organization) return err("Could not add the organization.");
  const personId = personName ? await findOrCreatePerson(workspaceId, personName, organization.id) : null;
  if (personName && !personId) return err("Could not add the person.");

  const card = await openCard(workspaceId, {
    pipelineId: stage.pipeline.id,
    kind: stage.pipeline.kind,
    stageId: stage.stage.id,
    organizationId: organization.id,
    personId,
    title: input.title.trim() || organizationName,
    valueCents: stage.pipeline.kind === "sales" ? parseDollars(input.value) : null,
    openedBy: "Opened the card.",
  });
  if (!card) return err("Could not open the card.");
  return ok({ id: card });
}

export async function moveCard(workspaceId: string, cardId: string, stageId: string) {
  if (!recordId(cardId) || !recordId(stageId)) return err("A card and a stage are required.", "invalid");

  const [card] = await db
    .select()
    .from(cards)
    .where(and(eq(cards.id, cardId), eq(cards.workspaceId, workspaceId)));
  const [nextStage] = await db
    .select()
    .from(stages)
    .where(and(eq(stages.id, stageId), eq(stages.workspaceId, workspaceId)));
  if (!card || !nextStage) return err("That card or stage is not on this book.", "missing");
  if (nextStage.pipelineId !== card.pipelineId) return err("Move the card on the same board.", "invalid");
  if (card.stageId === nextStage.id) return ok({ id: card.id, stageId: nextStage.id, stageName: nextStage.name });

  const [previous] = await db.select().from(stages).where(eq(stages.id, card.stageId));
  await db.update(cards).set({ stageId: nextStage.id, updatedAt: new Date() }).where(eq(cards.id, card.id));
  await db.insert(activities).values({
    workspaceId,
    cardId: card.id,
    personId: card.personId,
    organizationId: card.organizationId,
    kind: "stage_change",
    body: `Moved from ${previous?.name ?? "the last stage"} to ${nextStage.name}.`,
  });
  await enqueueStageLetters(workspaceId, card.personId, nextStage.id);
  await enqueueStageMoves(workspaceId, card.id, nextStage.id);
  return ok({ id: card.id, stageId: nextStage.id, stageName: nextStage.name });
}

export async function addStage(workspaceId: string, input: { kind: PipelineKind; name: string }) {
  const name = input.name.trim().slice(0, 40);
  if (!name) return err("A column name is required.", "invalid");

  const [pipeline] = await db
    .select()
    .from(pipelines)
    .where(and(eq(pipelines.workspaceId, workspaceId), eq(pipelines.kind, input.kind)));
  if (!pipeline) return err("That board is not on this book.", "missing");

  const existing = await db.select().from(stages).where(eq(stages.pipelineId, pipeline.id)).orderBy(asc(stages.position));
  const closing = existing.find((stage) => stage.kind !== "open");
  const position = closing ? closing.position : existing.length;

  let createdId = "";
  await db.transaction(async (tx) => {
    const later = existing.filter((stage) => stage.position >= position).sort((a, b) => b.position - a.position);
    for (const stage of later) {
      await tx.update(stages).set({ position: stage.position + 1 }).where(eq(stages.id, stage.id));
    }
    const [created] = await tx
      .insert(stages)
      .values({ workspaceId, pipelineId: pipeline.id, name, position, kind: "open" })
      .returning({ id: stages.id });
    createdId = created?.id ?? "";
  });
  if (!createdId) return err("Could not add the column.");
  return ok({ id: createdId, name, kind: input.kind });
}

export async function renameStage(workspaceId: string, input: { stageId: string; name: string }) {
  const stageId = recordId(input.stageId);
  const name = input.name.trim().slice(0, 40);
  if (!stageId || !name) return err("A column and a name are required.", "invalid");

  const [row] = await db
    .select({ stage: stages, kind: pipelines.kind })
    .from(stages)
    .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
    .where(and(eq(stages.id, stageId), eq(stages.workspaceId, workspaceId)));
  if (!row) return err("That column is not on this book.", "missing");

  await db.update(stages).set({ name }).where(eq(stages.id, row.stage.id));
  return ok({ id: row.stage.id, name, kind: row.kind });
}

export async function moveStage(workspaceId: string, stageId: string, direction: "left" | "right") {
  if (!recordId(stageId) || (direction !== "left" && direction !== "right")) {
    return err("A column and a direction are required.", "invalid");
  }

  const [row] = await db
    .select({ stage: stages })
    .from(stages)
    .where(and(eq(stages.id, stageId), eq(stages.workspaceId, workspaceId)));
  if (!row) return err("That column is not on this book.", "missing");

  const siblings = await db
    .select()
    .from(stages)
    .where(eq(stages.pipelineId, row.stage.pipelineId))
    .orderBy(asc(stages.position));
  const index = siblings.findIndex((stage) => stage.id === row.stage.id);
  const neighbor = siblings[direction === "left" ? index - 1 : index + 1];
  if (!neighbor) return err("That column is already at the end.", "invalid");

  await db.transaction(async (tx) => {
    await tx.update(stages).set({ position: neighbor.position }).where(eq(stages.id, row.stage.id));
    await tx.update(stages).set({ position: row.stage.position }).where(eq(stages.id, neighbor.id));
  });
  return ok({ id: row.stage.id, direction });
}

export async function deleteStage(workspaceId: string, stageId: string) {
  if (!recordId(stageId)) return err("A column is required.", "invalid");

  const [row] = await db
    .select({ stage: stages, kind: pipelines.kind })
    .from(stages)
    .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
    .where(and(eq(stages.id, stageId), eq(stages.workspaceId, workspaceId)));
  if (!row) return err("That column is not on this book.", "missing");

  const siblings = await db
    .select()
    .from(stages)
    .where(eq(stages.pipelineId, row.stage.pipelineId))
    .orderBy(asc(stages.position));
  if (siblings.length <= 1) return err("This board needs a column.", "last", row.kind);

  const [occupied] = await db.select({ id: cards.id }).from(cards).where(eq(cards.stageId, row.stage.id)).limit(1);
  if (occupied) return err("Move the cards off this column first.", "full", row.kind);

  const remaining = siblings.filter((stage) => stage.id !== row.stage.id);
  try {
    await db.transaction(async (tx) => {
      await tx.delete(stages).where(and(eq(stages.id, row.stage.id), eq(stages.workspaceId, workspaceId)));
      for (const [index, stage] of remaining.entries()) {
        if (stage.position !== index) {
          await tx.update(stages).set({ position: index }).where(eq(stages.id, stage.id));
        }
      }
    });
  } catch (error) {
    if (hasDbCode(error, "23503")) return err("Move the cards off this column first.", "full", row.kind);
    throw error;
  }
  return ok({ id: row.stage.id, kind: row.kind });
}

export async function updateCard(
  workspaceId: string,
  input: { id: string; title: string; personId?: string | null; value?: string },
) {
  const id = recordId(input.id);
  const title = input.title.trim().slice(0, 120);
  if (!id || !title) return err("A card and a title are required.", "invalid");
  if (input.personId && !recordId(input.personId)) return err("That person id is not valid.", "invalid");

  const [card] = await db
    .select({ card: cards, kind: pipelines.kind })
    .from(cards)
    .innerJoin(pipelines, eq(cards.pipelineId, pipelines.id))
    .where(and(eq(cards.id, id), eq(cards.workspaceId, workspaceId)));
  if (!card) return err("That card is not on this book.", "missing");

  if (input.personId) {
    const [person] = await db
      .select({ id: people.id })
      .from(people)
      .where(and(eq(people.id, input.personId), eq(people.workspaceId, workspaceId)));
    if (!person) return err("That person is not on this book.", "missing");
  }

  await db
    .update(cards)
    .set({
      title,
      ...(input.personId !== undefined ? { personId: input.personId || null } : {}),
      valueCents:
        input.value === undefined ? card.card.valueCents : card.kind === "sales" ? parseDollars(input.value) : card.card.valueCents,
      updatedAt: new Date(),
    })
    .where(eq(cards.id, id));
  return ok({ id });
}

export async function saveComment(workspaceId: string, input: { id: string; comment: string }) {
  const id = recordId(input.id);
  if (!id) return err("A card is required.", "invalid");
  const comment = input.comment.replace(/\r\n/g, "\n").trim();

  const [card] = await db
    .update(cards)
    .set({ comment: comment || null, updatedAt: new Date() })
    .where(and(eq(cards.id, id), eq(cards.workspaceId, workspaceId)))
    .returning({ id: cards.id });
  if (!card) return err("That card is not on this book.", "missing");
  return ok({ id: card.id });
}

export async function deleteCard(workspaceId: string, id: string) {
  if (!recordId(id)) return err("A card is required.", "invalid");
  const [card] = await db
    .delete(cards)
    .where(and(eq(cards.id, id), eq(cards.workspaceId, workspaceId)))
    .returning({ id: cards.id });
  if (!card) return err("That card is not on this book.", "missing");
  return ok({ id: card.id });
}

export async function addNote(
  workspaceId: string,
  input: { body: string; cardId: string | null; personId: string | null; organizationId: string | null },
) {
  const body = input.body.trim();
  if (!body) return err("A note is required.", "invalid");

  let resolvedPerson = input.personId;
  let resolvedOrg = input.organizationId;
  let resolvedCard = input.cardId;

  if (input.cardId) {
    if (!recordId(input.cardId)) return err("That card id is not valid.", "invalid");
    const [card] = await db
      .select()
      .from(cards)
      .where(and(eq(cards.id, input.cardId), eq(cards.workspaceId, workspaceId)));
    if (!card) return err("That card is not on this book.", "missing");
    resolvedPerson = card.personId;
    resolvedOrg = card.organizationId;
    resolvedCard = card.id;
  } else if (input.personId) {
    if (!recordId(input.personId)) return err("That person id is not valid.", "invalid");
    const [person] = await db
      .select()
      .from(people)
      .where(and(eq(people.id, input.personId), eq(people.workspaceId, workspaceId)));
    if (!person) return err("That person is not on this book.", "missing");
    resolvedPerson = person.id;
    resolvedOrg = person.organizationId;
  } else if (input.organizationId) {
    if (!recordId(input.organizationId)) return err("That organization id is not valid.", "invalid");
    const [organization] = await db
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, input.organizationId), eq(organizations.workspaceId, workspaceId)));
    if (!organization) return err("That organization is not on this book.", "missing");
    resolvedOrg = organization.id;
  } else {
    return err("Name a card, a person, or an organization.", "invalid");
  }

  const [note] = await db
    .insert(activities)
    .values({
      workspaceId,
      cardId: resolvedCard,
      personId: resolvedPerson,
      organizationId: resolvedOrg,
      kind: "note",
      body,
    })
    .returning({ id: activities.id });
  if (!note) return err("Could not write the note.");
  return ok({ id: note.id });
}

export async function saveNextAction(
  workspaceId: string,
  input: {
    text: string;
    dueOn: string;
    actionId: string | null;
    cardId: string | null;
    personId: string | null;
    organizationId: string | null;
  },
) {
  const actionText = input.text.trim();
  const dueOn = dueDate(input.dueOn.trim());
  if (!actionText) return err("A next step is required.", "invalid");
  if (!dueOn) return err("Use a date.", "invalid");

  if (input.actionId) {
    if (!recordId(input.actionId)) return err("That next step id is not valid.", "invalid");
    const [action] = await db
      .update(nextActions)
      .set({ text: actionText, dueOn, done: false })
      .where(and(eq(nextActions.id, input.actionId), eq(nextActions.workspaceId, workspaceId)))
      .returning({ id: nextActions.id });
    if (!action) return err("That next step is not on this book.", "missing");
    return ok({ id: action.id });
  }

  if (input.cardId) {
    if (!recordId(input.cardId)) return err("That card id is not valid.", "invalid");
    const [card] = await db
      .select()
      .from(cards)
      .where(and(eq(cards.id, input.cardId), eq(cards.workspaceId, workspaceId)));
    if (!card) return err("That card is not on this book.", "missing");
    const [action] = await db
      .insert(nextActions)
      .values({
        workspaceId,
        cardId: card.id,
        personId: card.personId,
        organizationId: card.organizationId,
        text: actionText,
        dueOn,
      })
      .returning({ id: nextActions.id });
    if (!action) return err("Could not save the next step.");
    return ok({ id: action.id });
  }

  if (input.personId) {
    if (!recordId(input.personId)) return err("That person id is not valid.", "invalid");
    const [person] = await db
      .select()
      .from(people)
      .where(and(eq(people.id, input.personId), eq(people.workspaceId, workspaceId)));
    if (!person) return err("That person is not on this book.", "missing");
    const [action] = await db
      .insert(nextActions)
      .values({
        workspaceId,
        personId: person.id,
        organizationId: person.organizationId,
        text: actionText,
        dueOn,
      })
      .returning({ id: nextActions.id });
    if (!action) return err("Could not save the next step.");
    return ok({ id: action.id });
  }

  if (input.organizationId) {
    if (!recordId(input.organizationId)) return err("That organization id is not valid.", "invalid");
    const [organization] = await db
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, input.organizationId), eq(organizations.workspaceId, workspaceId)));
    if (!organization) return err("That organization is not on this book.", "missing");
    const [action] = await db
      .insert(nextActions)
      .values({ workspaceId, organizationId: organization.id, text: actionText, dueOn })
      .returning({ id: nextActions.id });
    if (!action) return err("Could not save the next step.");
    return ok({ id: action.id });
  }

  return err("Name a card, a person, or an organization.", "invalid");
}

export async function completeNextAction(workspaceId: string, actionId: string) {
  if (!recordId(actionId)) return err("A next step is required.", "invalid");
  const [action] = await db
    .select()
    .from(nextActions)
    .where(and(eq(nextActions.id, actionId), eq(nextActions.workspaceId, workspaceId), eq(nextActions.done, false)));
  if (!action) return err("That next step is not open on this book.", "missing");

  await db.update(nextActions).set({ done: true }).where(eq(nextActions.id, action.id));
  await db.insert(activities).values({
    workspaceId,
    cardId: action.cardId,
    personId: action.personId,
    organizationId: action.organizationId,
    kind: "note",
    body: `Finished: ${action.text}`,
  });
  return ok({ id: action.id });
}

export async function toggleChecklist(workspaceId: string, itemId: string) {
  if (!recordId(itemId)) return err("A checklist step is required.", "invalid");
  const [item] = await db
    .select({ item: checklistItems, card: cards })
    .from(checklistItems)
    .innerJoin(cards, eq(checklistItems.cardId, cards.id))
    .where(and(eq(checklistItems.id, itemId), eq(cards.workspaceId, workspaceId)));
  if (!item) return err("That checklist step is not on this book.", "missing");

  const done = !item.item.done;
  await db.update(checklistItems).set({ done }).where(eq(checklistItems.id, item.item.id));
  await db.insert(activities).values({
    workspaceId,
    cardId: item.card.id,
    personId: item.card.personId,
    organizationId: item.card.organizationId,
    kind: "note",
    body: done ? `Checked “${item.item.label}”.` : `Cleared “${item.item.label}”.`,
  });
  await db.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, item.card.id));
  return ok({ id: item.item.id, done });
}

export async function saveMailHost(
  workspaceId: string,
  input: { host: string; port: number; username: string; password: string; fromAddress: string },
) {
  if (!(await isPro(workspaceId))) return err(PRO_REQUIRED, "pro");
  const host = input.host.trim();
  const fromAddress = mailFrom(input.fromAddress.trim());
  const username = input.username.trim();
  const port = input.port;
  if (!host || !fromAddress || !Number.isInteger(port) || port < 1 || port > 65535) {
    return err("A host, a port, and a from address are required.", "invalid");
  }
  const reachable = await checkMailHost(host, port);
  if (!reachable.ok) return err(mailProblems[reachable.problem].text, reachable.problem);

  const [existing] = await db
    .select({ password: mailAccounts.password })
    .from(mailAccounts)
    .where(eq(mailAccounts.workspaceId, workspaceId));

  // Sign in once before saving. A blank password field keeps the saved one, so test with that.
  let password = input.password;
  if (!password && existing?.password) {
    try {
      password = open(existing.password);
    } catch {
      password = "";
    }
  }
  const login = await verifyMailLogin({ host, port, username: username || null, password });
  if (!login.ok) return err(mailProblems[login.problem].text, login.problem);

  await db
    .insert(mailAccounts)
    .values({
      workspaceId,
      host,
      port,
      username: username || null,
      password: sealStored(input.password, existing?.password),
      fromAddress,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: mailAccounts.workspaceId,
      set: {
        host,
        port,
        username: username || null,
        password: sealStored(input.password, existing?.password),
        fromAddress,
        updatedAt: new Date(),
      },
    });
  return ok({ host, port, username: username || null, fromAddress });
}

export async function saveGoogleMail(workspaceId: string, input: { email: string; refreshToken: string }) {
  if (!(await isPro(workspaceId))) return err(PRO_REQUIRED, "pro");
  const email = input.email.trim().toLowerCase();
  if (!isEmail(email) || !input.refreshToken) return err("Google did not return a mailbox.", "invalid");

  const [existing] = await db
    .select({ fromAddress: mailAccounts.fromAddress, password: mailAccounts.password })
    .from(mailAccounts)
    .where(eq(mailAccounts.workspaceId, workspaceId));
  const fromAddress = existing?.fromAddress || email;

  await db
    .insert(mailAccounts)
    .values({
      workspaceId,
      host: "smtp.gmail.com",
      port: 587,
      username: email,
      password: sealStored("", existing?.password),
      fromAddress,
      googleEmail: email,
      googleRefreshToken: seal(input.refreshToken),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: mailAccounts.workspaceId,
      set: {
        host: "smtp.gmail.com",
        port: 587,
        username: email,
        fromAddress,
        googleEmail: email,
        googleRefreshToken: seal(input.refreshToken),
        updatedAt: new Date(),
      },
    });
  return ok({ email });
}

export async function clearGoogleMail(workspaceId: string) {
  await db
    .update(mailAccounts)
    .set({ googleEmail: null, googleRefreshToken: null, updatedAt: new Date() })
    .where(eq(mailAccounts.workspaceId, workspaceId));
  return ok({ cleared: true });
}

export async function sendLetter(
  workspaceId: string,
  input: { to: string; subject: string; body: string; replyToId?: string | null },
) {
  if (!(await isPro(workspaceId))) return err(PRO_REQUIRED, "pro");
  let to = input.to.trim().toLowerCase();
  let subject = input.subject.trim();
  const body = input.body.trim();
  let inReplyTo: string | null = null;
  // Answering a letter on the book: the recipient and subject default to the original's, and the
  // reply is threaded onto it in the recipient's mail app.
  if (input.replyToId) {
    if (!recordId(input.replyToId)) return err("That letter id is not valid.", "invalid");
    const [original] = await db
      .select({ direction: messages.direction, fromAddress: messages.fromAddress, toAddress: messages.toAddress, subject: messages.subject, externalId: messages.externalId })
      .from(messages)
      .where(and(eq(messages.id, input.replyToId), eq(messages.workspaceId, workspaceId)));
    if (!original) return err("That letter is not on this book.", "missing");
    if (!to) to = emailAddress(original.direction === "in" ? original.fromAddress : original.toAddress.split(",")[0]) ?? "";
    if (!subject) subject = replySubject(original.subject);
    inReplyTo = messageIdOf(original.externalId);
  }
  if (!isEmail(to) || !subject || !body) return err("A recipient, a subject, and a letter are required.", "invalid");

  const account = await mailDeliveryFor(workspaceId);
  if (!account) return err("Save a mail host before a letter can leave this book.", "host");

  const delivered = await deliverMail(workspaceId, { to, subject, text: body, inReplyTo });
  if (!delivered.ok) {
    if (delivered.problem === "login") return err("Save a mail host before a letter can leave this book.", "host");
    return err(mailProblems[delivered.problem].text, delivered.problem);
  }

  const [person] = await db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.workspaceId, workspaceId), sql`lower(${people.email}) = ${to}`));

  const [letter] = await db
    .insert(messages)
    .values({
      workspaceId,
      direction: "out",
      fromAddress: account.fromAddress,
      toAddress: to,
      subject,
      body,
      personId: person?.id ?? null,
      delivered: true,
    })
    .returning({ id: messages.id });
  if (!letter) return err("The letter left, but it could not be stored.");
  return ok({ id: letter.id, to, subject, delivered: true, threaded: Boolean(inReplyTo) });
}

/** The letter half of a rule: both a subject and a letter, or neither (the rule sends nothing).
 * undefined when only one of the two was filled in. */
function letterInput(subjectRaw: string | undefined, bodyRaw: string | undefined) {
  const subject = (subjectRaw ?? "").trim();
  const body = (bodyRaw ?? "").trim();
  if (!subject && !body) return null;
  if (!subject || !body) return undefined;
  return { subject, body };
}

const LETTER_HALF = "A letter needs both a subject and the letter itself.";

export async function createStageAutomation(
  workspaceId: string,
  input: {
    name: string;
    stageId: string;
    /** Optional, together. Blank sends no letter. */
    subject?: string;
    body?: string;
    delayDays?: unknown;
    delayHours?: unknown;
    /** Optional. Blank keeps the card in the rule's stage. */
    moveToStageId?: string;
    moveDelayDays?: unknown;
    moveDelayHours?: unknown;
  },
) {
  if (!(await isPro(workspaceId))) return err(PRO_REQUIRED, "pro");
  const name = input.name.trim();
  const stageId = recordId(input.stageId);
  if (!name || !stageId) return err("A name and a stage are required.", "invalid");
  const letter = letterInput(input.subject, input.body);
  if (letter === undefined) return err(LETTER_HALF, "invalid");
  const wait = letter ? waitSpan(input.delayDays, input.delayHours) : 0;
  if (wait === null) return err(WAIT_ERROR, "delay");

  const [stage] = await db
    .select({ id: stages.id, pipelineId: stages.pipelineId })
    .from(stages)
    .where(and(eq(stages.id, stageId), eq(stages.workspaceId, workspaceId)));
  if (!stage) return err("That stage is not on this book.", "missing");

  // The move: another stage on the same board, after its own wait from when the card arrived.
  const moveTarget = (input.moveToStageId ?? "").trim();
  let moveToStageId: string | null = null;
  let moveDelayHours = 0;
  if (moveTarget) {
    const targetId = recordId(moveTarget);
    if (!targetId) return err("Choose a stage to move the card to, or keep it in the same stage.", "move");
    const [target] = await db
      .select({ id: stages.id, pipelineId: stages.pipelineId })
      .from(stages)
      .where(and(eq(stages.id, targetId), eq(stages.workspaceId, workspaceId)));
    if (!target) return err("That stage is not on this book.", "missing");
    if (target.pipelineId !== stage.pipelineId || target.id === stage.id) {
      return err("Move the card to a different stage on the same board.", "move");
    }
    const moveWait = waitSpan(input.moveDelayDays, input.moveDelayHours);
    if (moveWait === null) return err(WAIT_ERROR, "delay");
    moveToStageId = target.id;
    moveDelayHours = moveWait;
  }
  if (!letter && !moveToStageId) return err("A stage rule sends a letter, moves the card, or both. Choose at least one.", "actions");

  const [rule] = await db
    .insert(automations)
    .values({
      workspaceId,
      name,
      triggerKind: "stage",
      stageId,
      delayHours: wait,
      subject: letter?.subject ?? null,
      body: letter?.body ?? null,
      moveToStageId,
      moveDelayHours,
    })
    .returning({ id: automations.id });
  if (!rule) return err("Could not save the rule.");
  return ok({ id: rule.id });
}

export async function createWebhookAutomation(
  workspaceId: string,
  input: {
    name: string;
    /** Optional. The stage a new card opens in; blank adds no card. */
    cardStageId?: string;
    /** Optional, together. Blank sends no letter. */
    subject?: string;
    body?: string;
    delayDays?: unknown;
    delayHours?: unknown;
  },
) {
  if (!(await isPro(workspaceId))) return err(PRO_REQUIRED, "pro");
  const name = input.name.trim();
  if (!name) return err("A name is required.", "invalid");
  const letter = letterInput(input.subject, input.body);
  if (letter === undefined) return err(LETTER_HALF, "invalid");
  const wait = letter ? waitSpan(input.delayDays, input.delayHours) : 0;
  if (wait === null) return err(WAIT_ERROR, "delay");

  let cardStageId: string | null = null;
  const cardTarget = (input.cardStageId ?? "").trim();
  if (cardTarget) {
    const targetId = recordId(cardTarget);
    if (!targetId) return err("Choose the stage new cards open in.", "invalid");
    const [stage] = await db
      .select({ id: stages.id })
      .from(stages)
      .where(and(eq(stages.id, targetId), eq(stages.workspaceId, workspaceId)));
    if (!stage) return err("That stage is not on this book.", "missing");
    cardStageId = stage.id;
  }
  if (!letter && !cardStageId) return err("A webhook rule adds a card, sends a letter, or both. Choose at least one.", "actions");

  const [held] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), eq(automations.triggerKind, "webhook")));
  if ((held?.n ?? 0) >= 128) return err("Only 128 webhook automations per org.", "full");

  const webhookToken = newWebhookToken();
  const [rule] = await db
    .insert(automations)
    .values({
      workspaceId,
      name,
      triggerKind: "webhook",
      delayHours: wait,
      subject: letter?.subject ?? null,
      body: letter?.body ?? null,
      cardStageId,
      webhookTokenHash: webhookTokenHash(webhookToken),
      webhookTokenHint: webhookToken.slice(-4),
    })
    .returning({ id: automations.id });
  if (!rule) return err("Could not save the rule.");
  return ok({ id: rule.id, webhookToken });
}

export type HookContact = { email: string; name: string; company: string; title: string; note: string };

/** The organization a webhook contact belongs to: the company they gave, else the one they are
 * already under, else the one their email domain points at (made if needed), else one named after them. */
async function hookOrganization(workspaceId: string, contact: HookContact, current: string | null) {
  if (contact.company) return (await findOrCreateOrganization(workspaceId, contact.company))?.id ?? null;
  if (current) return current;
  const domain = companyDomain(contact.email.split("@")[1] ?? "");
  if (domain) {
    const [byDomain] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(and(eq(organizations.workspaceId, workspaceId), sql`lower(${organizations.domain}) = ${domain}`));
    if (byDomain) return byDomain.id;
    const [created] = await db.insert(organizations).values({ workspaceId, name: domain, domain }).returning({ id: organizations.id });
    if (!created) return null;
    await db.insert(activities).values({ workspaceId, organizationId: created.id, kind: "created", body: "Added to the book by a webhook." });
    return created.id;
  }
  return (await findOrCreateOrganization(workspaceId, contact.name || contact.email))?.id ?? null;
}

/** What a webhook rule with a card stage does: find or add the person by email, then open a card
 * for them in that stage, unless they already have an open card on that board, which gets a note
 * instead. A new card runs its stage's own rules, as a card moved there by hand does. */
export async function addCardFromWebhook(workspaceId: string, stageId: string, ruleName: string, contact: HookContact) {
  const [stage] = await db
    .select({ stage: stages, pipeline: pipelines })
    .from(stages)
    .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
    .where(and(eq(stages.id, stageId), eq(stages.workspaceId, workspaceId)));
  if (!stage) return err("The rule's stage is not on this book any more.", "missing");

  const [found] = await db
    .select()
    .from(people)
    .where(and(eq(people.workspaceId, workspaceId), sql`lower(${people.email}) = ${contact.email}`))
    .orderBy(asc(people.createdAt))
    .limit(1);
  const organizationId = await hookOrganization(workspaceId, contact, found?.organizationId ?? null);
  if (!organizationId) return err("Could not add the organization.");

  let personId: string;
  if (found) {
    personId = found.id;
    if (!found.organizationId) await db.update(people).set({ organizationId, updatedAt: new Date() }).where(eq(people.id, found.id));
  } else {
    const [created] = await db
      .insert(people)
      .values({ workspaceId, name: contact.name || contact.email, email: contact.email, organizationId })
      .returning({ id: people.id });
    if (!created) return err("Could not add the person.");
    personId = created.id;
    await db.insert(activities).values({ workspaceId, personId, organizationId, kind: "created", body: "Added to the book by a webhook." });
  }

  const [open] = await db
    .select({ id: cards.id, organizationId: cards.organizationId })
    .from(cards)
    .innerJoin(stages, eq(cards.stageId, stages.id))
    .where(and(eq(cards.workspaceId, workspaceId), eq(cards.pipelineId, stage.pipeline.id), eq(cards.personId, personId), eq(stages.kind, "open")))
    .orderBy(asc(cards.createdAt))
    .limit(1);
  if (open) {
    await db.insert(activities).values({
      workspaceId,
      cardId: open.id,
      personId,
      organizationId: open.organizationId,
      kind: "note",
      body: [`Came in again through the webhook "${ruleName}".`, contact.note].filter(Boolean).join("\n\n"),
    });
    return ok({ personId, cardId: open.id, cardCreated: false });
  }

  const card = await openCard(workspaceId, {
    pipelineId: stage.pipeline.id,
    kind: stage.pipeline.kind,
    stageId: stage.stage.id,
    organizationId,
    personId,
    title: contact.title || contact.name || contact.company || contact.email,
    valueCents: null,
    openedBy: `Opened the card from the webhook "${ruleName}".`,
  });
  if (!card) return err("Could not open the card.");
  if (contact.note) {
    await db.insert(activities).values({ workspaceId, cardId: card, personId, organizationId, kind: "note", body: contact.note });
  }
  await enqueueStageLetters(workspaceId, personId, stage.stage.id);
  await enqueueStageMoves(workspaceId, card, stage.stage.id);
  return ok({ personId, cardId: card, cardCreated: true });
}

/** Replace a webhook rule's token. The old one stops working at once; the new one is returned only here. */
export async function rotateWebhookToken(workspaceId: string, id: string) {
  if (!(await isPro(workspaceId))) return err(PRO_REQUIRED, "pro");
  if (!recordId(id)) return err("A rule is required.", "invalid");
  const webhookToken = newWebhookToken();
  const [rule] = await db
    .update(automations)
    .set({ webhookTokenHash: webhookTokenHash(webhookToken), webhookTokenHint: webhookToken.slice(-4) })
    .where(and(eq(automations.id, id), eq(automations.workspaceId, workspaceId), eq(automations.triggerKind, "webhook")))
    .returning({ id: automations.id });
  if (!rule) return err("That webhook rule is not on this book.", "missing");
  return ok({ id: rule.id, webhookToken });
}

function newWebhookToken() {
  return randomBytes(16).toString("hex");
}

export async function deleteAutomation(workspaceId: string, id: string) {
  if (!recordId(id)) return err("A rule is required.", "invalid");
  const [rule] = await db
    .delete(automations)
    .where(and(eq(automations.id, id), eq(automations.workspaceId, workspaceId)))
    .returning({ id: automations.id });
  if (!rule) return err("That rule is not on this book.", "missing");
  return ok({ id: rule.id });
}

export async function renameWorkspace(workspaceId: string, name: string) {
  const next = name.trim();
  if (!next) return err("A workspace name is required.", "invalid");
  await db.update(workspaces).set({ name: next }).where(eq(workspaces.id, workspaceId));
  return ok({ name: next });
}
