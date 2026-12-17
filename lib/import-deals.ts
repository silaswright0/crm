// The one import page: a row can hold a person, an organization, and a deal at once. Pure, like
// import-fields.ts: the page uses it for the preview and the stage matching, and the server runs the
// same normalization again on what the page sends.
import {
  DEAL_KEYS,
  LIMITS,
  companyDomain,
  normalizeHeader,
  normalizePerson,
  type FieldKey,
  type Normalized,
  type PersonRow,
} from "@/lib/import-fields";
import type { PipelineKind, StageKind } from "@/lib/types";

/** A stage on the book, as the page and the server need it for matching. */
export type StageOption = { id: string; name: string; kind: StageKind; board: PipelineKind; position: number };

export type DealStatus = "open" | "won" | "lost";

export type DealPart = {
  title: string | null;
  valueCents: number | null;
  board: PipelineKind | null;
  /** The stage as the file names it; "" when the row has none. */
  stage: string;
  status: DealStatus | null;
  nextStep: string | null;
  /** YYYY-MM-DD */
  nextStepDue: string | null;
  createdAt: Date | null;
  lastActivity: Date | null;
};

export type OrganizationPart = { name: string; domain: string | null; industry: string | null };

export type UnifiedRow = {
  line: number;
  person: Omit<PersonRow, "line" | "note" | "organization" | "organizationDomain"> | null;
  organization: OrganizationPart | null;
  deal: DealPart | null;
  note: string | null;
};

/** Largest value a card holds: the column is a 32-bit count of cents. */
const MAX_CENTS = 2_000_000_000;

function str(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function clip(value: string, max: number) {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** "$1,200.50", "CA$ 1 200", "1.200,50 €", "1200" -> cents. undefined when it cannot be read. */
export function parseMoney(raw: string): number | null | undefined {
  const value = raw.trim();
  if (!value) return null;
  if (/^\(.*\)$/.test(value) || /^-|\s-\d/.test(value)) return undefined;
  let digits = value.replace(/[^\d.,]/g, "");
  if (!/\d/.test(digits)) return undefined;
  const dot = digits.lastIndexOf(".");
  const comma = digits.lastIndexOf(",");
  if (dot !== -1 && comma !== -1) {
    const decimal = dot > comma ? "." : ",";
    digits = digits.replace(decimal === "." ? /,/g : /\./g, "").replace(decimal, ".");
  } else if (comma !== -1) {
    digits = /^\d*,\d{1,2}$/.test(digits) ? digits.replace(",", ".") : digits.replace(/,/g, "");
  } else if ((digits.match(/\./g) ?? []).length > 1) {
    digits = digits.replace(/\./g, "");
  }
  const amount = Number(digits);
  if (!Number.isFinite(amount)) return undefined;
  const cents = Math.round(amount * 100);
  return cents > MAX_CENTS ? undefined : cents;
}

/** Dates as other tools write them: ISO, "3/14/2026" (month first unless the day gives it away),
 * "14.03.2026", "Mar 14, 2026", and Excel's day numbers. undefined when it cannot be read. */
export function parseDate(raw: string, now = new Date()): Date | null | undefined {
  const value = raw.trim();
  if (!value) return null;
  let date: Date | null = null;
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const numeric = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s|$|,|T)/);
  if (iso) {
    const [, y, m, d, hh = "0", mm = "0", ss = "0"] = iso;
    date = new Date(Date.UTC(+y, +m - 1, +d, +hh, +mm, +ss));
    if (date.getUTCMonth() !== +m - 1) return undefined;
  } else if (numeric) {
    const [, a, b, yy] = numeric;
    const year = yy.length === 2 ? 2000 + +yy : +yy;
    const dayFirst = +a > 12 || value.includes(".");
    const [day, month] = dayFirst ? [+a, +b] : [+b, +a];
    if (month < 1 || month > 12) return undefined;
    date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() !== month - 1) return undefined;
  } else if (/^\d{5}(\.\d+)?$/.test(value)) {
    const serial = Number(value);
    if (serial < 25000 || serial > 80000) return undefined;
    date = new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86400) * 1000);
  } else if (/[a-z]/i.test(value) && /\d{4}/.test(value)) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) date = new Date(parsed);
  }
  if (!date || Number.isNaN(date.getTime())) return undefined;
  const year = date.getUTCFullYear();
  if (year < 1990 || year > now.getUTCFullYear() + 10) return undefined;
  return date;
}

