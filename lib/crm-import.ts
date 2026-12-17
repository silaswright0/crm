import { MAX_ROWS } from "@/lib/import-fields";
import type { Sheet } from "@/lib/import-parse";

// Reads people, organizations, and deals straight from another CRM with a token the user pastes, and
// hands them to the importer as a sheet with the column names it already recognizes. From there it is
// a normal import: preview, stage matching, duplicates, and the 24-hour undo. The token is used for
// these requests only; it is not stored or logged. Only read endpoints are called.

export const CRM_SOURCES = ["pipedrive", "hubspot"] as const;
export type CrmSource = (typeof CRM_SOURCES)[number];
export const CRM_LABELS: Record<CrmSource, string> = { pipedrive: "Pipedrive", hubspot: "HubSpot" };

export const HEADERS = [
  "Name",
  "Email",
  "Phone",
  "Title",
  "Organization",
  "Website",
  "Industry",
  "Deal Title",
  "Value",
  "Pipeline",
  "Stage",
  "Deal Status",
  "Created",
  "Last Activity",
] as const;

type Row = Partial<Record<(typeof HEADERS)[number], string>>;
type Json = Record<string, unknown>;
/** stageOrder: the open stages of the pipelines the deals are in, in the CRM's own order (pipeline by
 * pipeline), so "Use the stages from your file" can lay the board out the same way. */
export type CrmResult =
  | { ok: true; sheet: Sheet; counts: { people: number; organizations: number; deals: number }; stageOrder: string[] }
  | { ok: false; error: string };

