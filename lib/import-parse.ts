// Turns what people actually have into a grid of text: CSV or TSV from any spreadsheet or CRM
// (comma, semicolon, tab, or pipe; UTF-8 or Windows-1252), text pasted from a spreadsheet, vCard
// contacts (.vcf from iPhone, Google, Outlook), and JSON (an array of objects, nested or not,
// including MusterLog's own "Download my data"). Excel files are read in import-xlsx.ts.
import { LIMITS, MAX_COLUMNS, fieldsFor, normalizeHeader, type ImportKind } from "@/lib/import-fields";

export type Sheet = {
  rows: string[][];
  /** For CSV and pasted text this is a guess the page lets you flip; vCard and JSON always have one. */
  firstRowIsHeader: boolean;
  headerFixed: boolean;
  format: string;
  /** Row number of rows[0] in the original file, when rows above it were left out. */
  firstRowNumber?: number;
};

export type Table = { headers: string[]; records: string[][]; rowNumbers: number[] };

const BYTE_ORDER_MARK = 0xfeff;

export function stripBom(text: string) {
  return text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text;
}

/** Bytes to text: UTF-8 when it is valid UTF-8, otherwise Windows-1252 (what Excel on Windows saves). */
export function decodeText(bytes: Uint8Array) {
  try {
    return stripBom(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const DELIMITERS = [",", ";", "\t", "|"];

/** RFC 4180 with the usual real-world slack: quoted fields with "" escapes and line breaks inside,
 * CRLF or LF or CR line ends, and a missing final line end. */
export function parseDelimited(text: string, delimiter = detectDelimiter(text), limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const input = stripBom(text);

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  while (i < input.length && rows.length < limit) {
    const char = input[i];
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        field += char;
      }
      i += 1;
      continue;
    }
    if (char === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (char === delimiter) {
      endField();
    } else if (char === "\r" || char === "\n") {
      endRow();
      if (char === "\r" && input[i + 1] === "\n") i += 1;
    } else {
      field += char;
    }
    i += 1;
  }
  if (rows.length < limit && (field !== "" || row.length > 0)) endRow();
  return rows;
}

/** The delimiter that splits the first rows into the same number of columns, the most of them. */
export function detectDelimiter(text: string) {
  let best = ",";
  let bestScore = 0;
  for (const delimiter of DELIMITERS) {
    const sample = parseDelimited(text, delimiter, 20).filter((row) => row.some((cell) => cell.trim()));
    if (sample.length === 0) continue;
    const counts = new Map<number, number>();
    for (const row of sample) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
    const [width, times] = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    if (width < 2) continue;
    const score = width * (times / sample.length);
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

const PHONE_LIKE = /^[+()\d\s./-]{7,}$/;

/** Header names are words; data rows have addresses and numbers. A known column name settles it. */
export function looksLikeHeader(kind: ImportKind, row: string[]) {
  const cells = row.map((cell) => cell.trim());
  if (cells.some((cell) => cell.includes("@") || PHONE_LIKE.test(cell) || /^https?:\/\//i.test(cell))) return false;
  const known = new Set(fieldsFor(kind).flatMap((field) => field.names));
  if (cells.some((cell) => known.has(normalizeHeader(cell)))) return true;
  const filled = cells.filter(Boolean);
  return filled.length === cells.length && new Set(filled.map((cell) => cell.toLowerCase())).size === filled.length;
}

export function parseText(kind: ImportKind, text: string, format = "CSV"): Sheet {
  const rows = parseDelimited(text);
  return { rows, firstRowIsHeader: rows.length > 0 && looksLikeHeader(kind, rows[0]), headerFixed: false, format };
}

/** Header names plus records, padded to one width. Empty rows go; so do columns past the limit.
 * rowNumbers are spreadsheet row numbers (the header is row 1), so a problem can be found in the file. */
export function toTable(sheet: Sheet, firstRowIsHeader = sheet.firstRowIsHeader): Table {
  const rows = sheet.rows;
  const width = Math.min(MAX_COLUMNS, Math.max(0, ...rows.map((row) => row.length)));
  const headerRow = firstRowIsHeader ? rows[0] ?? [] : [];
  const headers = Array.from({ length: width }, (_, index) => (headerRow[index] ?? "").trim() || `Column ${index + 1}`);
  const startAt = firstRowIsHeader ? 1 : 0;
  const records: string[][] = [];
  const rowNumbers: number[] = [];
  rows.slice(startAt).forEach((row, index) => {
    if (!row.some((cell) => cell.trim())) return;
    records.push(Array.from({ length: width }, (_, column) => (row[column] ?? "").trim()));
    rowNumbers.push((sheet.firstRowNumber ?? 1) + startAt + index);
  });
  return { headers, records, rowNumbers };
}

// vCard ---------------------------------------------------------------------------------------

function unescapeVcard(value: string) {
  return value.replace(/\\([\\;,nN])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char));
}

function decodeQuotedPrintable(value: string, charset: string) {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "=" && /^[0-9A-F]{2}$/i.test(value.slice(i + 1, i + 3))) {
      bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(value.charCodeAt(i) & 0xff);
    }
  }
  try {
    return new TextDecoder(/utf-?8/i.test(charset) ? "utf-8" : charset).decode(new Uint8Array(bytes));
  } catch {
    return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
  }
}

/** Splits on the separator, skipping escaped ones ("Smith\;Jones" stays one part). */
function splitUnescaped(value: string, separator: ";" | ",") {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "\\" && i + 1 < value.length) {
      current += value[i] + value[i + 1];
      i += 1;
    } else if (value[i] === separator) {
      parts.push(current);
      current = "";
    } else {
      current += value[i];
    }
  }
  parts.push(current);
  return parts.map(unescapeVcard);
}

/** Joins folded lines (they continue with a space or tab) and quoted-printable values, which
 * (vCard 2.1, older phones and Outlook) continue past a line that ends with "=". */
function unfoldVcard(text: string) {
  const lines: string[] = [];
  for (const line of stripBom(text).split(/\r\n|\r|\n/)) {
    const last = lines.length ? lines[lines.length - 1] : undefined;
    if (last !== undefined && (line.startsWith(" ") || line.startsWith("\t"))) {
      lines[lines.length - 1] = last + line.slice(1);
    } else if (last !== undefined && last.endsWith("=") && /QUOTED-PRINTABLE/i.test(last.slice(0, last.indexOf(":")))) {
      lines[lines.length - 1] = last.slice(0, -1) + line;
    } else {
      lines.push(line);
    }
  }
  return lines;
}

export function parseVcards(text: string): Sheet {
  const cards: Map<string, string>[] = [];
  const order: string[] = [];
  let card: Map<string, string> | null = null;
  const put = (key: string, value: string) => {
    if (!card || !value.trim()) return;
    let name = key;
    for (let n = 2; card.has(name); n += 1) name = `${key} ${n}`;
    card.set(name, value.trim());
    if (!order.includes(name)) order.push(name);
  };

  for (const line of unfoldVcard(text)) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const head = line.slice(0, colon);
    let value = line.slice(colon + 1);
    const [nameWithGroup, ...params] = head.split(";");
    const property = (nameWithGroup.split(".").pop() ?? "").toUpperCase();
    if (property === "BEGIN" && value.trim().toUpperCase() === "VCARD") {
      card = new Map();
      continue;
    }
    if (property === "END" && value.trim().toUpperCase() === "VCARD") {
      if (card && card.size) cards.push(card);
      card = null;
      continue;
    }
    const paramText = params.join(";").toUpperCase();
    if (/QUOTED-PRINTABLE/.test(paramText)) {
      value = decodeQuotedPrintable(value, paramText.match(/CHARSET=([^;]+)/)?.[1] ?? "utf-8");
    }

    switch (property) {
      case "FN":
        put("Name", unescapeVcard(value));
        break;
      case "N": {
        const [last = "", first = ""] = splitUnescaped(value, ";");
        put("First name", first);
        put("Last name", last);
        break;
      }
      case "EMAIL":
        put("Email", unescapeVcard(value).replace(/^mailto:/i, ""));
        break;
      case "TEL":
        put("Phone", unescapeVcard(value).replace(/^tel:/i, ""));
        break;
      case "ORG":
        put("Organization", splitUnescaped(value, ";")[0] ?? "");
        break;
      case "TITLE":
        put("Title", unescapeVcard(value));
        break;
      case "ROLE":
        put("Role", unescapeVcard(value));
        break;
      case "URL":
        put("Website", unescapeVcard(value));
        break;
      case "NOTE":
        put("Notes", unescapeVcard(value));
        break;
      case "ADR":
        put("Address", splitUnescaped(value, ";").map((part) => part.trim()).filter(Boolean).join(", "));
        break;
      case "BDAY":
        put("Birthday", unescapeVcard(value));
        break;
    }
  }

  const rows = cards.length ? [order, ...cards.map((entry) => order.map((key) => entry.get(key) ?? ""))] : [];
  return { rows, firstRowIsHeader: true, headerFixed: true, format: "vCard" };
}