export function parseBoard(raw: string): PipelineKind | null {
  const word = normalizeHeader(raw);
  if (!word) return null;
  if (/onboard|customer|client|account|success|retention/.test(word)) return "onboarding";
  if (/sale|deal|lead|prospect|opportunit/.test(word)) return "sales";
  return null;
}

export function parseStatus(raw: string): DealStatus | null {
  const word = normalizeHeader(raw);
  if (/^(won|win|closedwon|signed)$/.test(word)) return "won";
  if (/^(lost|closedlost|dead|declined|rejected)$/.test(word)) return "lost";
  if (/^(open|active|inprogress|ongoing)$/.test(word)) return "open";
  return null;
}

const DEAL_LABELS: Partial<Record<FieldKey, string>> = {
  dealTitle: "Deal",
  dealValue: "Value",
  board: "Board",
  stage: "Stage",
  status: "Status",
  nextStep: "Next step",
  nextStepDue: "Next step due",
  createdDate: "Created",
  lastActivity: "Last activity",
};

function joinNote(base: string, extra: string[]) {
  const lines = [...base.split("\n").map((line) => line.trim()).filter(Boolean), ...extra];
  if (!lines.length) return null;
  const note = lines.join("\n");
  return note.length > LIMITS.note ? `${note.slice(0, LIMITS.note - 1)}…` : note;
}

