// What an import can fill in, how columns from other tools are recognized, and how one row becomes a
// person or an organization. Pure: the import page uses it for the preview, and the server runs the
// same normalization again on what the page sends, so nothing from the browser is trusted.
import { isEmail, organizationDomain } from "@/lib/format";

/** "all" is the one import page: each row can hold a person, an organization, and a deal. */
export type ImportKind = "people" | "organizations" | "all";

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
  | "industry"
  | "dealTitle"
  | "dealValue"
  | "board"
  | "stage"
  | "status"
  | "nextStep"
  | "nextStepDue"
  | "createdDate"
  | "lastActivity";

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
  dealTitle: 200,
  nextStep: 500,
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
    names: ["name", "fullname", "contactname", "displayname", "contact", "person", "personname", "clientname", "customername", "client", "customer", "formattedname", "dealcontactperson", "contactperson", "associatedcontact", "primarycontact", "contactfullname"],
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
    names: ["organization", "organisation", "company", "companyname", "organizationname", "organisationname", "account", "accountname", "business", "businessname", "employer", "org", "organization1name", "personorganization", "organizationnamename", "dealorganization", "associatedcompany", "clientcompany"],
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

const DEAL_FIELDS: FieldInfo[] = [
  {
    key: "dealTitle",
    label: "Deal",
    stores: "The deal's name. With none, the deal is named after its organization.",
    example: "Spring catering",
    names: ["deal", "dealname", "dealtitle", "opportunity", "opportunityname", "opportunitytitle", "dealdealtitle", "cardtitle", "card"],
  },
  {
    key: "dealValue",
    label: "Value",
    stores: "Sales deals only. \"$1,200\" or \"1200.50\"; currencies are not converted.",
    example: "1200",
    names: ["value", "dealvalue", "amount", "dealamount", "opportunityamount", "dealsize", "expectedrevenue", "revenue", "price", "worth", "dealworth", "amountinhomecurrency"],
  },
  {
    key: "board",
    label: "Board",
    stores: "Sales or Onboarding. With none, the board you pick below.",
    example: "Sales",
    names: ["board", "pipeline", "dealpipeline", "pipelinename", "opportunitypipeline"],
  },
  {
    key: "stage",
    label: "Stage",
    stores: "Matched to your stages in the next step.",
    example: "Proposal",
    names: ["stage", "dealstage", "opportunitystage", "stagename", "pipelinestage", "salesstage"],
  },
  {
    key: "status",
    label: "Won or lost",
    stores: "Open, won, or lost. Won and lost deals go to the Won and Lost stages.",
    example: "Won",
    names: ["dealstatus", "opportunitystatus", "wonlost", "outcome"],
  },
  {
    key: "nextStep",
    label: "Next step",
    stores: "Becomes the deal's next action.",
    example: "Send the quote",
    names: ["nextstep", "nextsteps", "nextaction", "nextactivity", "nextactivitysubject", "dealnextactivitysubject", "followup", "todo"],
  },
  {
    key: "nextStepDue",
    label: "Next step due",
    stores: "When the next action is due. With none, today.",
    example: "2026-12-15",
    names: ["nextstepdue", "nextstepdate", "nextactiondue", "nextactiondate", "nextactivitydate", "dealnextactivitydate", "followupdate", "duedate", "due", "dueon"],
  },
  {
    key: "createdDate",
    label: "Created",
    stores: "When the deal started.",
    example: "2026-09-01",
    names: ["created", "createddate", "createdon", "createdtime", "createdate", "dealcreated", "dealdealcreated", "dealcreatedon", "addtime", "dealaddtime", "opened", "dateadded"],
  },
  {
    key: "lastActivity",
    label: "Last activity",
    stores: "When the deal last moved. Deals with nothing for 7 days show as quiet.",
    example: "2026-11-20",
    names: ["lastactivity", "lastactivitydate", "deallastactivitydate", "lastcontacted", "lastcontact", "lastcontactdate", "updatetime", "dealupdatetime", "lastmodified", "lastmodifieddate", "lastupdated", "updated", "updatedon", "lastengagementdate"],
  },
];

const ALL_FIELDS: FieldInfo[] = [
  ...PEOPLE_FIELDS,
  {
    key: "industry",
    label: "Industry",
    stores: "The organization's industry. Free text.",
    example: "Food and drink",
    names: ["industry", "sector", "vertical", "companyindustry", "organizationindustry", "businesstype"],
  },
  ...DEAL_FIELDS,
];

/** Fields that put a deal on a row. Board, status, dates, and a next step alone do not. */
export const DEAL_KEYS: FieldKey[] = ["dealTitle", "dealValue", "stage"];