/** Each name once, in order. */
function uniqueNames(names: string[]) {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = name.toLowerCase().replace(/\s+/g, " ").trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Pipedrive: stages carry pipeline_id and order_nr; every Pipedrive stage is open (won and lost are a
 * deal's status). Pipelines in the order their first deal appears. */
export function pipedriveStageOrder(input: { deals: Json[]; stages: Json[] }) {
  const pipelineOrder = uniqueNames(input.deals.map((deal) => idOf(deal.pipeline_id)).filter(Boolean));
  const names: string[] = [];
  for (const pipelineId of pipelineOrder) {
    names.push(
      ...input.stages
        .filter((stage) => idOf(stage.pipeline_id) === pipelineId)
        .sort((a, b) => Number(str(a.order_nr)) - Number(str(b.order_nr)))
        .map((stage) => str(stage.name)),
    );
  }
  return uniqueNames(names);
}

/** HubSpot: each pipeline lists its stages with a displayOrder; closed stages are left to Won and Lost. */
export function hubspotStageOrder(input: { deals: Json[]; pipelines: Json[] }) {
  const used = uniqueNames(input.deals.map((deal) => str(props(deal).pipeline)).filter(Boolean));
  const names: string[] = [];
  for (const pipelineId of used) {
    const pipeline = input.pipelines.find((item) => str(item.id) === pipelineId);
    const list = pipeline && Array.isArray(pipeline.stages) ? pipeline.stages.filter(isRecord) : [];
    names.push(
      ...list
        .filter((stage) => str((isRecord(stage.metadata) ? stage.metadata : {}).isClosed) !== "true")
        .sort((a, b) => Number(str(a.displayOrder)) - Number(str(b.displayOrder)))
        .map((stage) => str(stage.label)),
    );
  }
  return uniqueNames(names);
}

class CrmError extends Error {}

const isRecord = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const idOf = (value: unknown) => (isRecord(value) ? str(value.value ?? value.id) : str(value));

/** Pipedrive keeps emails and phones as [{ value, primary }]; older shapes use a plain string. */
function primaryValue(value: unknown) {
  if (Array.isArray(value)) {
    const items = value.filter(isRecord);
    return str((items.find((item) => item.primary) ?? items[0])?.value);
  }
  return str(value);
}

export function toSheet(rows: Row[], format: string): Sheet {
  return {
    rows: [[...HEADERS], ...rows.map((row) => HEADERS.map((header) => row[header] ?? ""))],
    firstRowIsHeader: true,
    headerFixed: true,
    format,
  };
}

async function getJson(url: string, headers: Record<string, string>, label: string) {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new CrmError(`${label} could not be reached. Try again in a minute.`);
  }
  if (response.status === 401) throw new CrmError(`${label} did not accept that token. Check you copied all of it.`);
  if (response.status === 403) throw new CrmError(`${label} refused: the token cannot read this. ${label === "HubSpot" ? "Give the private app read access to contacts, companies, and deals." : "Use an admin's token."}`);
  if (response.status === 429) throw new CrmError(`${label} asked us to slow down. Wait a minute and try again.`);
  if (!response.ok) throw new CrmError(`${label} answered ${response.status}.`);
  return (await response.json()) as unknown;
}

// Pipedrive (API v2, cursor pages). Token: Settings > Personal preferences > API.

const PIPEDRIVE = "https://api.pipedrive.com/api/v2";

async function pipedriveAll(path: string, token: string, extra = "") {
  const items: Json[] = [];
  let cursor = "";
  for (let page = 0; page < 40 && items.length < MAX_ROWS; page += 1) {
    const url = `${PIPEDRIVE}/${path}?limit=500${extra}&api_token=${encodeURIComponent(token)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const body = await getJson(url, {}, "Pipedrive");
    const data = isRecord(body) && Array.isArray(body.data) ? body.data.filter(isRecord) : [];
    items.push(...data);
    cursor = isRecord(body) && isRecord(body.additional_data) ? str(body.additional_data.next_cursor) : "";
    if (!cursor) break;
  }
  return items;
}

export function pipedriveRows(input: { persons: Json[]; organizations: Json[]; deals: Json[]; stages: Json[]; pipelines: Json[] }): Row[] {
  const orgs = new Map(input.organizations.map((org) => [str(org.id), org]));
  const persons = new Map(input.persons.map((person) => [str(person.id), person]));
  const stages = new Map(input.stages.map((stage) => [str(stage.id), str(stage.name)]));
  const pipelines = new Map(input.pipelines.map((pipeline) => [str(pipeline.id), str(pipeline.name)]));
  const usedPeople = new Set<string>();
  const usedOrgs = new Set<string>();

  const personPart = (person: Json | undefined): Row =>
    person
      ? { Name: str(person.name), Email: primaryValue(person.emails ?? person.email), Phone: primaryValue(person.phones ?? person.phone), Title: str(person.job_title) }
      : {};
  const orgPart = (org: Json | undefined): Row => (org ? { Organization: str(org.name), Website: str(org.website) } : {});

  const rows: Row[] = [];
  for (const deal of input.deals) {
    const status = str(deal.status);
    if (status === "deleted") continue;
    const personId = idOf(deal.person_id);
    const orgId = idOf(deal.org_id);
    usedPeople.add(personId);
    usedOrgs.add(orgId);
    const person = persons.get(personId);
    const org = orgs.get(orgId) ?? orgs.get(idOf(person?.org_id));
    if (org) usedOrgs.add(str(org.id));
    const value = deal.value != null && str(deal.value) !== "" ? `${str(deal.value)}${deal.currency ? ` ${str(deal.currency)}` : ""}` : "";
    rows.push({
      ...personPart(person),
      ...orgPart(org),
      "Deal Title": str(deal.title) || "Untitled deal",
      Value: value,
      Pipeline: pipelines.get(idOf(deal.pipeline_id)) ?? "",
      Stage: stages.get(idOf(deal.stage_id)) ?? "",
      "Deal Status": status,
      Created: str(deal.add_time),
      "Last Activity": str(deal.update_time),
    });
  }
  for (const [id, person] of persons) {
    if (usedPeople.has(id)) continue;
    const org = orgs.get(idOf(person.org_id));
    if (org) usedOrgs.add(str(org.id));
    rows.push({ ...personPart(person), ...orgPart(org) });
  }
  for (const [id, org] of orgs) {
    if (!usedOrgs.has(id)) rows.push(orgPart(org));
  }
  return rows.slice(0, MAX_ROWS);
}

async function fromPipedrive(token: string): Promise<CrmResult> {
  const [persons, organizations, deals, stages, pipelines] = await Promise.all([
    pipedriveAll("persons", token),
    pipedriveAll("organizations", token),
    pipedriveAll("deals", token, "&status=open,won,lost"),
    pipedriveAll("stages", token),
    pipedriveAll("pipelines", token),
  ]);
  const rows = pipedriveRows({ persons, organizations, deals, stages, pipelines });
  return {
    ok: true,
    sheet: toSheet(rows, "Pipedrive"),
    counts: { people: persons.length, organizations: organizations.length, deals: deals.length },
    stageOrder: pipedriveStageOrder({ deals, stages }),
  };
}

// HubSpot (CRM v3). Token: a private app (Settings > Integrations > Private apps, or Development >
// Legacy apps) with crm.objects.contacts.read, crm.objects.companies.read, and crm.objects.deals.read.

const HUBSPOT = "https://api.hubapi.com/crm/v3";

async function hubspotAll(object: string, token: string, properties: string[], associations: string[] = []) {
  const items: Json[] = [];
  let after = "";
  for (let page = 0; page < 60 && items.length < MAX_ROWS; page += 1) {
    const query = new URLSearchParams({ limit: "100", properties: properties.join(",") });
    if (associations.length) query.set("associations", associations.join(","));
    if (after) query.set("after", after);
    const body = await getJson(`${HUBSPOT}/objects/${object}?${query}`, { authorization: `Bearer ${token}` }, "HubSpot");
    items.push(...(isRecord(body) && Array.isArray(body.results) ? body.results.filter(isRecord) : []));
    after = isRecord(body) && isRecord(body.paging) && isRecord(body.paging.next) ? str(body.paging.next.after) : "";
    if (!after) break;
  }
  return items;
}

const props = (item: Json | undefined) => (item && isRecord(item.properties) ? item.properties : {});
function firstAssociation(item: Json, kind: string) {
  const associations = isRecord(item.associations) ? item.associations : {};
  const group = isRecord(associations[kind]) ? associations[kind] : {};
  const results = Array.isArray(group.results) ? group.results.filter(isRecord) : [];
  return str(results[0]?.id);
}

export function hubspotRows(input: { contacts: Json[]; companies: Json[]; deals: Json[]; pipelines: Json[] }): Row[] {
  const companies = new Map(input.companies.map((company) => [str(company.id), company]));
  const contacts = new Map(input.contacts.map((contact) => [str(contact.id), contact]));
  const stageInfo = new Map<string, { pipeline: string; stage: string; status: string }>();
  for (const pipeline of input.pipelines) {
    for (const stage of Array.isArray(pipeline.stages) ? pipeline.stages.filter(isRecord) : []) {
      const meta = isRecord(stage.metadata) ? stage.metadata : {};
      const closed = str(meta.isClosed) === "true";
      const probability = Number(str(meta.probability));
      stageInfo.set(`${str(pipeline.id)}:${str(stage.id)}`, {
        pipeline: str(pipeline.label),
        stage: str(stage.label),
        status: closed ? (probability >= 1 ? "won" : "lost") : "open",
      });
    }
  }
  const usedContacts = new Set<string>();
  const usedCompanies = new Set<string>();

  const contactPart = (contact: Json | undefined): Row => {
    const p = props(contact);
    if (!contact) return {};
    return {
      Name: [str(p.firstname), str(p.lastname)].filter(Boolean).join(" "),
      Email: str(p.email),
      Phone: str(p.phone) || str(p.mobilephone),
      Title: str(p.jobtitle),
    };
  };
  const companyPart = (company: Json | undefined): Row => {
    const p = props(company);
    return company ? { Organization: str(p.name) || str(p.domain), Website: str(p.domain) || str(p.website), Industry: str(p.industry) } : {};
  };

  const rows: Row[] = [];
  for (const deal of input.deals) {
    const p = props(deal);
    const contactId = firstAssociation(deal, "contacts");
    usedContacts.add(contactId);
    const contact = contacts.get(contactId);
    const companyId = firstAssociation(deal, "companies") || firstAssociation(contact ?? {}, "companies");
    usedCompanies.add(companyId);
    const company = companies.get(companyId);
    const info = stageInfo.get(`${str(p.pipeline)}:${str(p.dealstage)}`);
    rows.push({
      ...(contact ? contactPart(contact) : {}),
      ...companyPart(company),
      "Deal Title": str(p.dealname) || "Untitled deal",
      Value: str(p.amount),
      Pipeline: info?.pipeline ?? "",
      Stage: info?.stage ?? str(p.dealstage),
      "Deal Status": info?.status ?? "",
      Created: str(p.createdate),
      "Last Activity": str(p.hs_lastmodifieddate),
    });
  }
  for (const [id, contact] of contacts) {
    if (usedContacts.has(id)) continue;
    const companyId = firstAssociation(contact, "companies");
    usedCompanies.add(companyId);
    rows.push({ ...contactPart(contact), ...companyPart(companies.get(companyId)), Organization: companyPart(companies.get(companyId)).Organization || str(props(contact).company) });
  }
  for (const [id, company] of companies) {
    if (!usedCompanies.has(id)) rows.push(companyPart(company));
  }
  return rows.slice(0, MAX_ROWS);
}

async function fromHubspot(token: string): Promise<CrmResult> {
  const [contacts, companies, deals, pipelinesBody] = await Promise.all([
    hubspotAll("contacts", token, ["firstname", "lastname", "email", "phone", "mobilephone", "jobtitle", "company"], ["companies"]),
    hubspotAll("companies", token, ["name", "domain", "website", "industry"]),
    hubspotAll("deals", token, ["dealname", "amount", "dealstage", "pipeline", "createdate", "hs_lastmodifieddate"], ["contacts", "companies"]),
    getJson(`${HUBSPOT}/pipelines/deals`, { authorization: `Bearer ${token}` }, "HubSpot"),
  ]);
  const pipelines = isRecord(pipelinesBody) && Array.isArray(pipelinesBody.results) ? pipelinesBody.results.filter(isRecord) : [];
  const rows = hubspotRows({ contacts, companies, deals, pipelines });
  return {
    ok: true,
    sheet: toSheet(rows, "HubSpot"),
    counts: { people: contacts.length, organizations: companies.length, deals: deals.length },
    stageOrder: hubspotStageOrder({ deals, pipelines }),
  };
}

export async function readCrm(source: CrmSource, token: string): Promise<CrmResult> {
  const clean = token.trim();
  if (!clean || clean.length > 500 || /\s/.test(clean)) return { ok: false, error: "Paste the whole token, with no spaces." };
  try {
    return source === "pipedrive" ? await fromPipedrive(clean) : await fromHubspot(clean);
  } catch (error) {
    if (error instanceof CrmError) return { ok: false, error: error.message };
    console.error("crm import read failed", source, error instanceof Error ? error.name : "unknown");
    return { ok: false, error: `${CRM_LABELS[source]} sent something we could not read. Export a CSV from it instead.` };
  }
}
