// What an import can fill in, how columns from other tools are recognized, and how one row becomes a
// person or an organization. Pure: the import page uses it for the preview, and the server runs the
// same normalization again on what the page sends, so nothing from the browser is trusted.
import { isEmail, organizationDomain } from "@/lib/format";

export type ImportKind = "people" | "organizations";

export type FieldKey =
  | "name"
  | "firstName"
  | "lastName"
  | "email"
  | "phone"
  | "title"
  | "organization"
  | "organizationDomain"
  | "domain"
  | "industry";

/** What a column becomes: a field, a line in the record's note, or nothing. */
export type ColumnTarget = FieldKey | "note" | "skip";

export type FieldInfo = {
  key: FieldKey;
  label: string;
  stores: string;
  example: string;
  /** Header names, compared after normalizeHeader(). */
  names: string[];
};

export const MAX_ROWS = 5000;
export const MAX_COLUMNS = 100;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Rows per request to the server, and a byte budget so a request stays well under the body limit. */
export const BATCH_ROWS = 200;
export const BATCH_BYTES = 400_000;

export const LIMITS = {
  name: 200,
  email: 254,
  phone: 64,
  title: 200,
  organization: 200,
  industry: 100,
  note: 4000,
  noteValue: 1000,
  source: 120,
} as const;

const PEOPLE_FIELDS: FieldInfo[] = [
  {
    key: "name",
    label: "Name",
    stores: "Full name. Required, or give first and last name, or an email.",
    example: "Jane Doe",
    names: ["name", "fullname", "contactname", "displayname", "contact", "person", "personname", "clientname", "customername", "client", "customer", "formattedname"],
  },
  {
    key: "firstName",
    label: "First name",
    stores: "Joined with last name when there is no full name.",
    example: "Jane",
    names: ["firstname", "givenname", "first", "fname", "forename", "namefirst", "namegiven"],
  },
  {
    key: "lastName",
    label: "Last name",
    stores: "Joined with first name.",
    example: "Doe",
    names: ["lastname", "familyname", "surname", "last", "lname", "namelast", "namefamily"],
  },
  {
    key: "email",
    label: "Email",
    stores: "One address. Used to spot people already on the book.",
    example: "jane@acmebakery.ca",
    names: ["email", "emailaddress", "mail", "workemail", "primaryemail", "businessemail", "email1", "emailaddress1", "email1value", "personemail", "personemailwork"],
  },
  {
    key: "phone",
    label: "Phone",
    stores: "Any format.",
    example: "+1 416 555 0100",
    names: ["phone", "phonenumber", "mobile", "mobilephone", "mobilenumber", "cell", "cellphone", "telephone", "tel", "workphone", "businessphone", "primaryphone", "phone1value", "personphone"],
  },
  {
    key: "title",
    label: "Title",
    stores: "Job title or role.",
    example: "Owner",
    names: ["title", "jobtitle", "position", "role", "jobrole", "designation", "occupation", "organizationtitle", "organization1title"],
  },
  {
    key: "organization",
    label: "Organization",
    stores: "Company name. Matched to an organization on the book, or added.",
    example: "Acme Bakery",
    names: ["organization", "organisation", "company", "companyname", "organizationname", "organisationname", "account", "accountname", "business", "businessname", "employer", "org", "organization1name", "personorganization", "organizationnamename"],
  },
  {
    key: "organizationDomain",
    label: "Website",
    stores: "The organization's website, kept as its domain.",
    example: "acmebakery.ca",
    names: ["website", "companywebsite", "companydomain", "domain", "webpage", "web", "homepage", "site", "websiteurl", "companyurl", "website1value", "businesswebsite"],
  },
];