// JSON ----------------------------------------------------------------------------------------

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isRecord(value: unknown): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const LIST_KEYS: Record<ImportKind, string[]> = {
  people: ["people", "persons", "contacts", "leads", "customers", "clients"],
  organizations: ["organizations", "organisations", "companies", "accounts", "orgs", "businesses"],
  all: ["deals", "opportunities", "cards", "people", "persons", "contacts", "leads", "customers", "clients", "organizations", "companies"],
};
const GENERIC_KEYS = ["data", "records", "items", "results", "rows", "values"];

function flatten(value: Json, prefix: string, out: Map<string, string>, depth: number) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    if (value.every((item) => !isRecord(item) && !Array.isArray(item))) {
      const joined = value.filter((item) => item !== null && item !== "").map(String).join(", ");
      if (joined) out.set(prefix, joined);
      return;
    }
    value.slice(0, 5).forEach((item, index) => flatten(item, `${prefix}.${index + 1}`, out, depth + 1));
    return;
  }
  if (isRecord(value)) {
    if (depth >= 4) {
      out.set(prefix, JSON.stringify(value).slice(0, LIMITS.noteValue));
      return;
    }
    for (const [key, inner] of Object.entries(value)) flatten(inner, prefix ? `${prefix}.${key}` : key, out, depth + 1);
    return;
  }
  out.set(prefix, String(value));
}