export function fieldsFor(kind: ImportKind) {
  return kind === "people" ? PEOPLE_FIELDS : kind === "organizations" ? ORGANIZATION_FIELDS : ALL_FIELDS;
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
  all: [
    { field: "email", test: (h) => h.includes("email") || h.endsWith("mail") },
    { field: "phone", test: (h) => /phone|mobile|cell/.test(h) },
    { field: "nextStepDue", test: (h) => /next(step|action|activity)(date|due)|duedate/.test(h) },
    { field: "lastActivity", test: (h) => /lastactivity|lastcontact|lastmodified|updatetime|lastupdated/.test(h) },
    { field: "createdDate", test: (h) => /(created|addtime|createdate)/.test(h) && !/by|user|owner/.test(h) },
    { field: "dealTitle", test: (h) => /deal(name|title)|opportunity(name|title)/.test(h) },
    { field: "dealValue", test: (h) => /amount|dealvalue|revenue/.test(h) && !/probab|weighted|currency/.test(h) },
    { field: "stage", test: (h) => h.endsWith("stage") && !/lifecycle|lead|probab/.test(h) },
    { field: "board", test: (h) => h.endsWith("pipeline") },
    { field: "nextStep", test: (h) => /nextstep|nextaction/.test(h) },
    { field: "firstName", test: (h) => h.includes("firstname") || h.includes("givenname") },
    { field: "lastName", test: (h) => /lastname|surname|familyname/.test(h) },
    { field: "organizationDomain", test: (h) => /website|homepage|domain/.test(h) },
    { field: "industry", test: (h) => /industry|sector/.test(h) },
    { field: "title", test: (h) => h.includes("jobtitle") || h.includes("position") },
    { field: "organization", test: (h) => /compan|organi[sz]ation|employer|account/.test(h) && !/size|type|id$|ids$|address|industry|count|owner|phone|website|domain/.test(h) },
    { field: "name", test: (h) => h.endsWith("fullname") || h.endsWith("contactname") || h.endsWith("contactperson") },
  ],
  organizations: [
    { field: "domain", test: (h) => /website|homepage|domain/.test(h) },
    { field: "industry", test: (h) => /industry|sector/.test(h) },
    { field: "name", test: (h) => /compan|organi[sz]ation|business|account/.test(h) && h.includes("name") },
  ],
};

const STATUS_WORDS = /^(open|won|lost|closedwon|closedlost|win|dead)$/;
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

  const site: FieldKey = kind === "organizations" ? "domain" : "organizationDomain";
  columnValues.forEach((values, index) => {
    if (targets[index] !== "note") return;
    if (kind !== "organizations" && share(values, isEmail) >= 0.8) assign(index, "email");
    else if (kind !== "organizations" && share(values, looksLikePhone) >= 0.8) assign(index, "phone");
    else if (share(values, looksLikeSite) >= 0.8) assign(index, site);
    else if (kind === "all" && normalized[index].includes("status") && share(values, (value) => STATUS_WORDS.test(normalizeHeader(value))) >= 0.8) {
      assign(index, "status");
    }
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

  // On the one import page, a file with no sign of people ("Name, Website, Industry") is a list of
  // organizations: its name column names the organization.
  if (kind === "all" && !taken.has("organization")) {
    const personal: FieldKey[] = ["email", "phone", "firstName", "lastName", "title"];
    const named = targets.indexOf("name");
    if (named !== -1 && !personal.some((field) => taken.has(field))) targets[named] = "organization";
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
  if (kind === "people") {
    return "Name,Email,Phone,Title,Organization,Website,Notes\r\nJane Doe,jane@acmebakery.ca,+1 416 555 0100,Owner,Acme Bakery,acmebakery.ca,Met at the spring market\r\n";
  }
  if (kind === "organizations") return "Name,Website,Industry,Notes\r\nAcme Bakery,acmebakery.ca,Food and drink,Two locations downtown\r\n";
  return (
    "Name,Email,Phone,Organization,Website,Deal,Value,Board,Stage,Next step,Next step due,Notes\r\n" +
    "Jane Doe,jane@acmebakery.ca,+1 416 555 0100,Acme Bakery,acmebakery.ca,Spring catering,1200,Sales,Proposal,Send the quote,2026-12-15,Met at the spring market\r\n" +
    "Sam Lee,sam@northpine.ca,,North Pine Studio,northpine.ca,,,Onboarding,Setup,,,\r\n" +
    "Priya Shah,priya@example.com,,,,,,,,,,No deal yet\r\n"
  );
}

type Counts = { created: number; updated: number; unchanged: number; skipped: number };

/** What one import from the one import page did, by kind of record. */
export type BookSummary = {
  people: Counts;
  organizations: Counts;
  deals: Counts;
  nextActions: number;
  merged: number;
  problems: { line: number; reason: string }[];
};

export function emptyBookSummary(): BookSummary {
  const counts = () => ({ created: 0, updated: 0, unchanged: 0, skipped: 0 });
  return { people: counts(), organizations: counts(), deals: counts(), nextActions: 0, merged: 0, problems: [] };
}

export function addBookSummaries(total: BookSummary, part: BookSummary): BookSummary {
  const add = (a: Counts, b: Counts) => ({ created: a.created + b.created, updated: a.updated + b.updated, unchanged: a.unchanged + b.unchanged, skipped: a.skipped + b.skipped });
  return {
    people: add(total.people, part.people),
    organizations: add(total.organizations, part.organizations),
    deals: add(total.deals, part.deals),
    nextActions: total.nextActions + part.nextActions,
    merged: total.merged + part.merged,
    problems: [...total.problems, ...part.problems],
  };
}

/** A summary stored as JSON, read back safely: anything missing or malformed counts as zero. */
export function readSummary(value: unknown): BookSummary {
  const base = emptyBookSummary();
  if (!value || typeof value !== "object") return base;
  const record = value as Record<string, unknown>;
  const num = (input: unknown) => (typeof input === "number" && Number.isFinite(input) ? input : 0);
  const counts = (input: unknown): Counts => {
    const inner = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    return { created: num(inner.created), updated: num(inner.updated), unchanged: num(inner.unchanged), skipped: num(inner.skipped) };
  };
  return { ...base, people: counts(record.people), organizations: counts(record.organizations), deals: counts(record.deals), nextActions: num(record.nextActions), merged: num(record.merged) };
}