function dayOf(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** One row of the one import page. withDeals false ignores the deal columns (deals switched off). */
export function normalizeRow(raw: unknown, withDeals: boolean, now = new Date()): Normalized<UnifiedRow> {
  const record = (raw ?? {}) as Record<string, unknown>;
  const line = typeof record.line === "number" && Number.isSafeInteger(record.line) && record.line > 0 ? record.line : 0;
  const value = (key: FieldKey | "note") => str(record[key]);
  const extra: string[] = [];

  let person: UnifiedRow["person"] = null;
  let organizationName = value("organization") ? clip(value("organization"), LIMITS.organization) : null;
  let domain: string | null = null;
  const personal = value("name") || value("firstName") || value("lastName") || value("email");
  const note = value("note");

  if (personal) {
    const result = normalizePerson({ ...record, note: "" });
    if (result.ok) {
      person = { name: result.row.name, email: result.row.email, phone: result.row.phone, title: result.row.title };
      domain = result.row.organizationDomain;
      if (result.row.note) extra.push(result.row.note);
    }
  } else {
    const site = value("organizationDomain");
    domain = site ? companyDomain(site) : null;
    if (site && !domain) extra.push(`Website: ${clip(site, LIMITS.noteValue)}`);
  }

  const industry = value("industry") ? clip(value("industry"), LIMITS.industry) : null;
  if (!organizationName && domain) organizationName = domain;
  if (!organizationName && industry) extra.push(`Industry: ${industry}`);
  const organization = organizationName ? { name: organizationName, domain, industry } : null;

  let deal: DealPart | null = null;
  if (withDeals && DEAL_KEYS.some((key) => value(key))) {
    const valueCents = parseMoney(value("dealValue"));
    if (valueCents === undefined) extra.push(`Value (not read): ${clip(value("dealValue"), LIMITS.noteValue)}`);
    const dates = { createdDate: "Created", lastActivity: "Last activity", nextStepDue: "Next step due" } as const;
    const read = Object.fromEntries(
      (Object.keys(dates) as (keyof typeof dates)[]).map((key) => {
        const parsed = parseDate(value(key), now);
        if (parsed === undefined) extra.push(`${dates[key]} (not read): ${clip(value(key), LIMITS.noteValue)}`);
        // A start or a last move in the future is a typo or a time zone; it counts as now.
        const clamped = parsed && key !== "nextStepDue" && parsed > now ? now : parsed;
        return [key, clamped ?? null];
      }),
    ) as Record<keyof typeof dates, Date | null>;
    const status = parseStatus(value("status"));
    if (value("status") && !status) extra.push(`Status: ${clip(value("status"), LIMITS.noteValue)}`);
    const board = parseBoard(value("board"));
    if (value("board") && !board) extra.push(`Pipeline: ${clip(value("board"), LIMITS.noteValue)}`);
    const nextStep = value("nextStep") ? clip(value("nextStep"), LIMITS.nextStep) : null;
    deal = {
      title: value("dealTitle") ? clip(value("dealTitle"), LIMITS.dealTitle) : null,
      valueCents: valueCents ?? null,
      board,
      stage: clip(value("stage"), LIMITS.name),
      status,
      nextStep: nextStep ?? (read.nextStepDue ? "Follow up" : null),
      nextStepDue: read.nextStepDue ? dayOf(read.nextStepDue) : nextStep ? dayOf(now) : null,
      createdAt: read.createdDate,
      lastActivity: read.lastActivity,
    };
    if (!organization && !person) return { ok: false, line, reason: "A deal needs an organization or a person" };
  } else {
    // No deal on this row (or deals switched off): what the deal columns held is kept in the note.
    for (const [key, label] of Object.entries(DEAL_LABELS) as [FieldKey, string][]) {
      if (value(key)) extra.push(`${label}: ${clip(value(key), LIMITS.noteValue)}`);
    }
  }

  if (!person && !organization) return { ok: false, line, reason: "No name, email, or organization" };
  return { ok: true, row: { line, person, organization, deal, note: joinNote(note, extra) } };
}

// Stages ----------------------------------------------------------------------------------------

/** A stage-matching value that means "make a new stage with this name". */
export const NEW_STAGE = "new:";
/** At most this many stages one import may create. */
export const MAX_NEW_STAGES = 12;
const STAGE_NAME_MAX = 40;

export function newStageValue(label: string) {
  return `${NEW_STAGE}${label.trim().slice(0, STAGE_NAME_MAX)}`;
}

export function newStageName(value: string | undefined): string | null {
  if (!value?.startsWith(NEW_STAGE)) return null;
  const name = value.slice(NEW_STAGE.length).trim().slice(0, STAGE_NAME_MAX);
  return name || null;
}

/** At most this many stages in a board laid out from a file. */
export const MAX_LAYOUT_STAGES = 30;

/** Where a stage name probably sits in a pipeline, for a first order when the file does not say. */
function stageRank(label: string) {
  const word = normalizeHeader(label);
  if (LATE.test(word)) return 3;
  if (MIDDLE.test(word)) return 2;
  if (EARLY.test(word)) return 0;
  return 1;
}

/** The file's open stages for one board, in a first order: the CRM's own order when it gave one
 * (`order`, stage names), then the rest by what their names suggest, busiest first among equals.
 * Each name once (case and spacing aside); won and lost words are left to the Won and Lost stages. */
export function initialLayout(found: { label: string; count: number }[], order: string[] = []): string[] {
  const position = new Map(order.map((name, index) => [normalizeHeader(name), index]));
  const seen = new Set<string>();
  const entries: { label: string; count: number }[] = [];
  for (const name of order) {
    const key = normalizeHeader(name);
    if (key && !seen.has(key)) {
      seen.add(key);
      entries.push({ label: name.trim().slice(0, STAGE_NAME_MAX), count: 0 });
    }
  }
  for (const entry of found) {
    const key = normalizeHeader(entry.label);
    if (!key || seen.has(key) || isClosingName(entry.label)) continue;
    seen.add(key);
    entries.push({ label: entry.label.trim().slice(0, STAGE_NAME_MAX), count: entry.count });
  }
  return entries
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => {
      const pa = position.get(normalizeHeader(a.label));
      const pb = position.get(normalizeHeader(b.label));
      if (pa !== undefined || pb !== undefined) return (pa ?? Infinity) - (pb ?? Infinity);
      return stageRank(a.label) - stageRank(b.label) || b.count - a.count || a.index - b.index;
    })
    .map((entry) => entry.label)
    .slice(0, MAX_LAYOUT_STAGES);
}

function isClosingName(label: string) {
  const word = normalizeHeader(label);
  return Boolean(parseStatus(label)) || /won|signed|closedwon|lost|dead|declin|reject|closedlost/.test(word);
}

/** A layout as sent by the page, cleaned: names trimmed and capped, each once, at most
 * MAX_LAYOUT_STAGES. null when nothing usable is left. */
export function cleanLayout(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const names: string[] = [];
  for (const value of raw.slice(0, MAX_LAYOUT_STAGES * 2)) {
    if (typeof value !== "string") continue;
    const name = value.trim().slice(0, STAGE_NAME_MAX);
    const key = normalizeHeader(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= MAX_LAYOUT_STAGES) break;
  }
  return names.length ? names : null;
}