function findList(kind: ImportKind, data: Json, depth = 0): Json[] | null {
  if (Array.isArray(data)) return data;
  if (!isRecord(data) || depth > 3) return null;
  for (const key of [...LIST_KEYS[kind], ...GENERIC_KEYS]) {
    const match = Object.keys(data).find((candidate) => candidate.toLowerCase() === key);
    if (match && Array.isArray(data[match])) return data[match] as Json[];
  }
  for (const value of Object.values(data)) {
    if (Array.isArray(value) && value.some(isRecord)) return value;
  }
  for (const value of Object.values(data)) {
    const inner = findList(kind, value, depth + 1);
    if (inner) return inner;
  }
  return null;
}

export function parseJson(kind: ImportKind, text: string): Sheet {
  let data: Json;
  try {
    data = JSON.parse(stripBom(text));
  } catch {
    // One object per line (JSON Lines).
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    try {
      data = lines.map((line) => JSON.parse(line));
    } catch {
      throw new Error("That JSON could not be read. Check it is complete, or save the data as CSV.");
    }
  }

  if (kind === "all" && isRecord(data) && typeof data.format === "string" && data.format.startsWith("musterlog-export")) {
    return musterlogBook(data);
  }

  const list = findList(kind, data);
  if (!list) throw new Error("No list of records was found in that JSON.");

  // MusterLog's own export lists organizations by id; put their names back for a person.
  const organizationNames = new Map<string, string>();
  if (isRecord(data) && Array.isArray(data.organizations)) {
    for (const organization of data.organizations) {
      if (isRecord(organization) && typeof organization.id === "string" && typeof organization.name === "string") {
        organizationNames.set(organization.id, organization.name);
      }
    }
  }

  const order: string[] = [];
  const records = list.filter(isRecord).map((item) => {
    const out = new Map<string, string>();
    flatten(item, "", out, 0);
    const organizationId = item.organizationId;
    if (kind !== "organizations" && typeof organizationId === "string" && organizationNames.has(organizationId) && !out.has("organization")) {
      out.set("organization", organizationNames.get(organizationId) ?? "");
    }
    for (const key of out.keys()) if (!order.includes(key)) order.push(key);
    return out;
  });
  if (!records.length) throw new Error("That JSON has no records in it.");
  const header = order.slice(0, MAX_COLUMNS);
  return {
    rows: [header, ...records.map((entry) => header.map((key) => entry.get(key) ?? ""))],
    firstRowIsHeader: true,
    headerFixed: true,
    format: "JSON",
  };
}