const ORGANIZATION_FIELDS: FieldInfo[] = [
  {
    key: "name",
    label: "Name",
    stores: "Organization name. Required, or give a website.",
    example: "Acme Bakery",
    names: ["name", "organization", "organisation", "company", "companyname", "organizationname", "organisationname", "account", "accountname", "business", "businessname", "org", "shop", "store", "studio", "brand"],
  },
  {
    key: "domain",
    label: "Website",
    stores: "Kept as a domain. Used to spot organizations already on the book.",
    example: "acmebakery.ca",
    names: ["website", "domain", "companywebsite", "companydomain", "webpage", "web", "homepage", "site", "url", "websiteurl", "companyurl", "website1value", "organizationwebsite"],
  },
  {
    key: "industry",
    label: "Industry",
    stores: "Free text.",
    example: "Food and drink",
    names: ["industry", "sector", "vertical", "category", "businesstype", "companytype", "organizationindustry"],
  },
];

export function fieldsFor(kind: ImportKind) {
  return kind === "people" ? PEOPLE_FIELDS : ORGANIZATION_FIELDS;
}

export function normalizeHeader(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

type Loose = { field: FieldKey; test: (header: string) => boolean };

// Second pass, for headers no exact name caught ("Person - Email - Home", "Mobile Phone 2"). Ordered:
// contact details are checked before company words, so "Company Phone" is a phone, not a name.
const LOOSE: Record<ImportKind, Loose[]> = {
  people: [
    { field: "email", test: (h) => h.includes("email") || h.endsWith("mail") },
    { field: "phone", test: (h) => /phone|mobile|cell/.test(h) },
    { field: "firstName", test: (h) => h.includes("firstname") || h.includes("givenname") },
    { field: "lastName", test: (h) => /lastname|surname|familyname/.test(h) },
    { field: "organizationDomain", test: (h) => /website|homepage|domain/.test(h) },
    { field: "title", test: (h) => h.includes("jobtitle") || h.includes("position") },
    { field: "organization", test: (h) => /compan|organi[sz]ation|employer/.test(h) && !/size|type|id$|address|industry|count/.test(h) },
    { field: "name", test: (h) => h.endsWith("fullname") || h.endsWith("contactname") },
  ],
  organizations: [
    { field: "domain", test: (h) => /website|homepage|domain/.test(h) },
    { field: "industry", test: (h) => /industry|sector/.test(h) },
    { field: "name", test: (h) => /compan|organi[sz]ation|business|account/.test(h) && h.includes("name") },
  ],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE = /^[+()\d\s./-]{7,}(\s*(x|ext\.?)\s*\d+)?$/i;
const BOOKKEEPING = new Set(["id", "workspaceid", "organizationid", "personid", "createdat", "updatedat", "uuid", "recordid"]);

/** Sites that are not a company's own: a LinkedIn profile URL is not the employer's website. */
const NOT_A_COMPANY_SITE = new Set([
  "linkedin.com", "facebook.com", "fb.com", "twitter.com", "x.com", "instagram.com", "tiktok.com", "youtube.com",
  "github.com", "medium.com", "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com",
  "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "linktr.ee", "google.com", "goo.gl", "bit.ly",
]);

/** The company's domain from a URL or host, or null when it is not one (bad host, social site). */
export function companyDomain(value: string) {
  const domain = organizationDomain(value);
  if (!domain) return null;
  const bare = domain.replace(/^www\./, "");
  const parts = bare.split(".");
  const registrable = parts.slice(-2).join(".");
  if (NOT_A_COMPANY_SITE.has(bare) || NOT_A_COMPANY_SITE.has(registrable)) return null;
  return bare;
}

function share(values: string[], test: (value: string) => boolean) {
  const filled = values.filter((value) => value.trim());
  if (filled.length === 0) return 0;
  return filled.filter((value) => test(value.trim())).length / filled.length;
}

function looksLikePhone(value: string) {
  return PHONE.test(value) && value.replace(/\D/g, "").length >= 7;
}

function looksLikeSite(value: string) {
  return !value.includes("@") && !/\s/.test(value) && companyDomain(value) !== null;
}

/** First guess at what each column is: exact header names, then looser header words, then the values
 * themselves (a column of email addresses is an email column whatever it is called). Each field goes
 * to one column; the rest are kept as note lines, except empty and id columns, which are skipped. */
export function guessTargets(kind: ImportKind, headers: string[], samples: string[][]): ColumnTarget[] {
  const fields = fieldsFor(kind);
  const targets: ColumnTarget[] = headers.map(() => "note");
  const taken = new Set<FieldKey>();
  const normalized = headers.map(normalizeHeader);
  const lastSegment = headers.map((header) => normalizeHeader(header.split(/[.>/]/).pop() ?? header));
  const columnValues = headers.map((_, index) => samples.map((row) => row[index] ?? ""));

  const assign = (index: number, field: FieldKey) => {
    if (targets[index] !== "note" || taken.has(field)) return false;
    targets[index] = field;
    taken.add(field);
    return true;
  };

  columnValues.forEach((values, index) => {
    if (values.every((value) => !value.trim())) targets[index] = "skip";
    else if (BOOKKEEPING.has(normalized[index]) || share(values, (value) => UUID.test(value)) === 1) targets[index] = "skip";
  });

  for (const pass of [normalized, lastSegment]) {
    pass.forEach((header, index) => {
      const field = fields.find((candidate) => candidate.names.includes(header));
      if (field) assign(index, field.key);
    });
  }

  for (const loose of LOOSE[kind]) {
    normalized.forEach((header, index) => {
      if (loose.test(header)) assign(index, loose.field);
    });
  }

  const site: FieldKey = kind === "people" ? "organizationDomain" : "domain";
  columnValues.forEach((values, index) => {
    if (targets[index] !== "note") return;
    if (kind === "people" && share(values, isEmail) >= 0.8) assign(index, "email");
    else if (kind === "people" && share(values, looksLikePhone) >= 0.8) assign(index, "phone");
    else if (share(values, looksLikeSite) >= 0.8) assign(index, site);
  });

  // A file of bare names with no header names: the first text column is the name.
  if (!taken.has("name") && !(taken.has("firstName") || taken.has("lastName"))) {
    const index = columnValues.findIndex(
      (values, column) =>
        targets[column] === "note" &&
        share(values, (value) => !value.includes("@") && /[a-z]/i.test(value) && value.length <= LIMITS.name) >= 0.8,
    );
    if (index !== -1) assign(index, "name");
  }
  return targets;
}

/** Picking a field for one column takes it away from any other column, which goes back to the note. */
export function retarget(targets: ColumnTarget[], index: number, target: ColumnTarget) {
  return targets.map((current, column) => {
    if (column === index) return target;
    if (target !== "note" && target !== "skip" && current === target) return "note";
    return current;
  });
}

/** One row as the page sends it: mapped values as plain strings, plus the note lines. */
export type RawRow = Partial<Record<FieldKey | "note", string>> & { line: number };

export function rawRows(headers: string[], records: string[][], targets: ColumnTarget[], rowNumbers: number[]): RawRow[] {
  return records.map((record, index) => {
    const row: RawRow = { line: rowNumbers[index] ?? index + 1 };
    const notes: string[] = [];
    targets.forEach((target, column) => {
      const value = (record[column] ?? "").trim();
      if (!value || target === "skip") return;
      if (target === "note") notes.push(`${headers[column] || `Column ${column + 1}`}: ${clip(value, LIMITS.noteValue)}`);
      else if (!row[target]) row[target] = value;
    });
    if (notes.length) row.note = notes.join("\n");
    return row;
  });
}

export type PersonRow = {
  line: number;
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  organization: string | null;
  organizationDomain: string | null;
  note: string | null;
};

export type OrganizationRow = {
  line: number;
  name: string;
  domain: string | null;
  industry: string | null;
  note: string | null;
};

export type Normalized<T> = { ok: true; row: T } | { ok: false; line: number; reason: string };

function clip(value: string, max: number) {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function str(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function lineOf(raw: unknown) {
  const line = (raw as { line?: unknown })?.line;
  return typeof line === "number" && Number.isSafeInteger(line) && line > 0 ? line : 0;
}

function joinNote(base: string, extra: string[]) {
  const lines = [...base.split("\n").map((line) => line.trim()).filter(Boolean), ...extra];
  if (!lines.length) return null;
  const note = lines.join("\n");
  return note.length > LIMITS.note ? `${note.slice(0, LIMITS.note - 1)}…` : note;
}

/** "jane.doe@acme.com" -> "Jane Doe"; with no separator in the name part, the address itself. */
export function nameFromEmail(email: string) {
  const local = email.split("@")[0] ?? "";
  if (!/[._-]/.test(local)) return email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function normalizePerson(raw: unknown): Normalized<PersonRow> {
  const line = lineOf(raw);
  const value = (key: FieldKey | "note") => str((raw as Record<string, unknown>)?.[key]);
  const extra: string[] = [];

  let email: string | null = value("email").toLowerCase().replace(/^mailto:/, "") || null;
  if (email) {
    const wrapped = email.match(/<([^>]+)>/)?.[1]?.trim();
    if (wrapped) email = wrapped;
  }
  if (email && (!isEmail(email) || email.length > LIMITS.email)) {
    extra.push(`Email (not valid): ${clip(value("email"), LIMITS.noteValue)}`);
    email = null;
  }

  const site = value("organizationDomain");
  const organizationDomainValue = site ? companyDomain(site) : null;
  if (site && !organizationDomainValue) extra.push(`Website: ${clip(site, LIMITS.noteValue)}`);

  const fullName = value("name") || [value("firstName"), value("lastName")].filter(Boolean).join(" ");
  const name = clip(fullName || (email ? nameFromEmail(email) : ""), LIMITS.name);
  if (!name) return { ok: false, line, reason: "No name or email" };

  return {
    ok: true,
    row: {
      line,
      name,
      email,
      phone: value("phone") ? clip(value("phone"), LIMITS.phone) : null,
      title: value("title") ? clip(value("title"), LIMITS.title) : null,
      organization: value("organization") ? clip(value("organization"), LIMITS.organization) : null,
      organizationDomain: organizationDomainValue,
      note: joinNote(value("note"), extra),
    },
  };
}

export function normalizeOrganization(raw: unknown): Normalized<OrganizationRow> {
  const line = lineOf(raw);
  const value = (key: FieldKey | "note") => str((raw as Record<string, unknown>)?.[key]);
  const extra: string[] = [];

  const site = value("domain");
  const domain = site ? organizationDomain(site)?.replace(/^www\./, "") ?? null : null;
  if (site && !domain) extra.push(`Website: ${clip(site, LIMITS.noteValue)}`);

  const name = clip(value("name") || domain || "", LIMITS.name);
  if (!name) return { ok: false, line, reason: "No name or website" };

  return {
    ok: true,
    row: {
      line,
      name,
      domain,
      industry: value("industry") ? clip(value("industry"), LIMITS.industry) : null,
      note: joinNote(value("note"), extra),
    },
  };
}

export const DUPLICATE_MODES = ["fill", "overwrite", "skip"] as const;
export type DuplicateMode = (typeof DUPLICATE_MODES)[number];

export const DUPLICATE_LABELS: Record<DuplicateMode, string> = {
  fill: "Fill in what's missing (never overwrite)",
  overwrite: "Update with the file's values",
  skip: "Leave them as they are",
};

export function templateCsv(kind: ImportKind) {
  return kind === "people"
    ? "Name,Email,Phone,Title,Organization,Website,Notes\r\nJane Doe,jane@acmebakery.ca,+1 416 555 0100,Owner,Acme Bakery,acmebakery.ca,Met at the spring market\r\n"
    : "Name,Website,Industry,Notes\r\nAcme Bakery,acmebakery.ca,Food and drink,Two locations downtown\r\n";
}

export type ImportSummary = {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  merged: number;
  organizationsCreated: number;
  problems: { line: number; reason: string }[];
};

export function emptySummary(): ImportSummary {
  return { created: 0, updated: 0, unchanged: 0, skipped: 0, merged: 0, organizationsCreated: 0, problems: [] };
}