/** Which file stage a deal has, on which board: the key the stage matching uses. */
export function stageKey(board: PipelineKind, stage: string) {
  return `${board}:${normalizeHeader(stage)}`;
}

export function dealBoard(deal: DealPart, fallback: PipelineKind) {
  return deal.board ?? fallback;
}

function boardStages(stages: StageOption[], board: PipelineKind) {
  return stages.filter((stage) => stage.board === board).sort((a, b) => a.position - b.position);
}

const EARLY = /new|lead|prospect|inbound|cold|incoming|todo|backlog|welcome|kickoff|start/;
const MIDDLE = /contact|talk|qualif|meeting|appointment|discover|demo|call|follow|engag|interest|progress|setup|onboard/;
const LATE = /propos|quote|contract|negotiat|present|decision|estimate|sent|pending|review|commit|firstwin|verbal/;

/** The book's stage the file's stage plainly names: the same name, or one containing the other. */
function namedStage(label: string, board: PipelineKind, stages: StageOption[]) {
  const word = normalizeHeader(label);
  if (!word) return null;
  const own = boardStages(stages, board);
  return (
    own.find((stage) => normalizeHeader(stage.name) === word) ??
    own.find((stage) => {
      const name = normalizeHeader(stage.name);
      return name.length >= 3 && (word.includes(name) || name.includes(word));
    }) ??
    null
  );
}

/** The first pick for a file stage in the matching: a stage of the same name, else a new stage named
 * after it (won/lost words and blanks still go to the guess). */
export function defaultStagePick(label: string, board: PipelineKind, stages: StageOption[]): string {
  const named = namedStage(label, board, stages);
  if (named) return named.id;
  const word = normalizeHeader(label);
  if (word && !isClosingName(label)) return newStageValue(label);
  return guessStage(label, board, stages) ?? "";
}

/** First guess at which of the book's stages a stage named in the file means. */
export function guessStage(label: string, board: PipelineKind, stages: StageOption[]): string | null {
  const own = boardStages(stages, board);
  const open = own.filter((stage) => stage.kind === "open");
  const first = open[0] ?? own[0];
  if (!first) return null;
  const word = normalizeHeader(label);
  if (!word) return first.id;
  const exact = own.find((stage) => normalizeHeader(stage.name) === word);
  if (exact) return exact.id;
  const status = parseStatus(label) ?? (/won|signed|closedwon/.test(word) ? "won" : /lost|dead|declin|reject|closedlost/.test(word) ? "lost" : null);
  if (status === "won") return (own.find((stage) => stage.kind === "won") ?? own.find((stage) => stage.kind === "done"))?.id ?? first.id;
  if (status === "lost") return own.find((stage) => stage.kind === "lost")?.id ?? first.id;
  const partial = own.find((stage) => {
    const name = normalizeHeader(stage.name);
    return name.length >= 3 && (word.includes(name) || name.includes(word));
  });
  if (partial) return partial.id;
  if (LATE.test(word)) return (open[open.length - 1] ?? first).id;
  if (MIDDLE.test(word)) return (open[1] ?? first).id;
  if (EARLY.test(word)) return first.id;
  return first.id;
}

/** Where a deal lands: won and lost go to that kind of stage; otherwise the stage matching, checked
 * against the board; otherwise the best guess from the stage's name. */
export function resolveStage(deal: DealPart, fallback: PipelineKind, stageMap: Record<string, string>, stages: StageOption[]) {
  const board = dealBoard(deal, fallback);
  const own = boardStages(stages, board);
  if (deal.status === "won" || deal.status === "lost") {
    const kinds: StageKind[] = deal.status === "won" ? ["won", "done"] : ["lost"];
    const closed = kinds.map((kind) => own.find((stage) => stage.kind === kind)).find(Boolean);
    if (closed) return closed;
  }
  const pick = stageMap[stageKey(board, deal.stage)];
  // Only the page's preview sees a "new" pick: the server makes the stage and swaps in its id first.
  const fresh = newStageName(pick);
  if (fresh) {
    const closing = own.find((stage) => stage.kind !== "open");
    return { id: pick, name: fresh, kind: "open" as StageKind, board, position: closing ? closing.position - 0.5 : own.length };
  }
  const mapped = own.find((stage) => stage.id === pick);
  if (mapped) return mapped;
  const guessed = guessStage(deal.stage, board, stages);
  return own.find((stage) => stage.id === guessed) ?? null;
}