function records(data: Record<string, Json>, key: string) {
  const list = data[key];
  return Array.isArray(list) ? list.filter(isRecord) : [];
}

function text(value: Json | undefined) {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** A whole MusterLog book (Settings → Download my data) as rows for the one import page: a row per
 * card with its person and organization, then people on no card, then organizations with neither. */
function musterlogBook(data: Record<string, Json>): Sheet {
  const boards = new Map(records(data, "pipelines").map((row) => [text(row.id), text(row.kind) === "onboarding" ? "Onboarding" : "Sales"]));
  const stages = new Map(records(data, "stages").map((row) => [text(row.id), { name: text(row.name), board: boards.get(text(row.pipelineId)) ?? "" }]));
  const organizations = new Map(records(data, "organizations").map((row) => [text(row.id), row]));
  const people = new Map(records(data, "people").map((row) => [text(row.id), row]));
  const header = ["Deal", "Value", "Board", "Stage", "Name", "Email", "Phone", "Title", "Organization", "Website", "Industry", "Created", "Last activity"];
  const usedPeople = new Set<string>();
  const usedOrganizations = new Set<string>();

  const row = (card: Record<string, Json> | null, person: Record<string, Json> | undefined, organization: Record<string, Json> | undefined) => {
    if (person) usedPeople.add(text(person.id));
    if (organization) usedOrganizations.add(text(organization.id));
    const stage = card ? stages.get(text(card.stageId)) : undefined;
    const cents = card && typeof card.valueCents === "number" ? card.valueCents : null;
    return [
      card ? text(card.title) : "",
      cents === null ? "" : (cents / 100).toFixed(2),
      stage?.board ?? "",
      stage?.name ?? "",
      person ? text(person.name) : "",
      person ? text(person.email) : "",
      person ? text(person.phone) : "",
      person ? text(person.title) : "",
      organization ? text(organization.name) : "",
      organization ? text(organization.domain) : "",
      organization ? text(organization.industry) : "",
      card ? text(card.createdAt) : "",
      card ? text(card.updatedAt) : "",
    ];
  };

  const rows = records(data, "cards").map((card) => row(card, people.get(text(card.personId)), organizations.get(text(card.organizationId))));
  for (const person of people.values()) {
    if (!usedPeople.has(text(person.id))) rows.push(row(null, person, organizations.get(text(person.organizationId))));
  }
  for (const organization of organizations.values()) {
    if (!usedOrganizations.has(text(organization.id))) rows.push(row(null, undefined, organization));
  }
  if (!rows.length) throw new Error("That MusterLog download has nothing in it to import.");
  return { rows: [header, ...rows], firstRowIsHeader: true, headerFixed: true, format: "MusterLog book" };
}

/** Picks the reader from the file's name, then its contents. */
export function parseByName(kind: ImportKind, name: string, text: string): Sheet {
  const lower = name.toLowerCase();
  const start = stripBom(text).trimStart();
  if (lower.endsWith(".vcf") || lower.endsWith(".vcard") || /^BEGIN:VCARD/i.test(start)) return parseVcards(text);
  if (/\.(json|jsonl|ndjson)$/.test(lower) || start.startsWith("[") || start.startsWith("{")) return parseJson(kind, text);
  return parseText(kind, text, /\.(tsv|tab)$/.test(lower) ? "TSV" : "CSV");
}
